"""
Real FastAPI backend, serving the actual validated system - not the old
placeholder version (which called a dead Kaggle ngrok URL and fed the
model random noise). Every endpoint here calls the real, tested
functions already proven in math_engine.py, signal_monitor.py, and
paper_trading_tracker.py.
"""
import os
import sys
import json
import glob
import time
import threading
import subprocess
from datetime import datetime, timezone
import pandas as pd
from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel
from apscheduler.schedulers.background import BackgroundScheduler
from apscheduler.triggers.cron import CronTrigger
from apscheduler.triggers.interval import IntervalTrigger

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import math_engine
import signal_monitor
import live_sentiment
import manual_trading
import automated_trading
import alerts
import notifications
import onchain_subscription
import wallet_auth
import fees
import intraday_candles
from live_dual_signal_report import build_report, BASE_DIR
from paper_trading_tracker import run_daily_tick, _load_state

sys.path.insert(0, BASE_DIR)
from refetch_gold_full import refresh_price_data
from refetch_xauusd_daily import refresh_xauusd_data
from fetch_macro_proper import refresh_macro_data

app = FastAPI(title="AlphaTrade - Real Validated Signal API")

# ALLOWED_ORIGINS lets the deployed frontend's real domain through CORS
# without hardcoding it - set it to the deployed frontend's URL (e.g.
# "https://alphatrade.up.railway.app") in production. Falls back to just
# the local dev servers when unset, so nothing changes for local dev.
_extra_origins = [o.strip() for o in os.environ.get("ALLOWED_ORIGINS", "").split(",") if o.strip()]
app.add_middleware(
    CORSMiddleware,
    allow_origins=["http://localhost:3000", "http://localhost:3001"] + _extra_origins,
    allow_methods=["*"],
    allow_headers=["*"],
)


def _refresh_price_data_safe():
    """
    Keeps all real data files current: GC=F (alpha_gold_prices_full.csv,
    unused in production right now, but kept current for consistency/
    future use), XAU/USD (alpha_xauusd_daily.csv - the file the LIVE
    /api/signal price model reads), and macro data (alpha_macro_data.csv
    - DXY/yield/VIX, which the volatility-regime model depends on). The
    macro refresh was found running 34 days stale with nothing
    refreshing it automatically - this closes that gap too, running
    before the paper portfolio's own daily tick so each day's decision
    is based on genuinely current data.
    """
    try:
        rows = refresh_price_data()
        print(f"[GC=F price data refresh] {rows} rows written")
    except Exception as e:
        print(f"[GC=F price data refresh] skipped: {e}")

    try:
        rows = refresh_xauusd_data()
        print(f"[XAU/USD price data refresh] {rows} rows total")
    except Exception as e:
        print(f"[XAU/USD price data refresh] skipped: {e}")

    try:
        rows = refresh_macro_data()
        print(f"[Macro data (DXY/yield/VIX) refresh] {rows} rows total")
    except Exception as e:
        print(f"[Macro data refresh] skipped: {e}")


def _catch_up_paper_portfolio():
    """
    Ticks the paper portfolio once for every real day it's behind (e.g.
    after the backend was offline for a few days), so it never sits
    silently stuck on an old date. Capped so a corrupted/ancient state
    can't loop forever.
    """
    for _ in range(30):
        state = _load_state()
        last_date = state["history"][-1]["date"] if state["history"] else None
        today = datetime.now(timezone.utc).date().isoformat()
        if last_date == today:
            break
        run_daily_tick()


KAGGLE_KERNEL_DIR = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "scratchpad", "kaggle_kernel")


def _trigger_kaggle_sentiment_run():
    """
    Re-triggers the GPU Kaggle kernel that fetches today's headlines and
    scores them with the real validated Llama-3 model, via the Kaggle API
    (`kaggle kernels push`) - Kaggle's own native "Schedule" feature only
    supports CPU notebooks, so this backend drives the schedule instead.
    Requires a Kaggle API token (kaggle.json) to already be configured on
    this machine; if it's missing, this just logs and skips rather than
    crashing the scheduler or the rest of the backend.
    """
    try:
        result = subprocess.run(
            ["kaggle", "kernels", "push", "-p", KAGGLE_KERNEL_DIR],
            capture_output=True, text=True, timeout=120,
        )
        print(f"[kaggle sentiment trigger] {result.stdout or result.stderr}")
    except Exception as e:
        print(f"[kaggle sentiment trigger] skipped: {e}")


def _check_alerts_safe():
    """
    Checks every wallet's active custom alerts against a fresh signal
    report. Reuses build_report() rather than the short-lived
    _signal_cache below, since this runs on its own schedule independent
    of page loads and shouldn't rely on some other request having
    recently warmed the cache.
    """
    try:
        report = build_report()
        alerts.check_all_wallets(report)
    except Exception as e:
        print(f"[alerts check] skipped: {e}")


_scheduler = BackgroundScheduler()
# Runs daily after US markets close (21:30 UTC) - also catches up
# immediately on startup below, so a missed day never waits a full
# 24h to self-correct.
_scheduler.add_job(_refresh_price_data_safe, CronTrigger(hour=21, minute=0))
_scheduler.add_job(_catch_up_paper_portfolio, CronTrigger(hour=21, minute=30))
# Same daily cadence as the shared tracker, but per-wallet - only wallets
# with automated trading enabled are touched (see automated_trading.py).
_scheduler.add_job(automated_trading.run_daily_tick_all_enabled, CronTrigger(hour=21, minute=35))
# Alerts need to catch a fast-moving signal the user isn't watching, so
# this runs far more often than the once-daily automated-trading tick -
# every 5 minutes, matching the cadence of the 5-min signal itself.
_scheduler.add_job(_check_alerts_safe, IntervalTrigger(minutes=5))
# pullback-profile automated wallets need the same 5-min cadence as the
# signal they trade on - a once-a-day check (the swing/long_term job above)
# would be meaningless for them. Safe no-op for swing/long_term wallets.
_scheduler.add_job(automated_trading.run_frequent_tick_all_enabled, IntervalTrigger(minutes=5))
# hourly-profile automated wallets check once per real hour, matching the
# validated 1-hour trend engine's own cadence - not daily (too stale) and
# not every 5 minutes (would just re-check the same still-forming hour
# bar for nothing). Safe no-op for every other profile.
_scheduler.add_job(automated_trading.run_hourly_tick_all_enabled, IntervalTrigger(hours=1))
# Triggers the Kaggle sentiment kernel every 5 hours (~5 runs/day,
# ~1 hour/week of GPU time - well inside the 30h/week free quota)
# instead of once daily, so sentiment stays fresh through the day
# without re-running on noise the way a 5-minute cadence would.
_scheduler.add_job(_trigger_kaggle_sentiment_run, CronTrigger(hour="*/5", minute=0))


def _catch_up_kaggle_sentiment():
    """
    The cron above only fires if this process happens to be running at that
    exact hour - if the backend was down/restarted and missed every tick,
    sentiment can go stale for days with nothing to self-correct it (unlike
    the paper portfolio, which already self-heals on startup). Re-trigger
    once here too, but only if today's sentiment genuinely hasn't run yet -
    no point burning Kaggle GPU quota on every restart.
    """
    try:
        live_date, _ = live_sentiment.pull_latest_validated_live_sentiment()
        today = datetime.now(timezone.utc).date().isoformat()
        if live_date != today:
            print(f"[kaggle sentiment catch-up] latest run is {live_date}, today is {today} - re-triggering")
            _trigger_kaggle_sentiment_run()
    except Exception as e:
        print(f"[kaggle sentiment catch-up] skipped: {e}")


@app.on_event("startup")
def _on_startup():
    _refresh_price_data_safe()
    _catch_up_paper_portfolio()
    automated_trading.run_daily_tick_all_enabled()
    _check_alerts_safe()
    _catch_up_kaggle_sentiment()
    _scheduler.start()


_signal_cache: dict = {"report": None, "at": 0.0}
# Matches the frontend's own 60s poll interval (use-signal-report.ts) - the
# old 15s value was shorter than build_report() itself typically takes
# (~20-25s: it makes several real live network calls per request - three
# separate Binance klines fetches for 5/15/30-min, plus a Hugging Face
# sentiment pull - so the cache window was elapsing mid-computation and
# never actually paying off. 60s means a completed result stays fresh
# through the frontend's own next poll instead of recomputing every time.
SIGNAL_CACHE_SECONDS = 60
_signal_lock = threading.Lock()


@app.get("/api/signal")
def get_signal():
    """
    Today's full signal report: sentiment analysis (individual headline
    + collective sentiment - informational only, does not drive the
    decision), next-day price model, 5-min day-trader price model,
    crisis mode / VIX, signal health, and the final action - the exact
    same logic as live_dual_signal_report.py, just as JSON.

    Cache + in-flight de-dup: build_report() re-reads several price/macro
    CSVs, runs multiple model predictions, and makes several live network
    calls (Binance klines x3, Hugging Face sentiment), and up to 7
    different frontend components call this endpoint independently on
    the same page load (candlestick chart, risk gauge, navbar, etc.).
    Without the lock below, a single page load used to trigger that same
    ~20-25s computation 4-5x in PARALLEL (each caller blocked on its own
    separate build_report() call) - now every concurrent caller during an
    in-progress computation waits on and shares that one same result
    instead of starting a redundant one.
    """
    now = time.time()
    if _signal_cache["report"] is not None and now - _signal_cache["at"] < SIGNAL_CACHE_SECONDS:
        return _signal_cache["report"]

    with _signal_lock:
        # Re-check after acquiring the lock - another thread may have just
        # finished computing it while this request was waiting.
        now = time.time()
        if _signal_cache["report"] is not None and now - _signal_cache["at"] < SIGNAL_CACHE_SECONDS:
            return _signal_cache["report"]
        try:
            report = build_report()
        except Exception as e:
            raise HTTPException(status_code=500, detail=str(e))
        _signal_cache["report"] = report
        _signal_cache["at"] = time.time()
        return report


@app.get("/api/paper-portfolio")
def get_paper_portfolio(wallet: str):
    """
    Current paper-trading state: equity, position, and full history - does
    NOT advance the tracker, just reads its current saved state.

    Pro-tier paywall temporarily disabled for frontend dev (matches the
    same call already made on the frontend side) - was gating this behind
    _require_tier(wallet, "PRO"). The data itself isn't wallet-specific
    anyway, it's one shared forward-tested portfolio.
    """
    return _load_state()


class ManualTradeRequest(BaseModel):
    usd_amount: float
    session_token: str


class AttachSignatureRequest(BaseModel):
    timestamp: str
    tx_signature: str
    session_token: str


def _require_tier(wallet: str, minimum: str, feature: str = "This feature"):
    order = {"NONE": 0, "BASIC": 1, "PRO": 2, "PREMIUM": 3}
    if order[onchain_subscription.get_tier(wallet)] < order[minimum]:
        raise HTTPException(
            status_code=403,
            detail=f"{feature} requires a {minimum}+ subscription. Upgrade your wallet's plan to unlock it.",
        )


def _resolve_wallet(session_token: str) -> str:
    """Turns a session token (proven by a wallet signature at login) back into
    the real wallet address - never trust a bare wallet string from the client
    for anything that changes state, since anyone can type in any address."""
    try:
        return wallet_auth.resolve_session(session_token)
    except ValueError as e:
        raise HTTPException(status_code=401, detail=str(e))


@app.get("/api/auth/challenge")
def get_auth_challenge(wallet: str):
    """Step 1 of Sign-In With Solana: a one-time message for this wallet to sign."""
    return {"message": wallet_auth.create_challenge(wallet)}


class AuthVerifyRequest(BaseModel):
    wallet: str
    signature: str  # base64-encoded signature over the challenge message


@app.post("/api/auth/verify")
def verify_auth(req: AuthVerifyRequest):
    """Step 2: verifies the signature genuinely came from this wallet's
    private key, and issues a session token proving real ownership."""
    try:
        token = wallet_auth.verify_and_create_session(req.wallet, req.signature)
        return {"session_token": token}
    except ValueError as e:
        raise HTTPException(status_code=401, detail=str(e))


@app.get("/api/manual-portfolio")
def get_manual_portfolio(wallet: str):
    """
    Current state of the SEPARATE manual paper account - user-controlled
    buy/sell, independent of the automatic daily tracker above. Each
    wallet gets its own isolated $100,000 account (keyed by wallet
    address in manual_trading.py), the way every real trading app works -
    not a single pot shared across every connected wallet. Read-only, so
    no signature proof is required just to view a balance - but actually
    buying/selling into it requires a Basic+ subscription (see
    manual_buy/manual_sell below).

    """
    try:
        return manual_trading.get_portfolio(wallet)
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))


@app.post("/api/manual-portfolio/buy")
def manual_buy(req: ManualTradeRequest):
    """Spends req.usd_amount of this wallet's cash on gold at the current live price. Basic tier required - no free plan."""
    wallet = _resolve_wallet(req.session_token)
    _require_tier(wallet, "BASIC", "Manual trading")
    try:
        return manual_trading.buy(wallet, req.usd_amount)
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))


@app.post("/api/manual-portfolio/sell")
def manual_sell(req: ManualTradeRequest):
    """Sells req.usd_amount worth of this wallet's held gold back to cash at the current live price. Basic tier required - no free plan."""
    wallet = _resolve_wallet(req.session_token)
    _require_tier(wallet, "BASIC", "Manual trading")
    try:
        return manual_trading.sell(wallet, req.usd_amount)
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))


@app.post("/api/manual-portfolio/attach-signature")
def manual_attach_signature(req: AttachSignatureRequest):
    """
    Attaches the confirmed on-chain signature to the trade it belongs to,
    once the record_trade transaction is actually confirmed - persisted
    server-side so the Trade History page can always show a working
    Solana explorer link for every past trade, not just the one shown
    transiently right after submit.
    """
    wallet = _resolve_wallet(req.session_token)
    try:
        return manual_trading.attach_signature(wallet, req.timestamp, req.tx_signature)
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))


@app.get("/api/platform-revenue")
def get_platform_revenue():
    """
    Business-facing revenue dashboard data - total business fees collected
    from manual and automated paper trades (see fees.py), separate from
    subscription revenue (real on-chain SOL, read via the treasury PDA
    balance, not tracked here) and separate from the real on-chain swap's
    own protocol-fee cut (also real SOL, tracked on-chain in the treasury
    PDA, not duplicated in this JSON ledger).
    """
    try:
        return fees.get_revenue_summary()
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))


@app.get("/api/subscription")
def get_subscription(wallet: str):
    """
    Current subscription details for a wallet address, read live from the
    real on-chain Subscription account - tier is NONE if that wallet has
    never paid, or its 30-day period has expired (there is no free plan).
    BASIC unlocks manual trading + predictions, PRO adds sentiment
    analysis + custom alerts, PREMIUM adds automated trading - each tier
    includes everything below it. started_at/expires_at let the UI show
    "active until X" - both are null when tier is NONE and the wallet has
    truly never paid; if a real-but-expired period is being shown as
    NONE, they're still populated so the UI can say when it lapsed.
    Read-only, so no proof of ownership is required just to check a tier.
    There is no corresponding upgrade endpoint here: upgrading is a real
    devnet SOL payment the wallet makes directly to the program (see
    lib/alphatrade-program.ts's buildUpgradeSubscriptionTransaction), not
    something this backend can grant.
    """
    try:
        details = onchain_subscription.get_subscription_details(wallet)
        return {"wallet": wallet, **details}
    except Exception as e:
        raise HTTPException(status_code=502, detail=f"Could not reach devnet RPC: {e}")


@app.post("/api/subscription/invalidate")
def invalidate_subscription_cache(wallet: str):
    """
    Drops this wallet's short-lived subscription cache (see
    onchain_subscription.ACCOUNT_CACHE_SECONDS) - called by the frontend
    right after it confirms a real upgrade_subscription transaction
    landed, so the very next /api/subscription (or any _require_tier gate
    check) is guaranteed to read the just-updated on-chain tier instead of
    possibly serving a stale pre-upgrade tier cached from moments before
    the payment. No auth needed - this only clears a cache, it can't grant
    or reveal anything.
    """
    onchain_subscription.invalidate(wallet)
    return {"ok": True}


class AutomatedToggleRequest(BaseModel):
    session_token: str


class EnableAutomatedRequest(BaseModel):
    session_token: str
    profile: str = "swing"  # "swing" | "long_term" | "pullback" | "hourly" - see automated_trading.VALID_PROFILES


@app.get("/api/automated-portfolio")
def get_automated_portfolio(wallet: str):
    """
    Current state of the SEPARATE automated paper account - the AI trades
    this one entirely on its own, once a day, with no user action at all.
    Pro-only to enable (checked in /enable below), but readable by anyone
    so a FREE-tier wallet can see what they'd be getting. Kept completely
    isolated from both manual_trading.py (user-driven) and
    paper_trading_tracker.py (the single shared forward-test record).
    """
    try:
        return automated_trading.get_portfolio(wallet)
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))


@app.post("/api/automated-portfolio/enable")
def enable_automated_portfolio(req: EnableAutomatedRequest):
    """Turns on automated trading for this wallet - Premium tier required.
    profile picks which validated horizon drives it (swing/long_term/pullback/hourly)."""
    wallet = _resolve_wallet(req.session_token)
    _require_tier(wallet, "PREMIUM", "Automated trading")
    try:
        return automated_trading.set_enabled(wallet, True, profile=req.profile)
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))


@app.post("/api/automated-portfolio/disable")
def disable_automated_portfolio(req: AutomatedToggleRequest):
    """Turns off automated trading for this wallet - no tier check needed to turn OFF."""
    wallet = _resolve_wallet(req.session_token)
    try:
        return automated_trading.set_enabled(wallet, False)
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))


class SetKillSwitchRequest(BaseModel):
    session_token: str
    kill_switch_pct: float | None = None


@app.post("/api/automated-portfolio/kill-switch")
def set_automated_kill_switch(req: SetKillSwitchRequest):
    """Sets (or clears, with null) a drawdown circuit breaker for this
    wallet's automated account - no tier check needed, same as turning the
    bot off, since this only ever makes the bot safer, never more active."""
    wallet = _resolve_wallet(req.session_token)
    try:
        return automated_trading.set_kill_switch(wallet, req.kill_switch_pct)
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))


class CreateAlertRequest(BaseModel):
    session_token: str
    metric: str
    threshold: float


class DeleteAlertRequest(BaseModel):
    session_token: str
    alert_id: str


@app.get("/api/alerts")
def list_alerts_endpoint(wallet: str):
    """Current alert conditions for a wallet (active and already-triggered) - read-only."""
    try:
        return alerts.list_alerts(wallet)
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))


@app.post("/api/alerts")
def create_alert_endpoint(req: CreateAlertRequest):
    """Creates a custom signal alert - Pro tier required, same gated feature TradingView charges for."""
    wallet = _resolve_wallet(req.session_token)
    _require_tier(wallet, "PRO", "Custom alerts")
    try:
        return alerts.create_alert(wallet, req.metric, req.threshold)
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))


@app.post("/api/alerts/delete")
def delete_alert_endpoint(req: DeleteAlertRequest):
    """Deletes one of this wallet's alerts, active or already-triggered."""
    wallet = _resolve_wallet(req.session_token)
    try:
        return alerts.delete_alert(wallet, req.alert_id)
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))


class MarkNotificationReadRequest(BaseModel):
    session_token: str
    notification_id: str


class MarkAllNotificationsReadRequest(BaseModel):
    session_token: str


@app.get("/api/notifications")
def list_notifications_endpoint(wallet: str):
    """
    This wallet's notification inbox - automated-trade confirmations and
    triggered custom alerts, newest first. Read-only, same reasoning as
    the other read-only endpoints: no proof of ownership needed just to
    view, only to mark things read.
    """
    try:
        return notifications.list_notifications(wallet)
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))


@app.post("/api/notifications/mark-read")
def mark_notification_read_endpoint(req: MarkNotificationReadRequest):
    wallet = _resolve_wallet(req.session_token)
    try:
        return notifications.mark_read(wallet, req.notification_id)
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))


@app.post("/api/notifications/mark-all-read")
def mark_all_notifications_read_endpoint(req: MarkAllNotificationsReadRequest):
    wallet = _resolve_wallet(req.session_token)
    try:
        return notifications.mark_all_read(wallet)
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))


@app.post("/api/paper-portfolio/tick")
def tick_paper_portfolio():
    """
    Advances the paper-trading tracker by one day: settles yesterday's
    bet against the real price move, records the outcome, and opens
    today's new position. Call this at most once per real day - calling
    it twice in the same day just re-settles against a near-identical
    price and adds a noisy extra data point.
    """
    try:
        state, settlement = run_daily_tick()
        return {"state": state, "settlement": settlement}
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))


@app.get("/api/price-history")
def get_price_history(days: int = 90, symbol: str = "XAU/USD"):
    """Real historical daily closes, for charting - no mock data."""
    try:
        csv_path = math_engine._KNOWN_SYMBOLS[symbol]["price_csv"]
    except KeyError:
        raise HTTPException(status_code=404, detail=f"Unknown symbol '{symbol}'")

    df = pd.read_csv(csv_path)
    df.columns = [c.lower() for c in df.columns]
    df["date"] = pd.to_datetime(df["date"])
    df = df.sort_values("date").tail(days)
    return [
        {"date": row["date"].strftime("%Y-%m-%d"), "close": float(row["close"])}
        for _, row in df.iterrows()
    ]


@app.get("/api/price-history-multi")
def get_price_history_multi(days: int = 90):
    """
    Real historical daily closes from all three gold sources this
    project actually has, for the Market page's multi-exchange chart:
    Twelve Data XAU/USD, Yahoo Finance GC=F (COMEX futures), and
    Binance PAXG/USDT - each its own real feed, not one series
    duplicated three times.
    """
    from live_price_feed import get_historical_daily_closes

    def read_csv_series(symbol: str):
        csv_path = math_engine._KNOWN_SYMBOLS[symbol]["price_csv"]
        df = pd.read_csv(csv_path)
        df.columns = [c.lower() for c in df.columns]
        df["date"] = pd.to_datetime(df["date"])
        df = df.sort_values("date").tail(days)
        return [{"date": row["date"].strftime("%Y-%m-%d"), "close": float(row["close"])} for _, row in df.iterrows()]

    return {
        "xau_usd": read_csv_series("XAU/USD"),
        "gc_f": read_csv_series("GC=F"),
        "paxg_usdt": get_historical_daily_closes(days),
    }


@app.get("/api/live-price")
def get_live_price(symbol: str = "XAU/USD"):
    """
    The actual genuinely-live price - now polled from Binance's public
    PAXG/USDT ticker (zero API key, no rate-limit budget to manage),
    cached 5 seconds server-side. PAXG (Paxos Gold) is a token backed
    1:1 by physical gold bars and tracks spot XAU/USD within a few
    cents. Previously used Twelve Data (capped at 800 calls/day,
    5-minute cache); switched to get a genuinely faster-refreshing live
    tick with no quota to worry about (see live_price_feed.py).
    """
    if symbol != "XAU/USD":
        raise HTTPException(status_code=404, detail=f"Live feed only supports XAU/USD, not '{symbol}'")
    try:
        from live_price_feed import get_current_gold_price_detailed
        detail = get_current_gold_price_detailed()
        return {"symbol": symbol, "price": detail["price"], "source": detail["source"]}
    except Exception as e:
        raise HTTPException(status_code=502, detail=f"Live price feed unavailable: {e}")


# Only the well-known, meaningful reversal/continuation patterns that
# traders actually act on - TA-Lib's full 61-pattern set includes many
# extremely common, low-significance ones (plain Doji, Shortline,
# Highwave, Inside, Takuri, etc.) that fire on a huge share of candles
# and would flood the chart with noise rather than real signal.
NOTABLE_COLUMNS = [
    "CDL_ENGULFING", "CDL_HAMMER", "CDL_HANGINGMAN", "CDL_INVERTEDHAMMER",
    "CDL_SHOOTINGSTAR", "CDL_MORNINGSTAR", "CDL_EVENINGSTAR",
    "CDL_MORNINGDOJISTAR", "CDL_EVENINGDOJISTAR", "CDL_3WHITESOLDIERS",
    "CDL_3BLACKCROWS", "CDL_DARKCLOUDCOVER", "CDL_PIERCING",
    "CDL_HARAMI", "CDL_HARAMICROSS", "CDL_MARUBOZU", "CDL_3OUTSIDE", "CDL_3INSIDE",
]


def _load_clean_ohlc(symbol: str) -> pd.DataFrame:
    import pandas_ta as ta

    try:
        csv_path = math_engine._KNOWN_SYMBOLS[symbol]["price_csv"]
    except KeyError:
        raise HTTPException(status_code=404, detail=f"Unknown symbol '{symbol}'")

    df = pd.read_csv(csv_path)
    df.columns = [c.lower() for c in df.columns]
    df["date"] = pd.to_datetime(df["date"])
    df = df.sort_values("date").reset_index(drop=True)
    for col in ["open", "high", "low", "close"]:
        df[col] = pd.to_numeric(df[col], errors="coerce")
    if "volume" in df.columns:
        df["volume"] = pd.to_numeric(df["volume"], errors="coerce")
    df = df.dropna(subset=["open", "high", "low", "close"])
    df = df.drop_duplicates(subset=["date"], keep="last").reset_index(drop=True)

    df["sma20"] = ta.sma(df["close"], length=20)
    df["ema50"] = ta.ema(df["close"], length=50)

    all_patterns_df = ta.cdl_pattern(df["open"], df["high"], df["low"], df["close"], name="all")
    matching_cols = [c for c in NOTABLE_COLUMNS if c in all_patterns_df.columns]
    patterns_df = all_patterns_df[matching_cols]
    df = pd.concat([df, patterns_df], axis=1)
    return df


@app.get("/api/candlestick-history")
def get_candlestick_history(days: int = 120, symbol: str = "XAU/USD"):
    """
    Real OHLC candles plus real detected candlestick patterns (TA-Lib,
    via pandas_ta.cdl_pattern - the same library installed earlier for
    the daily model's candlestick-Z feature). Every pattern flagged here
    is a genuine TA-Lib detection on real price data, not decorative.
    Also includes real volume (when the instrument has it - XAU/USD spot
    does not, GC=F futures does, honestly reported rather than faked) and
    real SMA20/EMA50 for the optional moving-average overlay.
    """
    df = _load_clean_ohlc(symbol)
    has_volume = "volume" in df.columns and df["volume"].notna().any()
    df = df.tail(days).reset_index(drop=True)

    pattern_cols = [c for c in NOTABLE_COLUMNS if c in df.columns]
    candles = []
    for _, row in df.iterrows():
        detected = []
        for col in pattern_cols:
            val = row[col]
            if pd.notna(val) and val != 0:
                detected.append({
                    "name": col.replace("CDL_", "").replace("_", " ").title(),
                    "direction": "bullish" if val > 0 else "bearish",
                })
        candles.append({
            "date": row["date"].strftime("%Y-%m-%d"),
            "open": float(row["open"]),
            "high": float(row["high"]),
            "low": float(row["low"]),
            "close": float(row["close"]),
            "volume": float(row["volume"]) if has_volume and pd.notna(row.get("volume")) else None,
            "sma20": float(row["sma20"]) if pd.notna(row["sma20"]) else None,
            "ema50": float(row["ema50"]) if pd.notna(row["ema50"]) else None,
            "patterns": detected,
        })
    return {"has_volume": has_volume, "candles": candles}


@app.get("/api/candlestick-history-intraday")
def get_candlestick_history_intraday(interval: str = "15m", limit: int = 300):
    """
    Real intraday OHLC candles (5m/15m/30m/2h) for the chart's interval
    selector - see intraday_candles.py. Same candle shape as
    /api/candlestick-history (sma20/ema50/patterns included), except
    `date` is a real unix-second timestamp here instead of a 'yyyy-mm-dd'
    string, since intraday bars need sub-day precision.
    """
    try:
        return intraday_candles.fetch_intraday_candles(interval, limit)
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))
    except requests.RequestException as e:
        raise HTTPException(status_code=502, detail=f"Could not reach Binance: {e}")


@app.get("/api/pattern-reliability")
def get_pattern_reliability(symbol: str = "XAU/USD", horizon_days: int = 5):
    """
    Real historical reliability of each detected pattern - not folklore.
    For every past occurrence of a bullish/bearish pattern, checks whether
    the price actually moved in the implied direction `horizon_days`
    trading days later, over the FULL available history (not just the
    chart's visible window). Same validate-before-trust approach used
    throughout this project for the price/sentiment models.
    """
    df = _load_clean_ohlc(symbol)
    df["future_return"] = df["close"].shift(-horizon_days) / df["close"] - 1

    pattern_cols = [c for c in NOTABLE_COLUMNS if c in df.columns]
    results = []
    for col in pattern_cols:
        bullish = df[(df[col] > 0) & df["future_return"].notna()]
        bearish = df[(df[col] < 0) & df["future_return"].notna()]

        entry = {"name": col.replace("CDL_", "").replace("_", " ").title()}
        if len(bullish) > 0:
            entry["bullish_occurrences"] = int(len(bullish))
            entry["bullish_accuracy"] = float((bullish["future_return"] > 0).mean())
        if len(bearish) > 0:
            entry["bearish_occurrences"] = int(len(bearish))
            entry["bearish_accuracy"] = float((bearish["future_return"] < 0).mean())
        if "bullish_occurrences" in entry or "bearish_occurrences" in entry:
            results.append(entry)

    return {"horizon_days": horizon_days, "patterns": results}


_news_cache: dict = {"rows": None, "at": 0.0}
NEWS_CACHE_SECONDS = 90  # a little under news-feed.tsx's own 120s poll interval
_news_lock = threading.Lock()


def _fetch_news_rows(limit: int):
    """The actual (slow) work - a live Hugging Face Hub pull, with a
    NewsAPI+FinBERT fallback - pulled out of get_news so it can sit
    behind the cache/lock below instead of re-running on every single
    poll from news-feed.tsx (same fix applied to /api/signal: a live
    network call on every request compounds badly across polling
    components)."""
    import datetime
    try:
        live_date, live_rows = live_sentiment.pull_latest_validated_live_sentiment()
        if live_rows and live_date == datetime.date.today().isoformat():
            live_rows = sorted(live_rows, key=lambda r: r["date"], reverse=True)
            return live_rows[:limit]
    except Exception:
        pass

    try:
        live_signal = live_sentiment.get_live_sentiment_signal()
        if live_signal:
            today = live_signal["date"]
            return [
                {
                    "date": today,
                    "headline": h["headline"],
                    "sentiment": h["sentiment"],
                    "prob_positive": h["confidence"] if h["sentiment"] == "POSITIVE" else 0.0,
                    "prob_negative": h["confidence"] if h["sentiment"] == "NEGATIVE" else 0.0,
                    "prob_neutral": h["confidence"] if h["sentiment"] == "NEUTRAL" else 0.0,
                }
                for h in live_signal["headlines"][:limit]
            ]
    except Exception:
        pass

    files = sorted(glob.glob(os.path.join(BASE_DIR, "backtest_*_results_scored.jsonl")))
    rows = []
    for f in files:
        rows += [json.loads(l) for l in open(f)]
    rows.sort(key=lambda r: r["date"], reverse=True)
    return rows[:limit]


@app.get("/api/news")
def get_news(limit: int = 10, wallet: str | None = None):
    """
    Most recent real, scored headlines. Prefers today's LIVE run from the
    validated model (scratchpad/kaggle_live_sentiment.py, run on Kaggle)
    if one exists on the Hub. If that file is stale (not from today - the
    Kaggle job is a manual/periodic step, not something this backend can
    trigger), falls back to fetching genuinely fresh headlines right now
    via NewsAPI + FinBERT (live_sentiment.get_live_sentiment_signal) so
    the feed still actually moves. Only falls back to old 2018-2020
    backtest headlines if both of those are unavailable.

    Sentiment analysis is a PRO+ feature per the pricing-tier redesign
    (Basic = predictions only). Gated only when a wallet is passed, so
    callers that don't yet send one keep their current behavior rather
    than breaking outright - the frontend still needs to start passing
    the connected wallet here to actually enforce this paywall end to end.
    """
    if wallet is not None:
        _require_tier(wallet, "PRO", "Sentiment analysis")

    now = time.time()
    if _news_cache["rows"] is not None and now - _news_cache["at"] < NEWS_CACHE_SECONDS:
        return _news_cache["rows"][:limit]

    with _news_lock:
        now = time.time()
        if _news_cache["rows"] is not None and now - _news_cache["at"] < NEWS_CACHE_SECONDS:
            return _news_cache["rows"][:limit]
        rows = _fetch_news_rows(max(limit, 15))
        _news_cache["rows"] = rows
        _news_cache["at"] = time.time()
        return rows[:limit]


@app.get("/api/model-info")
def get_model_info():
    """
    Real feature importances straight from the trained, validated models -
    not fabricated technical indicators. Shows exactly what each model
    actually looks at, and how much weight it puts on each feature.

    "next_day"/"week"/"month" now reflect the RandomForest regime-aware
    model (math_engine.predict_gold_multihorizon) that replaced the old
    XGBoost next-day-only model. Previously this endpoint reported a
    stale "61-67%" next-day figure left over from before the DPO leak
    fix elsewhere in this project (see predict_price_direction's
    docstring) - that number was never real; honest validated numbers
    are used here instead.
    """
    math_engine.predict_gold_multihorizon()  # ensures all 3 models are loaded
    math_engine.predict_5min_direction()  # ensures 5-min model is loaded

    five_min_model = math_engine._five_min_model
    five_min_features = math_engine._five_min_features
    gold_features = math_engine._gold_mh_features

    return {
        "next_day": {
            "features": gold_features,
            "importances": [float(x) for x in math_engine._gold_mh_models[1].feature_importances_],
            "validated_accuracy_range": "52-56% (near-chance, inconsistent across time windows)",
        },
        "week": {
            "features": gold_features,
            "importances": [float(x) for x in math_engine._gold_mh_models[5].feature_importances_],
            "validated_accuracy_range": "~62% (real, modest edge)",
        },
        "month": {
            "features": gold_features,
            "importances": [float(x) for x in math_engine._gold_mh_models[21].feature_importances_],
            "validated_accuracy_range": "~69% (real, strongest of the three)",
        },
        "five_min": {
            "features": five_min_features,
            "importances": [float(x) for x in five_min_model.feature_importances_],
            "validated_accuracy_range": "65-73% (regime-dependent)",
        },
    }


@app.get("/api/indicator-breakdown")
def get_indicator_breakdown(symbol: str = "XAU/USD"):
    """
    Each individual technical indicator's own current reading - DPO, SMI,
    candlestick Z-score - separate from the combined model decision in
    /api/signal. Shows what's driving the call, not a replacement for it.
    """
    try:
        return math_engine.get_indicator_breakdown(symbol=symbol)
    except math_engine.UnknownSymbolError as e:
        raise HTTPException(status_code=404, detail=str(e))
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))


@app.get("/api/signal-health")
def get_signal_health():
    """Real rolling live accuracy from actually-settled paper trades -
    not a mock number."""
    return signal_monitor.check_signal_health()


@app.get("/")
def root():
    return {"status": "ok", "service": "AlphaTrade real signal API"}


if __name__ == "__main__":
    import uvicorn
    # Render (and most PaaS hosts) assign the actual listen port at
    # runtime via $PORT and route traffic to whatever that is - binding
    # to a fixed 8000 instead would make the platform's health check
    # fail immediately. Falls back to 8000 for local dev, unchanged.
    uvicorn.run(app, host="0.0.0.0", port=int(os.environ.get("PORT", 8000)))
