"""
Manual trading: a separate $100,000 paper account PER WALLET that the
user controls directly - buy/sell gold themselves, on their own timing,
using the live signal as a reference rather than a forced decision.

Keyed by wallet address so every connected wallet gets its own isolated
account - the way every real trading app works. (Previously this was a
single shared account for all wallets, a leftover from before multi-
wallet auth existed - fixed to be per-wallet below.)

Kept completely separate from paper_trading_tracker.py's automatic,
once-daily forward test - that one validates the model's own decisions
against a fixed daily cadence (matching the backtest methodology) and
must never be touched by manual actions, or it stops being a clean
forward-test record.
"""
import os
import json
from datetime import datetime, timezone

import fees

DATA_DIR = os.environ.get("DATA_DIR", os.path.dirname(os.path.abspath(__file__)))
STATE_PATH = os.path.join(DATA_DIR, "manual_portfolios.json")
STARTING_EQUITY = 100000.0


def _default_account():
    return {"cash": STARTING_EQUITY, "gold_units": 0.0, "trades": []}


def _load_all():
    if os.path.exists(STATE_PATH):
        with open(STATE_PATH, "r") as f:
            return json.load(f)
    return {}


def _save_all(accounts):
    with open(STATE_PATH, "w") as f:
        json.dump(accounts, f, indent=2, default=str)


def _load_state(wallet: str):
    accounts = _load_all()
    return accounts.get(wallet, _default_account())


def _save_state(wallet: str, state):
    accounts = _load_all()
    accounts[wallet] = state
    _save_all(accounts)


def _get_current_price():
    from live_price_feed import get_current_gold_price
    return get_current_gold_price()


def get_portfolio(wallet: str):
    state = _load_state(wallet)
    price = _get_current_price()
    gold_value = state["gold_units"] * price
    equity = state["cash"] + gold_value
    return {
        "cash": state["cash"],
        "gold_units": state["gold_units"],
        "gold_value": gold_value,
        "equity": equity,
        "current_price": price,
        "total_return_pct": (equity - STARTING_EQUITY) / STARTING_EQUITY,
        "trades": state["trades"],
    }


def buy(wallet: str, usd_amount: float):
    """
    Spends usd_amount of this wallet's cash on gold at the current live
    price - minus a network fee and a business fee (see fees.py), the
    same way a real exchange nets fees out of the order size rather than
    charging them on top.
    """
    if usd_amount <= 0:
        raise ValueError("Buy amount must be positive")
    state = _load_state(wallet)
    if usd_amount > state["cash"]:
        raise ValueError(f"Insufficient cash: have {state['cash']:.2f}, tried to spend {usd_amount:.2f}")

    fee = fees.compute_fee(usd_amount, "manual")
    price = _get_current_price()
    units_bought = fee["net_amount"] / price
    state["cash"] -= usd_amount
    state["gold_units"] += units_bought
    trade_timestamp = datetime.now(timezone.utc).isoformat()
    state["trades"].append({
        "timestamp": trade_timestamp,
        "action": "BUY",
        "usd_amount": usd_amount,
        "price": price,
        "gold_units": units_bought,
        "network_fee": fee["network_fee"],
        "business_fee": fee["business_fee"],
        "tx_signature": None,
    })
    _save_state(wallet, state)
    fees.record_fee("manual", fee["network_fee"], fee["business_fee"])
    result = get_portfolio(wallet)
    result["new_trade_timestamp"] = trade_timestamp
    return result


def sell(wallet: str, usd_amount: float):
    """
    Sells usd_amount worth of this wallet's held gold back to cash at the
    current live price - the proceeds credited to cash are net of the
    same network + business fee buy() charges (see fees.py).
    """
    if usd_amount <= 0:
        raise ValueError("Sell amount must be positive")
    state = _load_state(wallet)
    price = _get_current_price()
    held_value = state["gold_units"] * price
    if usd_amount > held_value + 1e-6:
        raise ValueError(f"Insufficient gold position: holding {held_value:.2f}, tried to sell {usd_amount:.2f}")

    fee = fees.compute_fee(usd_amount, "manual")
    units_sold = usd_amount / price
    state["gold_units"] -= units_sold
    state["cash"] += fee["net_amount"]
    trade_timestamp = datetime.now(timezone.utc).isoformat()
    state["trades"].append({
        "timestamp": trade_timestamp,
        "action": "SELL",
        "usd_amount": usd_amount,
        "price": price,
        "gold_units": units_sold,
        "network_fee": fee["network_fee"],
        "business_fee": fee["business_fee"],
        "tx_signature": None,
    })
    _save_state(wallet, state)
    fees.record_fee("manual", fee["network_fee"], fee["business_fee"])
    result = get_portfolio(wallet)
    result["new_trade_timestamp"] = trade_timestamp
    return result


def attach_signature(wallet: str, timestamp: str, signature: str):
    """
    Attaches a confirmed on-chain tx signature to the trade it belongs to,
    so the Trade History page can always link back to a real, already-
    confirmed transaction - not just the one-time success popup shown at
    submit time, which disappears on refresh/navigation.
    """
    state = _load_state(wallet)
    for trade in state["trades"]:
        if trade["timestamp"] == timestamp:
            trade["tx_signature"] = signature
            break
    else:
        raise ValueError(f"No trade found with timestamp {timestamp}")
    _save_state(wallet, state)
    return get_portfolio(wallet)
