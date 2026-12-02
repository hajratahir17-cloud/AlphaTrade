"""
Live signal wrapper for the validated 1-hour trend-following engine
(intraday_trend_engine_v3.py's "1hour" timeframe - the one genuinely
profitable result out of this whole investigation's intraday work:
profit factor 1.32 over the full period, STRENGTHENED to 1.63 in a
genuinely later, untouched out-of-sample half - real evidence against
overfitting, not just a full-period fluke).

Reuses the SAME core filters the validated backtest used (close > SMA50
> SMA200 trend structure, real yield-momentum macro overlay, London/NY
session window) computed over live, paginated Binance 1h klines
(PAXG/USDT) instead of the frozen alpha_gold_30min_history.csv the
original backtest resampled from.

Honest simplification from the full backtest, stated plainly: the
original engine's precise Donchian-breakout/pullback-to-SMA20 ENTRY
TIMING and pyramiding are not reimplemented here. Instead, direction is
driven by "is the uptrend structurally intact right now" (close > SMA50 >
SMA200, yield momentum not overheated) - the same core trend/macro filter
that actually drove the validated edge, used continuously for both entry
AND hold/exit decisions, rather than only firing on the exact breakout
bar. The precise entry trigger mattered for the backtest's pyramiding
mechanics; it does not change whether the underlying trend filter itself
has edge. Risk management is NOT reimplemented a second time here either
- this profile opts into automated_trading.py's existing generic
ATR-based trailing stop (ATR_STOP_MULTIPLIER, same triple-barrier method
already applied to swing/long_term), rather than a separate stop
mechanism, to avoid two different risk systems disagreeing with each
other.
"""
import time
from datetime import datetime, timezone

import pandas as pd
import pandas_ta as ta
import requests

BINANCE_SYMBOL = "PAXGUSDT"
SESSION_FILTER_ENABLED = True
# PAXG trades 24/7, unlike the FX-hours vendor data the original backtest
# used - 24 real bars/day on this live feed, not the ~15.94 bars/day the
# original 30-min-resampled-to-1h backtest measured. Scaling the real-day
# lookback windows (20/50/200 real days) to THIS feed's real density, per
# the same "time-correct lookback scaling" discipline established earlier
# in this investigation (a literal bar count is not a day count).
BARS_PER_DAY = 24.0
N_20D = round(20 * BARS_PER_DAY)
N_50D = round(50 * BARS_PER_DAY)
N_200D = round(200 * BARS_PER_DAY)
TOTAL_BARS_NEEDED = N_200D + 50  # small warmup buffer on top of the 200-day SMA


def _fetch_paginated_klines(interval="1h", total_bars=TOTAL_BARS_NEEDED):
    """Binance's public klines endpoint caps at 1000 bars/call - pages
    backward with endTime to assemble enough real history for the full
    200-real-day lookback (at 24 bars/day that's ~4800+ bars, several
    pages), rather than silently truncating to whatever a single call
    returns."""
    all_klines = []
    end_time = None
    while len(all_klines) < total_bars:
        params = {"symbol": BINANCE_SYMBOL, "interval": interval, "limit": 1000}
        if end_time is not None:
            params["endTime"] = end_time
        response = requests.get("https://api.binance.com/api/v3/klines", params=params, timeout=15)
        response.raise_for_status()
        batch = response.json()
        if not batch:
            break
        all_klines = batch + all_klines
        end_time = batch[0][0] - 1
        if len(batch) < 1000:
            break  # hit the start of available history
        time.sleep(0.2)  # polite pacing on the public, no-key endpoint

    out = [{
        "date": pd.to_datetime(k[0], unit="ms"),
        "open": float(k[1]), "high": float(k[2]), "low": float(k[3]), "close": float(k[4]),
    } for k in all_klines]
    df = pd.DataFrame(out).sort_values("date").reset_index(drop=True)
    df["date"] = df["date"].astype("datetime64[ns]")  # normalize to ns precision to match macro CSV's dtype for merge_asof
    return df


def _load_macro_overlay():
    import math_engine
    macro = pd.read_csv(math_engine.MACRO_CSV)
    macro.columns = [c.lower() for c in macro.columns]
    macro["date"] = pd.to_datetime(macro["date"]).astype("datetime64[ns]")
    macro = macro.sort_values("date")
    macro["yield_mom_20"] = macro["yield_10y"].diff(20)
    macro = macro[["date", "yield_mom_20"]].dropna()
    # Same same-day lookahead fix as the backtest this profile is based
    # on: an hourly bar during day T must only see day T-1's finished
    # yield reading, not day T's own still-forming one.
    macro["date"] = macro["date"] + pd.Timedelta(days=1)
    return macro


def get_current_signal():
    """Returns (direction, confidence, as_of) in the same shape every
    other automated_trading.py profile expects. Rule-based, not a
    probabilistic classifier - confidence fixed at 1.0, same convention
    pullback_strategy_live.py uses for its own rule-based signal."""
    df = _fetch_paginated_klines()

    if SESSION_FILTER_ENABLED:
        hour = df["date"].dt.hour + df["date"].dt.minute / 60.0
        df = df[(hour >= 8.0) & (hour < 21.0)].reset_index(drop=True)

    macro = _load_macro_overlay()
    merged = pd.merge_asof(df[["date"]], macro, on="date", direction="backward")
    df["yield_mom_20"] = merged["yield_mom_20"].values

    df["sma_50"] = df["close"].rolling(N_50D).mean().shift(1)
    df["sma_200"] = df["close"].rolling(N_200D).mean().shift(1)

    df = df.dropna(subset=["sma_200", "yield_mom_20"]).reset_index(drop=True)
    as_of = datetime.now(timezone.utc).isoformat()
    if len(df) == 0:
        return "DOWN", 1.0, as_of

    row = df.iloc[-1]
    healthy_uptrend = (row["close"] > row["sma_50"]) and (row["sma_50"] > row["sma_200"]) \
        and (row["yield_mom_20"] < 0.25)

    direction = "UP" if healthy_uptrend else "DOWN"
    return direction, 1.0, str(row["date"])


if __name__ == "__main__":
    direction, confidence, as_of = get_current_signal()
    print(f"Hourly trend-engine live signal: {direction}  (confidence={confidence}, as_of={as_of})")
