"""
Live bridge for the verified pullback-window XAUUSD strategy (see
real_dollar_backtest session notes: independently verified +44.75% /
Sharpe 0.89 / PF 1.64 over its own 5-year bundled data, run unmodified).

Does NOT reimplement the strategy's logic by hand - that would risk
silently changing the exact behavior we verified. Instead it imports the
real SunriseOgle class unchanged and re-runs the real backtrader engine
over [bundled 5-year history + every new live 5-min bar fetched since],
then reads off backtrader's own broker/position state to see what the
strategy actually decided on the most recent bar. Slower than a true
incremental live feed, but zero risk of behavioral drift from the
validated code.

Mirrors automated_trading.py's _get_candidate_signal() shape: returns
(direction, confidence, as_of) so it plugs into the exact same profile
dispatch with one more elif branch.
"""
import os
import sys
import shutil
from datetime import datetime, timezone

import pandas as pd

REPO_DIR = r"D:\Desktop\ALPHA_TRADE\repo_reference_pullback\backtrader-pullback-window-xauusd-main"
STRATEGY_DIR = os.path.join(REPO_DIR, "src", "strategy")
BUNDLED_CSV = os.path.join(REPO_DIR, "data", "XAUUSD_5m_5Yea.csv")
LIVE_CSV = os.path.join(os.path.dirname(os.path.abspath(__file__)), "data", "XAUUSD_5m_live.csv")

sys.path.insert(0, STRATEGY_DIR)


def _ensure_live_csv_seeded():
    """One-time: copy the repo's own verified 5-year history as the seed,
    exactly as published - we only ever APPEND real new bars after this,
    never alter the historical rows the strategy was validated on."""
    os.makedirs(os.path.dirname(LIVE_CSV), exist_ok=True)
    if not os.path.exists(LIVE_CSV):
        shutil.copy(BUNDLED_CSV, LIVE_CSV)


def _update_live_csv():
    """Appends any real Binance 5-min bars newer than what's already in
    LIVE_CSV, in the exact Date,Time,Open,High,Low,Close,Volume format
    the strategy expects (see data format check in session notes)."""
    from live_price_feed import get_historical_klines

    _ensure_live_csv_seeded()
    existing = pd.read_csv(LIVE_CSV)
    last_date = existing["Date"].iloc[-1]
    last_time = existing["Time"].iloc[-1]
    last_dt = pd.to_datetime(f"{last_date} {last_time}", format="%Y%m%d %H:%M:%S")

    bars = get_historical_klines("5m", limit=500)  # plenty to cover any gap since last update
    new_rows = []
    for b in bars:
        bar_dt = pd.to_datetime(b["datetime"])
        if bar_dt > last_dt:
            new_rows.append({
                "Date": bar_dt.strftime("%Y%m%d"),
                "Time": bar_dt.strftime("%H:%M:%S"),
                "Open": b["open"], "High": b["high"], "Low": b["low"], "Close": b["close"],
                "Volume": 0,
            })
    if new_rows:
        pd.DataFrame(new_rows).to_csv(LIVE_CSV, mode="a", header=False, index=False)
    return len(new_rows)


def get_current_signal():
    """Runs the REAL, unmodified SunriseOgle strategy over the full
    updated history and returns (direction, confidence, as_of) in the
    same shape automated_trading._get_candidate_signal() expects for
    every other profile.

    direction: "UP" if the strategy is holding/just opened a long
    position as of the most recent bar, else "DOWN" (flat/no position -
    this strategy is long-only, so "DOWN" here means "do nothing",
    mapped to automated_trading's SELL/liquidate path).
    confidence: fixed at 1.0 - this is a rule-based system with no
    probability output; the existing confidence-threshold gate in
    automated_trading.py is bypassed for this profile (see the
    _get_candidate_signal dispatch - rule-based signals are either
    "take the trade" or "don't", there's no partial-confidence case).
    """
    import backtrader as bt
    import importlib
    _update_live_csv()

    strategy_module = importlib.import_module("sunrise_ogle_xauusd")
    SunriseOgle = strategy_module.SunriseOgle

    feed_kwargs = dict(
        dataname=LIVE_CSV, dtformat="%Y%m%d", tmformat="%H:%M:%S",
        datetime=0, time=1, open=2, high=3, low=4, close=5, volume=6,
        timeframe=bt.TimeFrame.Minutes, compression=5,
    )
    data = bt.feeds.GenericCSVData(**feed_kwargs)

    cerebro = bt.Cerebro(stdstats=False)
    cerebro.adddata(data)
    cerebro.broker.setcash(100_000.0)
    cerebro.broker.setcommission(leverage=30.0)
    cerebro.addstrategy(
        SunriseOgle,
        plot_result=False,  # never open a GUI window in the live service
        use_forex_position_calc=True,
        forex_instrument="XAUUSD",
    )

    results = cerebro.run()
    strat = results[0]

    has_position = bool(strat.position)
    direction = "UP" if has_position else "DOWN"
    as_of = datetime.now(timezone.utc).isoformat()

    return direction, 1.0, as_of


if __name__ == "__main__":
    direction, confidence, as_of = get_current_signal()
    print(f"Pullback strategy live signal: {direction}  (confidence={confidence}, as_of={as_of})")
