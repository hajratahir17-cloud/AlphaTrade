"""
Custom signal alerts - Pro-tier feature, same shape as TradingView's own
core paid differentiator (their #1 most-gated feature across every tier
is alert quantity/conditions, not charting). The user sets a condition
once; when it's met, a notification fires and the alert deactivates
(one-shot, same as TradingView's default non-repeating alert) - they can
create a new one any time.

Checked on a short interval (see main.py's scheduler), not once daily
like the automated trading tick, since alerts are meant to catch a
fast-moving signal the user isn't actively watching.
"""
import os
import json
import uuid
from datetime import datetime, timezone

import notifications

DATA_DIR = os.environ.get("DATA_DIR", os.path.dirname(os.path.abspath(__file__)))
STATE_PATH = os.path.join(DATA_DIR, "alerts.json")
MAX_ACTIVE_PER_WALLET = 20

METRIC_LABELS = {
    "buy_confidence": "BUY confidence",
    "sell_confidence": "SELL confidence",
    "price_above": "gold price above",
    "price_below": "gold price below",
}


def _load_all():
    if os.path.exists(STATE_PATH):
        with open(STATE_PATH, "r") as f:
            return json.load(f)
    return {}


def _save_all(data):
    with open(STATE_PATH, "w") as f:
        json.dump(data, f, indent=2, default=str)


def list_alerts(wallet: str):
    data = _load_all()
    return data.get(wallet, [])


def create_alert(wallet: str, metric: str, threshold: float):
    if metric not in METRIC_LABELS:
        raise ValueError(f"Unknown alert metric: {metric}")
    data = _load_all()
    entries = [a for a in data.get(wallet, []) if a["active"]]
    if len(entries) >= MAX_ACTIVE_PER_WALLET:
        raise ValueError(f"Maximum {MAX_ACTIVE_PER_WALLET} active alerts reached - delete one first")

    alert = {
        "id": str(uuid.uuid4()),
        "metric": metric,
        "threshold": threshold,
        "active": True,
        "created_at": datetime.now(timezone.utc).isoformat(),
        "triggered_at": None,
    }
    entries_all = data.get(wallet, [])
    entries_all.append(alert)
    data[wallet] = entries_all
    _save_all(data)
    return alert


def delete_alert(wallet: str, alert_id: str):
    data = _load_all()
    entries = data.get(wallet, [])
    data[wallet] = [a for a in entries if a["id"] != alert_id]
    _save_all(data)
    return data[wallet]


def _condition_met(metric: str, threshold: float, price: float, buy_confidence: float, sell_confidence: float) -> bool:
    if metric == "buy_confidence":
        return buy_confidence >= threshold
    if metric == "sell_confidence":
        return sell_confidence >= threshold
    if metric == "price_above":
        return price >= threshold
    if metric == "price_below":
        return price <= threshold
    return False


def check_all_wallets(signal_report: dict):
    """
    Called on a short interval from main.py's scheduler with the already-
    computed live signal report (avoids re-running the model per wallet -
    every wallet's alerts are checked against the same snapshot). The
    real live gold price is fetched separately since build_report()'s
    "price" block is the next-day prediction, not today's live price.
    """
    from live_price_feed import get_current_gold_price

    price_block = signal_report.get("price", {})
    try:
        current_price = get_current_gold_price()
    except Exception:
        current_price = None
    direction = price_block.get("direction")
    confidence = price_block.get("confidence", 0.0)
    buy_confidence = confidence if direction == "UP" else 1 - confidence
    sell_confidence = confidence if direction == "DOWN" else 1 - confidence

    data = _load_all()
    changed = False
    for wallet, entries in data.items():
        for alert in entries:
            if not alert["active"]:
                continue
            if current_price is None:
                continue
            if _condition_met(alert["metric"], alert["threshold"], current_price, buy_confidence, sell_confidence):
                alert["active"] = False
                alert["triggered_at"] = datetime.now(timezone.utc).isoformat()
                changed = True
                label = METRIC_LABELS[alert["metric"]]
                notifications.add_notification(
                    wallet, "alert",
                    f"Alert triggered: {label} reached your threshold of {alert['threshold']}."
                )
    if changed:
        _save_all(data)
