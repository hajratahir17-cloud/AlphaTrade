"""
Test for prediction_db.py - the one piece of logic extracted from three
separate monitor files after it was found to be copy-pasted identically
in each. A tiny, isolated sqlite file per test, not the real audit_log.db.
"""
import sqlite3

import prediction_db


def _make_table(db_path, name, correctness_values):
    conn = sqlite3.connect(db_path)
    conn.execute(f"CREATE TABLE {name} (id INTEGER PRIMARY KEY AUTOINCREMENT, was_correct INTEGER)")
    for v in correctness_values:
        conn.execute(f"INSERT INTO {name} (was_correct) VALUES (?)", (v,))
    conn.commit()
    conn.close()


def test_no_rows_returns_none(tmp_path):
    db_path = str(tmp_path / "t.db")
    _make_table(db_path, "preds", [])
    accuracy, n = prediction_db.get_rolling_accuracy("preds", window=20, db_path=db_path)
    assert accuracy is None
    assert n == 0


def test_accuracy_ratio_is_correct(tmp_path):
    db_path = str(tmp_path / "t.db")
    _make_table(db_path, "preds", [1, 1, 1, 0])  # 3/4 correct
    accuracy, n = prediction_db.get_rolling_accuracy("preds", window=20, db_path=db_path)
    assert n == 4
    assert accuracy == 0.75


def test_window_limits_to_most_recent_rows(tmp_path):
    db_path = str(tmp_path / "t.db")
    # oldest-first inserts: 10 wrong, then 2 correct - a window of 2 should
    # only see the 2 most recent (correct) rows, not the 10 old wrong ones
    _make_table(db_path, "preds", [0] * 10 + [1, 1])
    accuracy, n = prediction_db.get_rolling_accuracy("preds", window=2, db_path=db_path)
    assert n == 2
    assert accuracy == 1.0
