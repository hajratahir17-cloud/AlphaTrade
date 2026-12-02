"""
Reads a wallet's subscription tier directly from the real on-chain
Subscription account (written by the Anchor program's upgrade_subscription
instruction - see solana/alphatrade_onchain) - this is the genuine source
of truth now that upgrading is a real devnet SOL payment made straight from
the wallet, not something this backend can grant on its own.

There is no free plan. Three paid tiers, each a strict superset of the
one below it: BASIC (predictions only), PRO (+ sentiment analysis), and
PREMIUM (+ automated trading, everything). A wallet that has never paid,
or whose 30-day period has expired, is NONE - not a usable tier, just
"hasn't paid (anymore)". No action is ever needed to "cancel" a plan;
every gated endpoint re-checks this live on every call (see main.py's
_require_tier), so access stops automatically the moment expires_at
passes - there is no separate "turn off access" step to run.
"""
import base64
import struct
import time
from datetime import datetime, timezone

import requests
from solders.pubkey import Pubkey

PROGRAM_ID = Pubkey.from_string("FCDefxnmkGwTREg2FzRLHybDi5TavpLoh41otvoNx8HU")
DEVNET_RPC_URL = "https://api.devnet.solana.com"

# Byte values written by the Rust SubscriptionTier enum, in declared order.
TIER_BYTE_TO_NAME = {0: "NONE", 1: "BASIC", 2: "PRO", 3: "PREMIUM"}
SUBSCRIPTION_DURATION_SECONDS = 30 * 24 * 60 * 60  # must match constants.rs


def _subscription_pda(wallet: str) -> Pubkey:
    wallet_pubkey = Pubkey.from_string(wallet)
    pda, _bump = Pubkey.find_program_address([b"subscription", bytes(wallet_pubkey)], PROGRAM_ID)
    return pda


# Every manual trade, automated-portfolio toggle, kill-switch update, and
# page-load subscription check calls get_tier()/get_subscription_details(),
# and the public devnet RPC consistently takes ~3.5-4s per real round trip
# (measured directly, not assumed) - uncached, that was the single biggest
# source of lag in the entire app, on every gated action. A short per-wallet
# cache removes that lag for the overwhelming majority of calls while still
# catching a just-expired or just-upgraded subscription within a few
# seconds - not instant, but close enough that no real user would notice,
# and far better than paying the full RPC round trip on every single click.
_account_cache: dict = {}  # wallet -> (bytes | None, fetched_at)
ACCOUNT_CACHE_SECONDS = 8


def _fetch_account_data(wallet: str) -> bytes | None:
    """
    The public devnet RPC is shared and occasionally slow/flaky (seen
    repeatedly during development) - one retry with a longer timeout
    absorbs that instead of surfacing a transient hiccup as a hard error
    right after a payment has already genuinely succeeded on-chain.
    """
    cached = _account_cache.get(wallet)
    if cached is not None and time.time() - cached[1] < ACCOUNT_CACHE_SECONDS:
        return cached[0]

    pda = _subscription_pda(wallet)
    last_error = None
    for attempt in range(2):
        try:
            response = requests.post(
                DEVNET_RPC_URL,
                json={
                    "jsonrpc": "2.0",
                    "id": 1,
                    "method": "getAccountInfo",
                    "params": [str(pda), {"encoding": "base64"}],
                },
                timeout=25,
            )
            response.raise_for_status()
            break
        except requests.RequestException as e:
            last_error = e
            if attempt == 0:
                continue
            raise last_error

    value = response.json().get("result", {}).get("value")
    data = None if value is None else base64.b64decode(value["data"][0])
    _account_cache[wallet] = (data, time.time())
    return data


def get_subscription_details(wallet: str) -> dict:
    """
    Full picture for display: tier (NONE/BASIC/PRO/PREMIUM, already
    accounting for expiry), plus the real on-chain started_at/expires_at
    so the UI can show "active until X, renew after that" instead of just
    a bare tier name. started_at is derived (expires_at minus the fixed
    30-day duration) since the on-chain account only stores expires_at.
    """
    data = _fetch_account_data(wallet)
    if data is None:
        return {"tier": "NONE", "started_at": None, "expires_at": None}

    # Layout written by state.rs's Subscription struct, in declared order:
    # 8-byte Anchor discriminator, 32-byte wallet pubkey, 1-byte tier enum
    # (0 = Free, 1 = Basic, 2 = Pro, 3 = Premium), 8-byte little-endian i64
    # unix timestamp.
    tier_byte = data[40]
    (expires_at_unix,) = struct.unpack_from("<q", data, 41)
    started_at_unix = expires_at_unix - SUBSCRIPTION_DURATION_SECONDS

    expires_at_iso = datetime.fromtimestamp(expires_at_unix, tz=timezone.utc).isoformat()
    started_at_iso = datetime.fromtimestamp(started_at_unix, tz=timezone.utc).isoformat()

    if expires_at_unix <= time.time():
        return {"tier": "NONE", "started_at": started_at_iso, "expires_at": expires_at_iso}

    return {
        "tier": TIER_BYTE_TO_NAME.get(tier_byte, "NONE"),
        "started_at": started_at_iso,
        "expires_at": expires_at_iso,
    }


def get_tier(wallet: str) -> str:
    """Just the tier name - used by every _require_tier() gate check."""
    return get_subscription_details(wallet)["tier"]


def invalidate(wallet: str):
    """
    Drops this wallet's cached account data so the very next read is a
    real, fresh on-chain fetch - called right after the frontend confirms
    a real upgrade_subscription transaction landed (see
    POST /api/subscription/invalidate), so a user who just paid for
    Premium never sees their own stale pre-upgrade tier for up to
    ACCOUNT_CACHE_SECONDS just because they happened to check their
    subscription shortly before paying. Safe no-op if nothing was cached.
    """
    _account_cache.pop(wallet, None)
