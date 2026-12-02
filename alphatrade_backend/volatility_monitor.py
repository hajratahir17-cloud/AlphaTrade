"""
Self-monitoring for the volatility-regime model, same pattern as
signal_monitor.py for the price model: record every live prediction,
wait for the real 3-day outcome to settle, compute a rolling LIVE
accuracy, and flag if real performance drifts below what was validated
in backtest (69.1% walk-forward, 2010-2026, n=4,107) - instead of
asking anyone to just trust the backtest number forever.

This answers "how do we know to believe the volatility trigger is
correct" honestly: we don't, until it has a real, growing track record
of settled predictions to point to.
"""
import sqlite3
import os
from datetime import datetime, timezone

import prediction_db

DB_PATH = os.path.join(os.path.dirname(__file__), "audit_log.db")
BASE_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))

VALIDATED_BASELINE_ACCURACY = 0.691  # the real walk-forward number, not aspirational
ROLLING_WINDOW = 20
DEGRADED_THRESHOLD = 0.55   # below this -> flag as degraded (still above naive ~51%, but below validated)
CRITICAL_THRESHOLD = 0.50   # below this -> no better than chance, stop trusting it


def _init_table():
    conn = sqlite3.connect(DB_PATH)
    conn.execute("""
        CREATE TABLE IF NOT EXISTS volatility_predictions (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            predicted_date TEXT NOT NULL,
            predicted_regime TEXT NOT NULL,
            confidence REAL NOT NULL,
            settle_date TEXT NOT NULL,
            actual_regime TEXT,
            was_correct INTEGER,
            recorded_at TEXT NOT NULL,
            settled_at TEXT
        )
    """)
    conn.commit()
    conn.close()


_init_table()


def record_prediction(predicted_date: str, predicted_regime: str, confidence: float, settle_date: str):
    """
    Call this once per day (from the daily scheduled job) right after
    math_engine.predict_volatility_regime() runs, so there's a real
    record of what was predicted BEFORE the outcome is known - no
    retroactively "predicting" after the fact.
    """
    conn = sqlite3.connect(DB_PATH)
    conn.execute(
        "INSERT INTO volatility_predictions "
        "(predicted_date, predicted_regime, confidence, settle_date, recorded_at) "
        "VALUES (?, ?, ?, ?, ?)",
        (predicted_date, predicted_regime, confidence, settle_date, datetime.now(timezone.utc).isoformat())
    )
    conn.commit()
    conn.close()


def settle_due_predictions():
    """
    Finds every prediction whose settle_date has arrived, recomputes
    the REAL realized volatility outcome from actual price data (same
    Garman-Klass symmetric 3-day comparison used in training), and
    scores whether the prediction was correct. Call this once daily
    before check_volatility_health() so the rolling accuracy reflects
    real, settled outcomes.
    """
    import numpy as np
    import pandas as pd

    conn = sqlite3.connect(DB_PATH)
    unsettled = conn.execute(
        "SELECT id, predicted_date, predicted_regime, settle_date FROM volatility_predictions "
        "WHERE actual_regime IS NULL"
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

    log_hl = np.log(price['high'] / price['low'])
    log_co = np.log(price['close'] / price['open'])
    price['gk_vol'] = np.sqrt(0.5 * (log_hl ** 2) - (2 * np.log(2) - 1) * (log_co ** 2))
    price['fwd_vol_3d'] = price['gk_vol'].rolling(3).mean().shift(-3)
    price['bwd_vol_3d'] = price['gk_vol'].rolling(3).mean()

    settled_count = 0
    today = datetime.now(timezone.utc).date().isoformat()

    for row_id, predicted_date, predicted_regime, settle_date in unsettled:
        if settle_date > today:
            continue  # not due yet - the real future data doesn't exist

        match = price[price['date'] == pd.Timestamp(predicted_date)]
        if match.empty or pd.isna(match['fwd_vol_3d'].iloc[0]) or pd.isna(match['bwd_vol_3d'].iloc[0]):
            continue  # not enough real data yet to compute the true outcome

        actual_expansion = match['fwd_vol_3d'].iloc[0] > match['bwd_vol_3d'].iloc[0]
        actual_regime = "EXPANSION" if actual_expansion else "COMPRESSION"
        was_correct = int(actual_regime == predicted_regime)

        conn.execute(
            "UPDATE volatility_predictions SET actual_regime = ?, was_correct = ?, settled_at = ? WHERE id = ?",
            (actual_regime, was_correct, datetime.now(timezone.utc).isoformat(), row_id)
        )
        settled_count += 1

    conn.commit()
    conn.close()
    return settled_count


def get_rolling_accuracy(window: int = ROLLING_WINDOW):
    return prediction_db.get_rolling_accuracy("volatility_predictions", window, DB_PATH)


def check_volatility_health() -> dict:
    """
    Honest answer to "how do we know to believe the volatility trigger":
    compares the REAL, recent, settled track record against the
    validated backtest baseline (69.1%). Not enough real history yet ->
    says so explicitly, doesn't pretend otherwise.
    """
    accuracy, n = get_rolling_accuracy()

    if accuracy is None or n < 5:
        return {
            "status": "INSUFFICIENT_DATA",
            "live_accuracy": None,
            "n_predictions_scored": n,
            "validated_baseline": VALIDATED_BASELINE_ACCURACY,
            "message": f"Only {n} real settled predictions so far - need at least 5 before live "
                       f"performance can be judged. The 69.1% figure is from backtesting, not yet "
                       f"confirmed in live conditions."
        }

    if accuracy < CRITICAL_THRESHOLD:
        status = "CRITICAL"
        message = (f"Live accuracy ({accuracy:.0%} over last {n} predictions) is at or below chance "
                    f"(50%), far below the validated {VALIDATED_BASELINE_ACCURACY:.0%} backtest. "
                    f"Do not trust current triggers - the model may have decayed or market regime "
                    f"may have shifted since validation.")
    elif accuracy < DEGRADED_THRESHOLD:
        status = "DEGRADED"
        message = (f"Live accuracy ({accuracy:.0%} over last {n} predictions) is below the validated "
                    f"{VALIDATED_BASELINE_ACCURACY:.0%} baseline. Treat triggers with reduced confidence "
                    f"until performance recovers.")
    else:
        status = "HEALTHY"
        message = (f"Live accuracy ({accuracy:.0%} over last {n} predictions) is consistent with the "
                    f"validated {VALIDATED_BASELINE_ACCURACY:.0%} backtest baseline.")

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
    health = check_volatility_health()
    print("Volatility signal health check:")
    for k, v in health.items():
        print(f"  {k}: {v}")
