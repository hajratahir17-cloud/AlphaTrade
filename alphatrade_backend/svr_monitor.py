"""
Self-monitoring for the SVR next-day-return model, same pattern as
volatility_monitor.py and signal_monitor.py: record every live
prediction, wait for the real next-day outcome to settle, and compute
a rolling LIVE directional accuracy - instead of trusting the
replication-test number forever.

This model has NO validated edge (see math_engine.predict_svr_next_return
and xauusd_svr_replication.py - it underperformed the naive baseline in
both tested windows: 45.76% vs 54.13% full-history, 56.31% vs 59.55%
post-COVID). The baseline used here for comparison is therefore 50%
(chance), not a backtest number worth defending.
"""
import sqlite3
import os
from datetime import datetime, timezone

import prediction_db

DB_PATH = os.path.join(os.path.dirname(__file__), "audit_log.db")
BASE_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))

VALIDATED_BASELINE_ACCURACY = 0.50  # no real edge was shown - chance is the honest reference point
ROLLING_WINDOW = 20
DEGRADED_THRESHOLD = 0.45
CRITICAL_THRESHOLD = 0.40


def _init_table():
    conn = sqlite3.connect(DB_PATH)
    conn.execute("""
        CREATE TABLE IF NOT EXISTS svr_predictions (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            predicted_date TEXT NOT NULL,
            predicted_direction TEXT NOT NULL,
            predicted_return_pct REAL NOT NULL,
            settle_date TEXT NOT NULL,
            actual_direction TEXT,
            actual_return_pct REAL,
            was_correct INTEGER,
            recorded_at TEXT NOT NULL,
            settled_at TEXT
        )
    """)
    conn.commit()
    conn.close()


_init_table()


def record_prediction(predicted_date: str, predicted_direction: str, predicted_return_pct: float, settle_date: str):
    """
    Call this once per day right after math_engine.predict_svr_next_return()
    runs, so there's a real record of what was predicted BEFORE the
    outcome is known.
    """
    conn = sqlite3.connect(DB_PATH)
    conn.execute(
        "INSERT INTO svr_predictions "
        "(predicted_date, predicted_direction, predicted_return_pct, settle_date, recorded_at) "
        "VALUES (?, ?, ?, ?, ?)",
        (predicted_date, predicted_direction, predicted_return_pct, settle_date, datetime.now(timezone.utc).isoformat())
    )
    conn.commit()
    conn.close()


def settle_due_predictions():
    """
    Finds every prediction whose settle_date has arrived, computes the
    REAL next-day return/direction from actual price data, and scores
    whether the prediction was directionally correct.
    """
    import pandas as pd

    conn = sqlite3.connect(DB_PATH)
    unsettled = conn.execute(
        "SELECT id, predicted_date, predicted_direction, settle_date FROM svr_predictions "
        "WHERE actual_direction IS NULL"
    ).fetchall()

    if not unsettled:
        conn.close()
        return 0

    price = pd.read_csv(os.path.join(BASE_DIR, "alpha_xauusd_daily.csv"))
    price.columns = [c.lower() for c in price.columns]
    price['date'] = pd.to_datetime(price['date'])
    price = price[price['date'].dt.dayofweek < 5].sort_values('date').reset_index(drop=True)
    for col in ['open', 'high', 'low', 'close']:
        price[col] = pd.to_numeric(price[col], errors='coerce').astype(float)
    price = price.dropna(subset=['open', 'high', 'low', 'close']).reset_index(drop=True)

    price['return_1d'] = price['close'].pct_change()
    price['next_return'] = price['return_1d'].shift(-1)

    settled_count = 0
    today = datetime.now(timezone.utc).date().isoformat()

    for row_id, predicted_date, predicted_direction, settle_date in unsettled:
        if settle_date > today:
            continue  # not due yet - the real future data doesn't exist

        match = price[price['date'] == pd.Timestamp(predicted_date)]
        if match.empty or pd.isna(match['next_return'].iloc[0]):
            continue  # not enough real data yet to compute the true outcome

        actual_return = float(match['next_return'].iloc[0])
        actual_direction = "UP" if actual_return > 0 else "DOWN"
        was_correct = int(actual_direction == predicted_direction)

        conn.execute(
            "UPDATE svr_predictions SET actual_direction = ?, actual_return_pct = ?, "
            "was_correct = ?, settled_at = ? WHERE id = ?",
            (actual_direction, actual_return * 100, was_correct, datetime.now(timezone.utc).isoformat(), row_id)
        )
        settled_count += 1

    conn.commit()
    conn.close()
    return settled_count


def get_rolling_accuracy(window: int = ROLLING_WINDOW):
    return prediction_db.get_rolling_accuracy("svr_predictions", window, DB_PATH)


def check_svr_health() -> dict:
    """
    Tracks real live directional accuracy against chance (50%), since
    this model has no validated backtest edge to defend - unlike
    volatility_monitor.py, there is no "degraded from X%" story here,
    only "does this ever clear chance in live conditions."
    """
    accuracy, n = get_rolling_accuracy()

    if accuracy is None or n < 5:
        return {
            "status": "INSUFFICIENT_DATA",
            "live_accuracy": None,
            "n_predictions_scored": n,
            "validated_baseline": VALIDATED_BASELINE_ACCURACY,
            "message": f"Only {n} real settled predictions so far - need at least 5 before live "
                       f"performance can be judged. This model has no backtest edge to confirm either way - "
                       f"it underperformed naive baselines in replication testing."
        }

    if accuracy < CRITICAL_THRESHOLD:
        status = "CRITICAL"
        message = (f"Live accuracy ({accuracy:.0%} over last {n} predictions) is well below chance. "
                    f"Consistent with the replication finding that this setup has no real edge.")
    elif accuracy < DEGRADED_THRESHOLD:
        status = "DEGRADED"
        message = (f"Live accuracy ({accuracy:.0%} over last {n} predictions) is below chance. "
                    f"Do not trust this signal.")
    else:
        status = "HEALTHY"
        message = (f"Live accuracy ({accuracy:.0%} over last {n} predictions) is near/at chance (50%), "
                    f"consistent with this model never having shown a real edge in testing.")

    return {
        "status": status,
        "live_accuracy": accuracy,
        "n_predictions_scored": n,
        "validated_baseline": VALIDATED_BASELINE_ACCURACY,
        "message": message,
    }


if __name__ == "__main__":
    n_settled = settle_due_predictions()
    print(f"Settled {n_settled} due predictions.")
    health = check_svr_health()
    print("SVR signal health check:")
    for k, v in health.items():
        print(f"  {k}: {v}")
