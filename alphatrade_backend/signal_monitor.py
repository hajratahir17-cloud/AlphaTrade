"""
Self-monitoring / self-recovering safety layer. Tracks the REAL outcome
of every BUY/SELL decision the system makes, computes a rolling live
accuracy, and automatically throttles risk (or pauses trading) if real
performance drifts meaningfully below what we validated - instead of
blindly trusting the sentiment signal forever.

This does NOT improve prediction accuracy. It protects the system from
acting on a signal that has quietly stopped working.
"""

import sqlite3
import os
from datetime import datetime, timezone

DB_PATH = os.path.join(os.path.dirname(__file__), "audit_log.db")

# Updated to match the RandomForest next-day model now driving live
# decisions (math_engine.predict_gold_multihorizon, t1) - walk-forward
# tested on real XAU/USD data, directional accuracy ranged 52-56%
# depending on time window (near-chance, confirmed honest via a
# dummy-data sanity check - see test_rf_dummy_sanity_check.py). Set
# conservatively at the lower end rather than the single best-case
# window's number, since that result did not replicate consistently
# across every window tested.
VALIDATED_BASELINE_ACCURACY = 0.53
ROLLING_WINDOW = 20          # how many recent real trades to evaluate

# Both thresholds are defined RELATIVE to the baseline above, not as
# disconnected fixed numbers - a fixed 0.40 floor let a real 41.2%
# losing streak (meaningfully below the 53% baseline) get reported as
# "HEALTHY... consistent with the validated baseline", which was false.
# Margins below chosen so the old CRITICAL_THRESHOLD (0.25) still lands
# in roughly the same place, while DEGRADED now actually triggers before
# a baseline-sized miss, not after.
DEGRADED_MARGIN = 0.05       # more than 5pp below baseline -> shrink risk significantly
CRITICAL_MARGIN = 0.28       # more than 28pp below baseline -> pause automated trading
DEGRADED_THRESHOLD = VALIDATED_BASELINE_ACCURACY - DEGRADED_MARGIN
CRITICAL_THRESHOLD = VALIDATED_BASELINE_ACCURACY - CRITICAL_MARGIN


def _init_outcomes_table():
    conn = sqlite3.connect(DB_PATH)
    conn.execute("""
        CREATE TABLE IF NOT EXISTS trade_outcomes (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            audit_log_id INTEGER NOT NULL,
            decision TEXT NOT NULL,
            was_correct INTEGER,
            actual_pct_change REAL,
            recorded_at TEXT NOT NULL,
            FOREIGN KEY (audit_log_id) REFERENCES audit_log(id)
        )
    """)
    conn.commit()
    conn.close()


_init_outcomes_table()


def record_outcome(audit_log_id: int, decision: str, actual_pct_change: float):
    """
    Call this once the real next-day outcome is known (e.g. from a daily
    scheduled job), to score whether a past BUY/SELL decision was correct.
    HOLD decisions are not scored - there's no direction to grade.
    """
    if decision not in ("BUY", "SELL"):
        return
    was_correct = (decision == "BUY" and actual_pct_change > 0) or \
                  (decision == "SELL" and actual_pct_change < 0)
    conn = sqlite3.connect(DB_PATH)
    conn.execute(
        "INSERT INTO trade_outcomes (audit_log_id, decision, was_correct, actual_pct_change, recorded_at) "
        "VALUES (?, ?, ?, ?, ?)",
        (audit_log_id, decision, int(was_correct), actual_pct_change, datetime.now(timezone.utc).isoformat())
    )
    conn.commit()
    conn.close()


def get_rolling_accuracy(window: int = ROLLING_WINDOW):
    """Returns (accuracy, n_scored_trades) over the most recent real outcomes."""
    conn = sqlite3.connect(DB_PATH)
    rows = conn.execute(
        "SELECT was_correct FROM trade_outcomes ORDER BY id DESC LIMIT ?", (window,)
    ).fetchall()
    conn.close()
    if not rows:
        return None, 0
    correct = sum(r[0] for r in rows)
    return correct / len(rows), len(rows)


def check_signal_health() -> dict:
    """
    The core self-recovery check. Returns a risk multiplier (1.0 = normal,
    down to 0.0 = pause trading entirely) based on how the REAL, recent
    track record compares to our validated baseline.
    """
    accuracy, n = get_rolling_accuracy()

    if accuracy is None or n < 5:
        # Not enough real trade history yet to judge - operate normally
        # but flag that this is still "unproven" in live conditions.
        return {
            "status": "INSUFFICIENT_DATA",
            "risk_multiplier": 1.0,
            "live_accuracy": None,
            "n_trades_scored": n,
            "message": f"Only {n} real trade outcomes recorded - need at least 5 before health can be judged. "
                       f"Operating at normal risk, but this hasn't been live-validated yet."
        }

    if accuracy < CRITICAL_THRESHOLD:
        return {
            "status": "CRITICAL",
            "risk_multiplier": 0.0,
            "live_accuracy": accuracy,
            "n_trades_scored": n,
            "message": f"Live accuracy ({accuracy:.0%} over last {n} trades) has dropped far below the "
                       f"validated baseline ({VALIDATED_BASELINE_ACCURACY:.0%}). Trading PAUSED - "
                       f"needs human review before resuming."
        }
    elif accuracy < DEGRADED_THRESHOLD:
        risk_multiplier = 0.3
        return {
            "status": "DEGRADED",
            "risk_multiplier": risk_multiplier,
            "live_accuracy": accuracy,
            "n_trades_scored": n,
            "message": f"Live accuracy ({accuracy:.0%} over last {n} trades) is meaningfully below the "
                       f"validated baseline ({VALIDATED_BASELINE_ACCURACY:.0%}). Position sizes cut to "
                       f"{risk_multiplier:.0%} of normal until performance recovers."
        }
    else:
        return {
            "status": "HEALTHY",
            "risk_multiplier": 1.0,
            "live_accuracy": accuracy,
            "n_trades_scored": n,
            "message": f"Live accuracy ({accuracy:.0%} over last {n} trades) is consistent with the "
                       f"validated baseline. Operating normally."
        }


if __name__ == "__main__":
    health = check_signal_health()
    print("Signal health check:")
    for k, v in health.items():
        print(f"  {k}: {v}")
