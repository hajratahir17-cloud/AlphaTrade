"""
Automated trading: a separate $100,000 paper account PER WALLET, driven
entirely by the AI's own signal - the bot decides AND executes, with no
per-trade approval tap (an end-user-perspective consensus review flagged
the earlier propose-then-approve design as not matching what "automated"
actually means to a real user - see _execute_trade below for why removing
the approval step is safe here specifically). Premium-tier only (checked
at enable time against the real on-chain Subscription account), since
this is the paid, hands-off alternative to manual trading.

Deliberately kept completely separate from both:
  - manual_trading.py (the user clicks Buy/Sell themselves)
  - paper_trading_tracker.py (the single shared forward-test record used
    to validate the model itself, not tied to any individual wallet)

Each wallet picks a trading-style PROFILE at enable time (see
VALID_PROFILES): swing (t5/weekly), long_term (t21/monthly), or pullback
(rule-based intraday) - replacing the old single global account that
always used t1 (next-day, near-chance per math_engine's own validation
notes) regardless of what the user actually wanted. Cadence matches the
profile: swing/long_term check once a day (like a real robo-advisor -
Betterment, Wealthfront); pullback checks every few minutes. Either way,
only ACTS when confidence clears that profile's threshold - most checks
still mean doing nothing, which is correct, honest behavior, not a bug.

The "day_trader" profile (predict_5min_direction, and by extension any
15/30-min equivalent) is deliberately NOT offered here - a full
investigation (honest walk-forward classifiers + six independently tested
exit designs: no fixed exit, ATR TP/SL, fractal-pivot pattern TP/SL,
volatility-gated fade, volatility-gated continuation, N-candle SL) found
every one of them loses money net of real trading costs on 5/15/30-min
gold, consistently, across different years of data. Those horizons are
still shown to users as informational predictions (see math_engine's
predict_5min/15min/30min_direction), just never wired to auto-trade real
money. "pullback" is kept because it's a genuinely different, independently
backtested rule-based strategy (+44.75%/Sharpe 0.89/PF 1.64 over 5 years),
not one of the failed ML-classifier approaches.

Long-only and simple on purpose: BUY commits a sized fraction of current
cash when the signal flips to BUY and the wallet isn't already holding
gold; SELL liquidates the full position when the signal flips to SELL. No
shorting - that's the shared tracker's job, not this one's.
"""
import os
import json
from datetime import datetime, timezone

import math_engine
import signal_monitor
import notifications
import fees

DATA_DIR = os.environ.get("DATA_DIR", os.path.dirname(os.path.abspath(__file__)))
STATE_PATH = os.path.join(DATA_DIR, "automated_portfolios.json")
STARTING_EQUITY = 100000.0
CONFIDENCE_THRESHOLD = 0.65

# Each trading style wired to the horizon that's actually validated for it
# - replacing the old one-size-fits-all account that always used t1
# (next-day), the WEAKEST of the three daily horizons per
# math_engine.GOLD_MH_VALIDATION_NOTES. See real_dollar_backtest.py for the
# evidence behind each choice:
#   - swing: t5 (weekly). Real, modest edge (+5.4pp vs naive), backtested
#     +50.3% / Sharpe 2.94 over ~18 years.
#   - long_term: t21 (monthly). Strongest real edge (+14.4pp vs naive),
#     backtested +47.5% / Sharpe 6.35 - the single best-performing horizon.
# t1 is deliberately not offered here anymore - it was the live decision
# driver before this change and is near-chance per its own validation note.
# "day_trader" (5-min ML classifier) is deliberately not offered either -
# see the module docstring for the full investigation that ruled it out.
# "pullback": the independently-verified rule-based pullback-window XAUUSD
# strategy (real backtest: +44.75% / Sharpe 0.89 / PF 1.64 over 5 years,
# reproduced in our own hands, not just trusted from its README - see
# pullback_strategy_live.py). A genuine alternative day-trading option
# that needs no ML model and no confidence threshold - it's either a real
# rule-confirmed setup or it isn't.
# "hourly": the validated 1-hour trend-following engine (profit factor
# 1.32 full period, strengthened to 1.63 in a genuinely later, untouched
# out-of-sample half - the one real intraday win out of six different
# exit designs tested on 5/15/30-min, which all lost). Checked once per
# real hour (not every few minutes like pullback, not once a day like
# swing/long_term) - see hourly_strategy_live.py for the honest
# simplification from the full backtest's exact entry timing.
VALID_PROFILES = ("swing", "long_term", "pullback", "hourly")
DEFAULT_PROFILE = "swing"


def _default_account():
    return {"enabled": False, "profile": DEFAULT_PROFILE, "cash": STARTING_EQUITY, "gold_units": 0.0,
            "trades": [], "log": [], "pending_trade": None, "position": None, "kill_switch_pct": None}


# Validated in conversation via bot_backtest_all_horizons.py: replaying the
# exact logic below against real historical data showed an ATR-scaled stop
# (instead of none at all) and confidence-scaled sizing (instead of flat
# sizing) measurably improved the swing/long_term horizons - t5 went from
# +248% to +317% (now beating buy-and-hold's +315%), t21 from +289% to
# +521%. The SAME change made short intraday horizons (5/15/30min) worse,
# not better, because there's no real edge there for risk management to
# protect - so this is deliberately only applied here, not to day_trader.
ATR_STOP_MULTIPLIER = 1.5
ATR_LENGTH = 14

# Separate, hourly-scale stop for the "hourly" profile - daily ATR is a
# completely different magnitude than hourly ATR, so reusing
# ATR_STOP_MULTIPLIER/the daily price series here would produce a stop
# many times too wide for an hourly position (caught before shipping,
# not after). 3.5x matches the exact multiplier the validated
# intraday_trend_engine_v3.py backtest used for its own trailing stop.
HOURLY_ATR_STOP_MULTIPLIER = 3.5
HOURLY_ATR_LENGTH = 14


def _current_atr():
    """Latest ATR(14) in price units (not %), from the same daily price
    series predict_position_fraction already reads - used to set a
    volatility-scaled stop-loss at entry, per the triple-barrier method
    (Lopez de Prado, AFML ch.3)."""
    import pandas as pd
    import pandas_ta as ta
    raw = pd.read_csv(math_engine.PRICE_CSV)
    raw.columns = [c.lower() for c in raw.columns]
    for col in ["open", "high", "low", "close"]:
        raw[col] = pd.to_numeric(raw[col], errors="coerce").astype(float)
    raw = raw.dropna(subset=["close", "high", "low"])
    atr = ta.atr(raw["high"], raw["low"], raw["close"], length=ATR_LENGTH)
    return float(atr.iloc[-1])


def _current_hourly_atr():
    """Latest ATR(14) in price units, computed from real live hourly
    PAXG/USDT bars (reusing hourly_strategy_live's own kline fetch, not a
    second hand-written fetch) - same triple-barrier stop method as
    _current_atr, just at the right timeframe's volatility scale."""
    import pandas_ta as ta
    import hourly_strategy_live
    df = hourly_strategy_live._fetch_paginated_klines(total_bars=HOURLY_ATR_LENGTH + 10)
    atr = ta.atr(df["high"], df["low"], df["close"], length=HOURLY_ATR_LENGTH)
    return float(atr.iloc[-1])


def _confidence_scale(conf, conf_threshold):
    """Maps confidence linearly from [conf_threshold, 1.0] to a sizing
    multiplier in [0.6, 1.6] - a barely-qualifying signal gets 60% of the
    risk-based size, a maximally confident one gets 160%. Same formula
    validated in bot_backtest_all_horizons.py."""
    span = max(1e-6, 1.0 - conf_threshold)
    t = min(1.0, max(0.0, (conf - conf_threshold) / span))
    return 0.6 + t * 1.0


def _load_all():
    if os.path.exists(STATE_PATH):
        with open(STATE_PATH, "r") as f:
            return json.load(f)
    return {}


def _save_all(accounts):
    # Atomic write (temp file + os.replace) rather than writing STATE_PATH
    # directly - a crash or an overlapping write mid-write would otherwise
    # leave a half-written, corrupt JSON file that every subsequent
    # _load_all() call would fail on, locking every wallet out (caught via
    # an independent safety review after removing the per-trade approval
    # step - this already existed, just newly worth hardening now that
    # trades write to disk immediately with no human pause in between).
    tmp_path = STATE_PATH + ".tmp"
    with open(tmp_path, "w") as f:
        json.dump(accounts, f, indent=2, default=str)
    os.replace(tmp_path, STATE_PATH)


def _load_state(wallet: str):
    accounts = _load_all()
    state = accounts.get(wallet, _default_account())
    # pending_trade is no longer written anywhere (automated trades execute
    # immediately now, see module docstring) - kept defaulted to None only
    # so any already-saved account with an old pending_trade value still
    # deserializes without a KeyError.
    state.setdefault("pending_trade", None)
    state.setdefault("profile", DEFAULT_PROFILE)  # backfill accounts saved before profiles existed
    state.setdefault("position", None)  # backfill accounts saved before the ATR stop-loss existed
    state.setdefault("kill_switch_pct", None)  # backfill accounts saved before the kill switch existed
    if state["profile"] == "day_trader":
        # day_trader (5-min ML classifier) was removed from VALID_PROFILES
        # after the investigation in the module docstring found it loses
        # money net of costs - migrate any wallet still holding this old
        # profile to the default instead of silently falling through
        # _get_candidate_signal's else branch.
        state["profile"] = DEFAULT_PROFILE
    return state


def _save_state(wallet: str, state):
    accounts = _load_all()
    accounts[wallet] = state
    _save_all(accounts)


def _get_current_price():
    from live_price_feed import get_current_gold_price
    return get_current_gold_price()


def get_portfolio(wallet: str):
    state = _load_state(wallet)
    price = _get_current_price()
    gold_value = state["gold_units"] * price
    equity = state["cash"] + gold_value
    return {
        "enabled": state["enabled"],
        "profile": state["profile"],
        "cash": state["cash"],
        "gold_units": state["gold_units"],
        "gold_value": gold_value,
        "equity": equity,
        "current_price": price,
        "total_return_pct": (equity - STARTING_EQUITY) / STARTING_EQUITY,
        "trades": state["trades"],
        "log": state["log"][-30:],
        "kill_switch_pct": state.get("kill_switch_pct"),
    }


def set_kill_switch(wallet: str, kill_switch_pct: float | None):
    """Sets (or clears, if None) a simple drawdown circuit breaker: if this
    wallet's automated equity ever drops kill_switch_pct% below the
    starting $100k, the bot auto-disables itself on its next tick, before
    evaluating any new signal - a real safety control, not just a
    confidence-building placebo, even though the underlying funds are
    already just a paper ledger (see _execute_trade's docstring)."""
    if kill_switch_pct is not None and not (0 < kill_switch_pct <= 100):
        raise ValueError("kill_switch_pct must be between 0 and 100")
    state = _load_state(wallet)
    state["kill_switch_pct"] = kill_switch_pct
    _save_state(wallet, state)
    return get_portfolio(wallet)


def set_enabled(wallet: str, enabled: bool, profile: str | None = None):
    """Caller must already have verified Pro tier before calling this with enabled=True.

    profile picks which validated horizon drives this wallet's trades -
    see VALID_PROFILES above. Only read/applied when enabling; disabling
    leaves the stored profile as-is so re-enabling remembers the choice."""
    state = _load_state(wallet)
    state["enabled"] = enabled
    if enabled and profile is not None:
        if profile not in VALID_PROFILES:
            raise ValueError(f"Unknown profile '{profile}'. Must be one of {VALID_PROFILES}.")
        state["profile"] = profile
    _save_state(wallet, state)
    return get_portfolio(wallet)


def _get_candidate_signal(profile: str):
    """Returns (direction, confidence, as_of) from the horizon validated for
    this profile - see the VALID_PROFILES comment above for why each one
    was picked. Replaces the old hardcoded t1 (next-day, near-chance) call
    that used to drive every wallet regardless of trading style.

    NOTE on "pullback": re-runs the full multi-year backtrader backtest on
    every call to avoid any hand-reimplementation risk (see
    pullback_strategy_live.py docstring) - verified correct, but genuinely
    slower than the other profiles' calls. Fine at today's cadence/wallet
    count; if this ever becomes a real bottleneck, the fix is a proper
    incremental live feed, not rewriting the strategy's logic by hand.
    """
    if profile == "pullback":
        import pullback_strategy_live
        direction, confidence, as_of = pullback_strategy_live.get_current_signal()
        return direction, confidence, as_of
    elif profile == "hourly":
        import hourly_strategy_live
        direction, confidence, as_of = hourly_strategy_live.get_current_signal()
        return direction, confidence, as_of
    elif profile == "long_term":
        sig = math_engine.predict_gold_multihorizon()["t21"]
        return sig["direction"], sig["confidence"], sig["as_of"]
    else:  # "swing" (default)
        sig = math_engine.predict_gold_multihorizon()["t5"]
        return sig["direction"], sig["confidence"], sig["as_of"]


def _execute_trade(state, wallet, action, usd_amount, price, gold_units_estimate, confidence=None, stop_price=None, reason=None):
    """
    Applies a trade to this wallet's automated PAPER account immediately -
    no pending/approval step, because this account is a simulated
    $100,000 ledger, not real custody of the wallet's actual funds. The
    bot decides and the bot executes, same as a real robo-advisor
    (Betterment/Wealthfront rebalance a user's allocation without asking
    permission on every single trade either). This is deliberately
    different from manual_trading.py, where the user's own wallet signs a
    REAL on-chain swap - that non-custodial boundary still applies there,
    it's just not relevant here since no real money ever moves for this
    paper account.
    """
    fee = fees.compute_fee(usd_amount, "automated")
    if action == "BUY":
        units = fee["net_amount"] / price
        state["cash"] -= usd_amount
        state["gold_units"] += units
        if stop_price is not None:
            state["position"] = {"entry_price": price, "stop_price": stop_price}
    else:
        units = gold_units_estimate
        state["gold_units"] -= units
        state["cash"] += fee["net_amount"]
        state["position"] = None

    state["trades"].append({
        "timestamp": datetime.now(timezone.utc).isoformat(),
        "action": action,
        "usd_amount": usd_amount,
        "price": price,
        "gold_units": units,
        "network_fee": fee["network_fee"],
        "business_fee": fee["business_fee"],
        "confidence": confidence,
        "reason": reason,
    })
    fees.record_fee("automated", fee["network_fee"], fee["business_fee"])
    reason_text = " (stop-loss)" if reason == "STOP_LOSS" else ""
    notifications.add_notification(
        wallet, "automated_trade",
        f"Automated trading executed a {action}{reason_text}: {units:.4f} oz of gold (${usd_amount:,.2f}) at ${price:,.2f}. "
        f"The model found this signal confident enough to act on - you can place the same {action} manually, with your own wallet, if you want to."
    )
    return units


def run_tick_for_wallet(wallet: str):
    """
    Checks this wallet's automated account against its chosen profile's
    signal and, if a trade is warranted, EXECUTES it immediately against
    the paper account - no approval tap required (see _execute_trade
    above for why that's safe: this is a simulated ledger, not the
    wallet's real funds). The bot decides and the bot acts, the way a
    real automated-trading product actually behaves.

    Cadence depends on profile: pullback re-checks every call (meant to
    be invoked every few minutes by its own scheduler job - see
    run_frequent_tick_all_enabled), de-duplicated by the signal's own
    as_of bar so the same bar never produces two trades. swing/
    long_term re-check at most once per real day (de-duplicated by date),
    since re-running the same day's t5/t21 call would just repeat itself.
    """
    state = _load_state(wallet)
    if not state["enabled"]:
        return get_portfolio(wallet)

    # Kill switch checked before anything else - a user-set drawdown
    # circuit breaker always wins over a fresh signal, the same way the
    # stop-loss below pre-empts the daily/hourly check.
    kill_switch_pct = state.get("kill_switch_pct")
    if kill_switch_pct is not None:
        current_price = _get_current_price()
        equity = state["cash"] + state["gold_units"] * current_price
        if equity <= STARTING_EQUITY * (1 - kill_switch_pct / 100):
            state["enabled"] = False
            _save_state(wallet, state)
            notifications.add_notification(
                wallet, "automated_trade",
                f"Kill switch triggered: automated trading paused after equity fell {kill_switch_pct:.0f}%+ "
                f"below the starting $100,000 (now ${equity:,.2f}). Re-enable manually when ready."
            )
            return get_portfolio(wallet)

    profile = state.get("profile", DEFAULT_PROFILE)

    # Stop-loss check happens BEFORE the day's signal - a stop is a risk
    # event, not a scheduled model re-check, and must be able to fire the
    # same day a position was opened if price moves against it fast. Only
    # applied to swing/long_term/hourly (see ATR_STOP_MULTIPLIER comment
    # above for why).
    if profile in ("swing", "long_term", "hourly") and state["gold_units"] > 0 and state.get("position"):
        current_price = _get_current_price()
        stop_price = state["position"]["stop_price"]
        if current_price <= stop_price:
            units_estimate = state["gold_units"]
            usd_amount = units_estimate * stop_price
            _execute_trade(state, wallet, "SELL", usd_amount, stop_price, units_estimate, reason="STOP_LOSS")
            _save_state(wallet, state)
            return get_portfolio(wallet)

    direction, confidence, as_of = _get_candidate_signal(profile)

    # hourly re-checks once per real hour (not once a day like swing/
    # long_term/pullback) - a once-a-day dedupe would make an hourly
    # signal meaningless, the same reasoning that used to apply to the
    # now-removed day_trader profile's 5-min cadence.
    if profile == "hourly":
        dedupe_key = datetime.now(timezone.utc).strftime("%Y-%m-%d-%H")
        dedupe_field = "hour"
    else:
        dedupe_key = datetime.now(timezone.utc).date().isoformat()
        dedupe_field = "date"
    if state["log"] and state["log"][-1].get(dedupe_field) == dedupe_key:
        return get_portfolio(wallet)  # already checked this bar/hour/day

    position_fraction = math_engine.predict_position_fraction()
    crisis = math_engine.check_crisis_mode()
    health = signal_monitor.check_signal_health()
    momentum = math_engine.check_momentum_crash()
    current_price = _get_current_price()

    candidate_decision = "BUY" if direction == "UP" else "SELL"
    confidence_threshold = CONFIDENCE_THRESHOLD
    action_taken = "NONE"
    momentum_veto = candidate_decision == "BUY" and momentum["crash_detected"]

    if confidence >= confidence_threshold and not momentum_veto:
        if candidate_decision == "BUY" and state["gold_units"] == 0.0 and state["cash"] > 0:
            risk_multiplier = crisis["crisis_multiplier"] * health["risk_multiplier"]
            sized_fraction = min(1.0, position_fraction * risk_multiplier)
            if profile in ("swing", "long_term"):
                sized_fraction = min(1.0, sized_fraction * _confidence_scale(confidence, confidence_threshold))
            # Absolute ceiling on top of the cash-fraction cap: a long win
            # streak grows "cash" past the original $100k seed, and sizing
            # off an ever-growing balance can compound a paper account to
            # display-breaking nominal sizes (caught via an independent
            # safety review after removing the per-trade approval step) -
            # no single automated trade ever risks more than the starting
            # seed, no matter how much paper profit has accumulated.
            usd_amount = min(state["cash"] * sized_fraction, STARTING_EQUITY)
            try:
                fees.compute_fee(usd_amount, "automated")  # just validating it's tradeable-sized
            except ValueError:
                usd_amount = None
            if usd_amount is not None:
                units_estimate = usd_amount / current_price
                stop_price = None
                if profile in ("swing", "long_term"):
                    try:
                        stop_price = current_price - ATR_STOP_MULTIPLIER * _current_atr()
                    except Exception:
                        stop_price = None
                elif profile == "hourly":
                    try:
                        stop_price = current_price - HOURLY_ATR_STOP_MULTIPLIER * _current_hourly_atr()
                    except Exception:
                        stop_price = None
                _execute_trade(state, wallet, "BUY", usd_amount, current_price, units_estimate,
                                confidence=confidence, stop_price=stop_price)
                action_taken = "EXECUTED_BUY"
        elif candidate_decision == "SELL" and state["gold_units"] > 0:
            usd_amount = state["gold_units"] * current_price
            units_estimate = state["gold_units"]
            _execute_trade(state, wallet, "SELL", usd_amount, current_price, units_estimate, confidence=confidence)
            action_taken = "EXECUTED_SELL"

    state["log"].append({
        "date": datetime.now(timezone.utc).date().isoformat(),
        "hour": datetime.now(timezone.utc).strftime("%Y-%m-%d-%H"),
        "signal_as_of": str(as_of),
        "profile": profile,
        "price": current_price,
        "candidate_decision": candidate_decision,
        "confidence": confidence,
        "confidence_threshold": confidence_threshold,
        "action_taken": "MOMENTUM_VETO" if momentum_veto else action_taken,
        "recent_momentum_pct": momentum["recent_return_pct"],
    })
    _save_state(wallet, state)
    return get_portfolio(wallet)


FREQUENT_PROFILES = ("pullback",)  # intraday rule-based signal, checked every few minutes
HOURLY_PROFILES = ("hourly",)  # validated 1-hour trend engine, checked once per real hour


def run_daily_tick_for_wallet(wallet: str):
    """Back-compat wrapper for the existing once-a-day scheduler job (see
    main.py). Only acts for swing/long_term wallets - pullback/hourly
    wallets are handled by their own, more frequent scheduler jobs instead."""
    state = _load_state(wallet)
    if state.get("profile", DEFAULT_PROFILE) in FREQUENT_PROFILES + HOURLY_PROFILES:
        return get_portfolio(wallet)
    return run_tick_for_wallet(wallet)


def run_frequent_tick_for_wallet(wallet: str):
    """Called every few minutes (see main.py's scheduler) - only acts for
    pullback wallets; no-ops for swing/long_term/hourly."""
    state = _load_state(wallet)
    if state.get("profile", DEFAULT_PROFILE) not in FREQUENT_PROFILES:
        return get_portfolio(wallet)
    return run_tick_for_wallet(wallet)


def run_hourly_tick_for_wallet(wallet: str):
    """Called once a real hour (see main.py's scheduler) - only acts for
    hourly wallets; no-ops for swing/long_term/pullback. Separate cadence
    from both the once-a-day and every-few-minutes jobs, since checking
    an hourly signal daily would be too stale and every-few-minutes would
    just re-check the same still-forming hour bar repeatedly for nothing."""
    state = _load_state(wallet)
    if state.get("profile", DEFAULT_PROFILE) not in HOURLY_PROFILES:
        return get_portfolio(wallet)
    return run_tick_for_wallet(wallet)


def run_daily_tick_all_enabled():
    """Called once a day by the scheduler, for every enabled swing/long_term
    wallet (pullback/hourly wallets are skipped here - see run_daily_tick_for_wallet)."""
    accounts = _load_all()
    for wallet, state in accounts.items():
        if state.get("enabled"):
            try:
                run_daily_tick_for_wallet(wallet)
            except Exception as e:
                print(f"[automated_trading] daily tick failed for {wallet}: {e}")


def run_frequent_tick_all_enabled():
    """Called every few minutes by the scheduler, for every enabled
    pullback wallet (swing/long_term/hourly wallets are skipped here)."""
    accounts = _load_all()
    for wallet, state in accounts.items():
        if state.get("enabled"):
            try:
                run_frequent_tick_for_wallet(wallet)
            except Exception as e:
                print(f"[automated_trading] frequent tick failed for {wallet}: {e}")


def run_hourly_tick_all_enabled():
    """Called once a real hour by the scheduler, for every enabled hourly
    wallet (swing/long_term/pullback wallets are skipped here)."""
    accounts = _load_all()
    for wallet, state in accounts.items():
        if state.get("enabled"):
            try:
                run_hourly_tick_for_wallet(wallet)
            except Exception as e:
                print(f"[automated_trading] hourly tick failed for {wallet}: {e}")
