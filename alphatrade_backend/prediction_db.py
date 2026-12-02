"""
The one piece of logic that was genuinely byte-for-byte identical across
volatility_monitor.py, svr_monitor.py, and intraday_direction_monitor.py:
reading back the last N settled predictions' correctness from a table and
computing a rolling accuracy. Extracted here after an architecture review
found it copy-pasted three times with only the table name differing.

Deliberately NOT extended to cover settle_due_predictions() or
check_*_health(): those differ in real, non-boilerplate ways per model
(Garman-Klass realized-volatility comparison vs next-day-return direction
vs a Binance kline lookup; bespoke narrative health messages per model) -
forcing those into one shared function would trade one bad pattern
(copy-paste duplication) for another (an over-generalized function whose
behavior is only "shared" because a long chain of per-caller parameters
reconstructs what used to just be separate, readable functions).
"""
import sqlite3
import os

DB_PATH = os.path.join(os.path.dirname(__file__), "audit_log.db")


def get_rolling_accuracy(table: str, window: int, db_path: str = DB_PATH):
    """Returns (accuracy, n_scored) over the last `window` settled rows in
    `table` - None/0 if nothing has settled yet."""
    conn = sqlite3.connect(db_path)
    rows = conn.execute(
        f"SELECT was_correct FROM {table} WHERE was_correct IS NOT NULL "
        f"ORDER BY id DESC LIMIT ?", (window,)
    ).fetchall()
    conn.close()
    if not rows:
        return None, 0
    correct = sum(r[0] for r in rows)
    return correct / len(rows), len(rows)
