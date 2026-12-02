"""
Per-wallet notification inbox. Two sources feed into it:
  - automated_trading.py, whenever a real automated trade executes
    (purely informational - the trade already happened on its own,
    this just tells the user it did)
  - alerts.py, whenever a user-defined alert condition is met
    (actionable - the user set this up to prompt them to act manually)
"""
import os
import json
import uuid
from datetime import datetime, timezone

DATA_DIR = os.environ.get("DATA_DIR", os.path.dirname(os.path.abspath(__file__)))
STATE_PATH = os.path.join(DATA_DIR, "notifications.json")
MAX_PER_WALLET = 50


def _load_all():
    if os.path.exists(STATE_PATH):
        with open(STATE_PATH, "r") as f:
            return json.load(f)
    return {}


def _save_all(data):
    with open(STATE_PATH, "w") as f:
        json.dump(data, f, indent=2, default=str)


def add_notification(wallet: str, kind: str, message: str):
    """kind is 'automated_trade' or 'alert' - lets the frontend style them differently."""
    data = _load_all()
    entries = data.get(wallet, [])
    entries.append({
        "id": str(uuid.uuid4()),
        "kind": kind,
        "message": message,
        "created_at": datetime.now(timezone.utc).isoformat(),
        "read": False,
    })
    data[wallet] = entries[-MAX_PER_WALLET:]
    _save_all(data)


def list_notifications(wallet: str):
    data = _load_all()
    return list(reversed(data.get(wallet, [])))


def mark_read(wallet: str, notification_id: str):
    data = _load_all()
    entries = data.get(wallet, [])
    for entry in entries:
        if entry["id"] == notification_id:
            entry["read"] = True
    data[wallet] = entries
    _save_all(data)
    return list(reversed(entries))


def mark_all_read(wallet: str):
    data = _load_all()
    entries = data.get(wallet, [])
    for entry in entries:
        entry["read"] = True
    data[wallet] = entries
    _save_all(data)
    return list(reversed(entries))
