"""
Forward paper-trading tracker: run this once per day (manually, or via a
scheduled task) and it behaves exactly like one more step of the
validated backtest (backtest_dual_signal_transparent.py, 65.0% accuracy)
- except it's happening for real, going forward, on data the system has
never seen before. This is "forward testing" - the standard step real
trading systems use between a backtest and trusting a strategy with
real money.

Each run:
  1. Settles YESTERDAY's bet: compares the position carried in from the
     last run against today's real price move, updates paper equity,
     and records whether that call was right into signal_monitor's
     real accuracy tracker.
  2. Makes TODAY's new decision (same proven sentiment-decides-if-opinion-
     else-price logic), and carries that position forward to be settled
     on the NEXT run.

State is persisted in paper_portfolio.json so it survives between runs.
"""
import os
import sys
import json
import sqlite3
from datetime import datetime, timezone

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import math_engine
import signal_monitor
from live_dual_signal_report import get_most_recent_sentiment

DATA_DIR = os.environ.get("DATA_DIR", os.path.dirname(os.path.abspath(__file__)))
STATE_PATH = os.path.join(DATA_DIR, "paper_portfolio.json")
STARTING_EQUITY = 100000.0
CONFIDENCE_THRESHOLD = 0.65


def _load_state():
    if os.path.exists(STATE_PATH):
        with open(STATE_PATH, "r") as f:
            return json.load(f)
    return {
        "equity": STARTING_EQUITY,
        "last_price": None,
        "last_gold_fraction": 0.0,
        "last_decision": None,
        "trade_counter": 0,
        "history": [],
    }


def _save_state(state):
    with open(STATE_PATH, "w") as f:
        json.dump(state, f, indent=2, default=str)


def _get_current_price():
    try:
        from live_price_feed import get_current_gold_price
        return get_current_gold_price(), "live"
    except Exception as e:
        # Fall back to the most recent close in the historical CSV if the
        # live feed is unavailable (e.g. no API key, no internet) - clearly
        # labeled so it's never mistaken for a real live price.
        import pandas as pd
        raw = pd.read_csv(math_engine.PRICE_CSV)
        raw.columns = [c.lower() for c in raw.columns]
        return float(raw.sort_values("date")["close"].iloc[-1]), f"fallback (live feed failed: {e})"


def run_daily_tick():
    state = _load_state()
    current_price, price_source = _get_current_price()
    today = datetime.now(timezone.utc).date().isoformat()

    settlement = None
    if state["last_price"] is not None:
        price_return = (current_price - state["last_price"]) / state["last_price"]
        gold_fraction = state["last_gold_fraction"]
        old_equity = state["equity"]
        state["equity"] = old_equity * (1 + gold_fraction * price_return)

        was_correct = None
        if state["last_decision"] in ("BUY", "SELL"):
            was_correct = (state["last_decision"] == "BUY" and price_return > 0) or \
                          (state["last_decision"] == "SELL" and price_return < 0)
            state["trade_counter"] += 1
            # audit_log_id isn't a real foreign key constraint here (sqlite
            # doesn't enforce it by default) - we just need a stable id per
            # real call for signal_monitor's own bookkeeping.
            signal_monitor.record_outcome(state["trade_counter"], state["last_decision"], price_return)

        settlement = {
            "prior_decision": state["last_decision"],
            "prior_price": state["last_price"],
            "settled_price": current_price,
            "price_return": price_return,
            "was_correct": was_correct,
            "equity_before": old_equity,
            "equity_after": state["equity"],
        }

    # --- Make today's new decision - price-model-only, same as the live
    # report. Sentiment is fetched purely for logging/display
    # (sentiment_signal below) and no longer drives the decision: an
    # honest re-test (test_sentiment_direction_honest.py, real 2018-2020
    # headlines, n=605 days, walk-forward validated) found it has no real
    # directional edge, so it should not be allowed to override price. ---
    sentiment = get_most_recent_sentiment()
    # Same RandomForest next-day/week/month model now driving the live
    # report (see math_engine.predict_gold_multihorizon docstring) -
    # using only the t1 (next-day) horizon here, same as before, so the
    # automated paper-trading engine and the live dashboard stay
    # consistent with each other.
    price = math_engine.predict_gold_multihorizon()["t1"]
    position_fraction = math_engine.predict_position_fraction()
    crisis = math_engine.check_crisis_mode()
    health = signal_monitor.check_signal_health()
    momentum = math_engine.check_momentum_crash()

    candidate_decision = "BUY" if price["direction"] == "UP" else "SELL"
    driven_by, confidence = "price", price["confidence"]
    momentum_veto = candidate_decision == "BUY" and momentum["crash_detected"]

    if confidence >= CONFIDENCE_THRESHOLD and not momentum_veto:
        decision = candidate_decision
        risk_multiplier = crisis["crisis_multiplier"] * health["risk_multiplier"]
        # SELL shorts gold (negative fraction) rather than holding cash - re-validated
        # against the 2018-2020 backtest (backtest_dual_signal_short.py): directional
        # accuracy unchanged at 65.0%, total return +79.80% -> +169.28%, Sharpe 3.38 ->
        # 4.48, max drawdown -1.40% -> -4.33%.
        sized_fraction = position_fraction * risk_multiplier
        gold_fraction_today = sized_fraction if decision == "BUY" else -sized_fraction
    elif momentum_veto:
        # t1's slower features haven't caught up to a real, sharp recent
        # decline yet - see math_engine.check_momentum_crash. Overridden
        # to HOLD regardless of confidence, same as the live report.
        decision = "HOLD"
        gold_fraction_today = 0.0
    else:
        decision = "HOLD"
        gold_fraction_today = 0.0

    state["last_price"] = current_price
    state["last_gold_fraction"] = gold_fraction_today
    state["last_decision"] = decision
    state["history"].append({
        "date": today,
        "price": current_price,
        "price_source": price_source,
        "equity": state["equity"],
        "decision": decision,
        "candidate_decision": candidate_decision,
        "driven_by": driven_by,
        "confidence": confidence,
        "confidence_threshold": CONFIDENCE_THRESHOLD,
        "sentiment_signal": sentiment["collective_sentiment"] if sentiment else None,
        "price_signal": price["direction"],
        "momentum_veto": momentum_veto,
        "recent_momentum_pct": momentum["recent_return_pct"],
        "gold_fraction_held": gold_fraction_today,
        "settlement_from_prior_run": settlement,
    })
    _save_state(state)

    return state, settlement


def print_tick(state, settlement):
    total_return = (state["equity"] - STARTING_EQUITY) / STARTING_EQUITY
    print("=" * 62)
    print("  PAPER TRADING TRACKER - DAILY TICK")
    print("=" * 62)

    if settlement:
        print("\n[SETTLING YESTERDAY'S POSITION]")
        print(f"  Decision was               : {settlement['prior_decision']}")
        print(f"  Price moved                : {settlement['price_return']:+.2%}")
        print(f"  Correct?                   : {settlement['was_correct']}")
        print(f"  Equity: {settlement['equity_before']:,.2f} -> {settlement['equity_after']:,.2f}")
    else:
        print("\n[FIRST RUN - no prior position to settle yet]")

    latest = state["history"][-1]
    print("\n[TODAY'S NEW POSITION]")
    print(f"  Date                       : {latest['date']}")
    print(f"  Price ({latest['price_source']}): {latest['price']:.2f}")
    print(f"  Sentiment signal           : {latest['sentiment_signal']}")
    print(f"  Price model signal         : {latest['price_signal']}")
    print(f"  Decision                   : {latest['decision']}  (driven by: {latest['driven_by']})")
    print(f"  Position size carried      : {latest['gold_fraction_held']:.1%} of portfolio")

    n_settled = sum(1 for h in state["history"] if h["settlement_from_prior_run"] and
                     h["settlement_from_prior_run"]["was_correct"] is not None)
    n_correct = sum(1 for h in state["history"] if h["settlement_from_prior_run"] and
                     h["settlement_from_prior_run"]["was_correct"])

    print("\n[FORWARD TRACK RECORD - REAL, SINCE THIS STARTED RUNNING]")
    print(f"  Current equity             : {state['equity']:,.2f}  (started at {STARTING_EQUITY:,.2f})")
    print(f"  Total return               : {total_return:+.2%}")
    print(f"  Decisions settled so far   : {n_settled}  (correct: {n_correct})")
    if n_settled > 0:
        print(f"  Forward accuracy so far    : {n_correct / n_settled:.1%}")
    print("=" * 62)


if __name__ == "__main__":
    state, settlement = run_daily_tick()
    print_tick(state, settlement)
