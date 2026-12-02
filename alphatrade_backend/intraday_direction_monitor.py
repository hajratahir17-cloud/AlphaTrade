"""
Self-monitoring for the 5/15/30-min direction models: record every live
prediction with its own bar timestamp, wait for the real next bar to
close, check whether price actually moved the predicted direction, and
report a rolling LIVE accuracy - so a prediction is judged against what
actually happened, not just a backtest number nobody can verify live.

Originally three separate near-identical files (five_min_monitor.py +
this module's earlier 15/30-min-only version) that had copy-pasted the
same record/settle/rolling-accuracy/health-check logic by hand, differing
only in table name, settle offset, and Binance kline interval - unified
here into one module parameterized by `timeframe`, after an architecture
review flagged the duplication. All three share the same model shape
(DPO+PGO+SMI, XGBoost); 15-min/30-min additionally share the SAME known
DPO data leak (centered=True - see the "alphatrade-dpo-leak-deferred"
memory), which 5-min does not (it was fixed to centered=False and
re-validated - see math_engine.predict_5min_direction's own docstring).
Table names/schemas are unchanged from the original three files
specifically so existing recorded prediction history isn't lost.
"""
import sqlite3
import os
from datetime import datetime, timezone, timedelta

import live_price_feed
import prediction_db

DB_PATH = os.path.join(os.path.dirname(__file__), "audit_log.db")

TIMEFRAME_CONFIG = {
    "5min": {"table": "five_min_predictions", "minutes": 5, "klines_interval": "5m",
             "baseline_accuracy": 0.618},  # honest post-DPO-fix holdout number, see math_engine's docstring
    "15min": {"table": "fifteen_min_predictions", "minutes": 15, "klines_interval": "15m"},
    "30min": {"table": "thirty_min_predictions", "minutes": 30, "klines_interval": "30m"},
}

ROLLING_WINDOW = 20
DEGRADED_THRESHOLD = 0.45
CRITICAL_THRESHOLD = 0.35


def _init_table(timeframe: str):
    table = TIMEFRAME_CONFIG[timeframe]["table"]
    conn = sqlite3.connect(DB_PATH)
    conn.execute(f"""
        CREATE TABLE IF NOT EXISTS {table} (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            predicted_at TEXT NOT NULL UNIQUE,
            predicted_direction TEXT NOT NULL,
            confidence REAL NOT NULL,
            price_at_prediction REAL NOT NULL,
            settle_at TEXT NOT NULL,
            actual_direction TEXT,
            was_correct INTEGER,
            recorded_at TEXT NOT NULL,
            settled_at TEXT
        )
    """)
    conn.commit()
    conn.close()


for _tf in TIMEFRAME_CONFIG:
    _init_table(_tf)


def record_prediction(timeframe: str, predicted_at: str, predicted_direction: str, confidence: float, price_at_prediction: float):
    """Call every time predict_15min_direction()/predict_30min_direction() runs - re-recording the same bar is a harmless no-op."""
    cfg = TIMEFRAME_CONFIG[timeframe]
    settle_at = (datetime.fromisoformat(predicted_at) + timedelta(minutes=cfg["minutes"])).isoformat()
    conn = sqlite3.connect(DB_PATH)
    try:
        conn.execute(
            f"INSERT OR IGNORE INTO {cfg['table']} "
            "(predicted_at, predicted_direction, confidence, price_at_prediction, settle_at, recorded_at) "
            "VALUES (?, ?, ?, ?, ?, ?)",
            (predicted_at, predicted_direction, confidence, price_at_prediction, settle_at,
             datetime.now(timezone.utc).isoformat())
        )
        conn.commit()
    finally:
        conn.close()


def settle_due_predictions(timeframe: str):
    """Scores every prediction whose real settle time has passed against the real price that actually happened."""
    cfg = TIMEFRAME_CONFIG[timeframe]
    conn = sqlite3.connect(DB_PATH)
    unsettled = conn.execute(
        f"SELECT id, predicted_at, predicted_direction, price_at_prediction, settle_at "
        f"FROM {cfg['table']} WHERE actual_direction IS NULL"
    ).fetchall()

    if not unsettled:
        conn.close()
        return 0

    now = datetime.now(timezone.utc)
    due = [row for row in unsettled if datetime.fromisoformat(row[4]).replace(tzinfo=timezone.utc) <= now]
    if not due:
        conn.close()
        return 0

    bars = live_price_feed.get_historical_klines(interval=cfg["klines_interval"], limit=200)
    bars_by_time = {b["datetime"]: b["close"] for b in bars}

    settled_count = 0
    for row_id, predicted_at, predicted_direction, price_at_prediction, settle_at in due:
        settle_key = datetime.fromisoformat(settle_at).strftime("%Y-%m-%d %H:%M:%S")
        if settle_key not in bars_by_time:
            continue  # that bar isn't in the live window yet/anymore - leave unsettled, try again later
        settle_price = bars_by_time[settle_key]
        actual_direction = "UP" if settle_price > price_at_prediction else "DOWN"
        was_correct = int(actual_direction == predicted_direction)
        conn.execute(
            f"UPDATE {cfg['table']} SET actual_direction = ?, was_correct = ?, settled_at = ? WHERE id = ?",
            (actual_direction, was_correct, datetime.now(timezone.utc).isoformat(), row_id)
        )
        settled_count += 1

    conn.commit()
    conn.close()
    return settled_count


def get_recent_predictions(timeframe: str, limit: int = 10):
    table = TIMEFRAME_CONFIG[timeframe]["table"]
    conn = sqlite3.connect(DB_PATH)
    rows = conn.execute(
        f"SELECT predicted_at, predicted_direction, confidence, actual_direction, was_correct "
        f"FROM {table} ORDER BY id DESC LIMIT ?", (limit,)
    ).fetchall()
    conn.close()
    return [
        {
            "predicted_at": r[0], "predicted_direction": r[1], "confidence": r[2],
            "actual_direction": r[3],
            "status": "pending" if r[4] is None else ("correct" if r[4] else "wrong"),
        }
        for r in rows
    ]


def get_rolling_accuracy(timeframe: str, window: int = ROLLING_WINDOW):
    table = TIMEFRAME_CONFIG[timeframe]["table"]
    return prediction_db.get_rolling_accuracy(table, window, DB_PATH)


def check_health(timeframe: str) -> dict:
    accuracy, n = get_rolling_accuracy(timeframe)
    baseline = TIMEFRAME_CONFIG[timeframe].get("baseline_accuracy")

    if accuracy is None or n < 5:
        result = {
            "status": "INSUFFICIENT_DATA",
            "live_accuracy": None,
            "n_predictions_scored": n,
            "message": f"Only {n} real settled {timeframe} predictions so far - need at least 5. This model has "
                       f"the same known DPO data leak as the 5-min model (see alphatrade-dpo-leak-deferred) - "
                       f"this live number, once there's enough of it, is the honest one to trust, not any "
                       f"backtest figure.",
        }
        if baseline is not None:
            result["backtest_baseline"] = baseline
        return result

    if accuracy < CRITICAL_THRESHOLD:
        status, message = "CRITICAL", f"Live accuracy ({accuracy:.0%} over last {n}) is near or below chance."
    elif accuracy < DEGRADED_THRESHOLD:
        status, message = "DEGRADED", f"Live accuracy ({accuracy:.0%} over last {n}) is weak - treat with caution."
    else:
        status, message = "HEALTHY", f"Live accuracy ({accuracy:.0%} over last {n}) is holding up so far."

    result = {
        "status": status,
        "live_accuracy": accuracy,
        "n_predictions_scored": n,
        "message": message,
    }
    if baseline is not None:
        result["backtest_baseline"] = baseline
    return result
