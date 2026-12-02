"""
Real test coverage for onchain_subscription.py's caching layer - this is
exactly where a real bug was found and fixed this session (a cached
pre-upgrade tier could be served for seconds after a genuine on-chain
payment, rejecting a user who had just paid for Premium). No network
calls are made here: _fetch_account_data's underlying `requests.post` is
monkeypatched to a fake, deterministic on-chain response.
"""
import base64
import struct
import time

import pytest

import onchain_subscription as sub


def _fake_account_response(tier_byte: int, expires_in_seconds: int):
    """Builds a minimal fake on-chain account payload matching the real
    layout: 8-byte discriminator + 32-byte pubkey + 1-byte tier + 8-byte
    little-endian expiry timestamp."""
    data = bytearray(49)
    data[40] = tier_byte
    expires_at = int(time.time()) + expires_in_seconds
    struct.pack_into("<q", data, 41, expires_at)
    encoded = base64.b64encode(bytes(data)).decode()

    class FakeResponse:
        def raise_for_status(self):
            pass

        def json(self):
            return {"result": {"value": {"data": [encoded, "base64"]}}}

    return FakeResponse()


@pytest.fixture(autouse=True)
def clear_cache():
    """Every test gets a clean cache - this module's cache is a plain
    module-level dict shared across the whole process."""
    sub._account_cache.clear()
    yield
    sub._account_cache.clear()


def test_premium_tier_decoded_correctly(monkeypatch):
    monkeypatch.setattr(sub.requests, "post", lambda *a, **k: _fake_account_response(3, 2_592_000))
    assert sub.get_tier("rWthPyD44gMhWwC2d5bk1qp29vW5MRC1BKb5mpRKLWD") == "PREMIUM"


def test_expired_subscription_reports_none(monkeypatch):
    monkeypatch.setattr(sub.requests, "post", lambda *a, **k: _fake_account_response(2, -10))  # already expired
    assert sub.get_tier("rWthPyD44gMhWwC2d5bk1qp29vW5MRC1BKb5mpRKLWD") == "NONE"


def test_cache_avoids_second_rpc_call(monkeypatch):
    call_count = {"n": 0}

    def fake_post(*a, **k):
        call_count["n"] += 1
        return _fake_account_response(1, 2_592_000)

    monkeypatch.setattr(sub.requests, "post", fake_post)
    sub.get_tier("rWthPyD44gMhWwC2d5bk1qp29vW5MRC1BKb5mpRKLWD")
    sub.get_tier("rWthPyD44gMhWwC2d5bk1qp29vW5MRC1BKb5mpRKLWD")
    assert call_count["n"] == 1, "second call within the cache window must not hit the RPC again"


def test_invalidate_forces_a_fresh_fetch(monkeypatch):
    """The exact bug this locks in: a wallet that just paid for an
    upgrade must never see its stale pre-upgrade tier because of the
    cache - invalidate() must force the very next read to be real."""
    tier_byte = {"n": 1}  # starts as BASIC

    def fake_post(*a, **k):
        return _fake_account_response(tier_byte["n"], 2_592_000)

    monkeypatch.setattr(sub.requests, "post", fake_post)
    assert sub.get_tier("rWthPyD44gMhWwC2d5bk1qp29vW5MRC1BKb5mpRKLWD") == "BASIC"

    tier_byte["n"] = 3  # the wallet "pays" for Premium on-chain
    assert sub.get_tier("rWthPyD44gMhWwC2d5bk1qp29vW5MRC1BKb5mpRKLWD") == "BASIC", "still cached - proves the cache was actually in effect"

    sub.invalidate("rWthPyD44gMhWwC2d5bk1qp29vW5MRC1BKb5mpRKLWD")
    assert sub.get_tier("rWthPyD44gMhWwC2d5bk1qp29vW5MRC1BKb5mpRKLWD") == "PREMIUM", "must reflect the real new tier immediately after invalidate()"
