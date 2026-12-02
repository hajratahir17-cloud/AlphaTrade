"""
Every paper trade (manual or automated) cuts two separate fees out of the
trade amount, same two-line-item split a real brokerage/DEX shows:

  - network_fee: a small flat amount standing in for the real cost Solana
    itself charges per transaction (currently 0.000005 SOL, ~$0.00025 -
    see onchain_subscription.py's constants for the real on-chain prices
    this project already charges in lamports). This piece is never
    platform profit - it is what the real manual-trade swap underneath
    (see alphatrade-program.ts's buildSwapTransaction, fired from the
    "New Trade" button) actually pays the network, whether or not this
    backend charges it again on the paper side.
  - business_fee: the actual revenue cut, a percentage of the trade's
    USD size, same mechanism every DEX/broker/robo-advisor uses to make
    money off volume rather than (or on top of) the subscription itself.
    Automated trading charges a higher rate than manual - it's the
    premium, hands-off feature, and (unlike manual trades) never also
    pays a real on-chain swap fee, so there's no separate network-level
    revenue being collected on its behalf elsewhere.

Manual trading's real on-chain swap (solana/alphatrade_onchain/.../swap.rs)
separately carves its own protocol-fee slice to the treasury PDA on every
swap - that is real devnet SOL revenue, tracked on-chain, not duplicated
here. This module only accounts for the paper-trading dollar figures.
"""
import os
import json
from datetime import datetime, timezone

DATA_DIR = os.environ.get("DATA_DIR", os.path.dirname(os.path.abspath(__file__)))
STATE_PATH = os.path.join(DATA_DIR, "platform_revenue.json")

NETWORK_FEE_USD = 0.0005  # symbolic stand-in for Solana's real ~$0.00025 base fee
MANUAL_BUSINESS_FEE_RATE = 0.001    # 0.10% - manual trades also pay a real on-chain protocol fee separately
AUTOMATED_BUSINESS_FEE_RATE = 0.003  # 0.30% - higher than manual's 0.10%, but automated also pays the
# same real on-chain protocol fee manual does (see automated_trading.py's real swap execution), so its
# true total take is already well above manual's without needing a steeper paper-side rate on top.


def _load():
    if os.path.exists(STATE_PATH):
        with open(STATE_PATH, "r") as f:
            return json.load(f)
    return {"manual": {"trade_count": 0, "network_fees": 0.0, "business_fees": 0.0},
            "automated": {"trade_count": 0, "network_fees": 0.0, "business_fees": 0.0}}


def _save(data):
    with open(STATE_PATH, "w") as f:
        json.dump(data, f, indent=2, default=str)


def compute_fee(usd_amount: float, source: str) -> dict:
    """
    source is 'manual' or 'automated'. Returns the two fee pieces and the
    net amount actually left to trade with after both are taken out.
    """
    rate = MANUAL_BUSINESS_FEE_RATE if source == "manual" else AUTOMATED_BUSINESS_FEE_RATE
    business_fee = usd_amount * rate
    network_fee = NETWORK_FEE_USD
    total_fee = network_fee + business_fee
    if total_fee >= usd_amount:
        raise ValueError(f"Trade amount ${usd_amount:.4f} is too small to cover fees (${total_fee:.4f})")
    return {"network_fee": network_fee, "business_fee": business_fee, "net_amount": usd_amount - total_fee}


def record_fee(source: str, network_fee: float, business_fee: float):
    data = _load()
    bucket = data[source]
    bucket["trade_count"] += 1
    bucket["network_fees"] += network_fee
    bucket["business_fees"] += business_fee
    data["last_updated"] = datetime.now(timezone.utc).isoformat()
    _save(data)


def get_revenue_summary() -> dict:
    data = _load()
    manual = data.get("manual", {"trade_count": 0, "network_fees": 0.0, "business_fees": 0.0})
    automated = data.get("automated", {"trade_count": 0, "network_fees": 0.0, "business_fees": 0.0})
    return {
        "manual": manual,
        "automated": automated,
        "total_business_fees": manual["business_fees"] + automated["business_fees"],
        "total_network_fees": manual["network_fees"] + automated["network_fees"],
        "total_trades": manual["trade_count"] + automated["trade_count"],
        "last_updated": data.get("last_updated"),
    }
