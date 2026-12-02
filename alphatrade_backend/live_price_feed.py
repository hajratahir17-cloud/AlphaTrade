"""
Real-time gold price feed via Binance's public PAXG/USDT ticker - no API
key, no account, no rate limit to manage (unlike the previous Twelve
Data feed, capped at 800 calls/day). PAXG (Paxos Gold) is a token
backed 1:1 by physical London Good Delivery gold bars and tracks spot
XAU/USD within a few cents; Binance's market-data REST endpoints are
fully public with no auth required - confirmed live (see
verify_binance_paxg.py).

NOTE: Pyth Network's Hermes API (the other free/no-key option
considered) turned out to require an API key for actual price reads as
of this check - its /v2/updates/price/latest endpoint returns 401
Unauthorized even with the correct feed ID, despite being commonly
described as fully public. Binance was verified working instead.

Refreshed by a background daemon thread every CACHE_SECONDS, instead of
inline in the request path. This used to hold a lock for the entire
duration of the synchronous Binance HTTP call, which meant any request
(including manual Buy/Sell) landing on a cache-miss window had to wait
on a live network round trip, serialized behind every other concurrent
caller via the same lock - the dominant cause of a ~5s action-to-
response delay on manual trades. Now get_current_gold_price() is always
a fast in-memory read; only the background thread ever makes the
network call.
"""
import time
import threading
import requests

CACHE_SECONDS = 5  # short, since Binance has no meaningful rate limit to protect

BINANCE_URL = "https://api.binance.com/api/v3/ticker/price"
BINANCE_SYMBOL = "PAXGUSDT"

_cache_lock = threading.Lock()
_cached_price = None
_cached_at = 0.0
_refresher_started = False


def _fetch_from_api():
    response = requests.get(
        BINANCE_URL,
        params={"symbol": BINANCE_SYMBOL},
        timeout=10,
    )
    response.raise_for_status()
    data = response.json()
    if "price" not in data:
        raise RuntimeError(f"Binance error response: {data}")
    return float(data["price"])


def _refresh_loop():
    global _cached_price, _cached_at
    while True:
        try:
            price = _fetch_from_api()
            with _cache_lock:
                _cached_price = price
                _cached_at = time.time()
        except Exception:
            pass  # keep serving the last good cached price if a refresh fails
        time.sleep(CACHE_SECONDS)


def _ensure_refresher_started():
    global _refresher_started
    with _cache_lock:
        if _refresher_started:
            return
        _refresher_started = True
    threading.Thread(target=_refresh_loop, daemon=True).start()


def get_current_gold_price():
    """
    Returns the current gold price (PAXG/USDT as a proxy for XAU/USD,
    tracks within a few cents). Always a fast in-memory read - the
    actual Binance network call happens only on a background thread,
    never inline in a request. The very first call (before the
    background thread has fetched once) does one synchronous fetch to
    bootstrap the cache, then the background thread takes over.
    """
    global _cached_price, _cached_at

    _ensure_refresher_started()

    with _cache_lock:
        if _cached_price is not None:
            return _cached_price

    # Bootstrap: nothing cached yet (first call since process start).
    # Fetch once synchronously so the caller isn't stuck without a price.
    price = _fetch_from_api()
    with _cache_lock:
        if _cached_price is None:
            _cached_price = price
            _cached_at = time.time()
        return _cached_price


def get_current_gold_price_detailed():
    price = get_current_gold_price()
    return {"price": price, "source": "binance_paxg"}


def get_historical_daily_closes(days: int = 90):
    """
    Real historical daily PAXG/USDT closes from Binance's public klines
    endpoint - no API key, confirmed working (see test call in this
    module's docstring history). Used to plot PAXG alongside the other
    two real gold sources (Twelve Data XAU/USD, Yahoo GC=F) on the
    Market page's multi-exchange chart - previously only a live tick
    was ever fetched from Binance, never a history, so this fills a
    real gap rather than duplicating existing data.
    """
    response = requests.get(
        "https://api.binance.com/api/v3/klines",
        params={"symbol": BINANCE_SYMBOL, "interval": "1d", "limit": days},
        timeout=15,
    )
    response.raise_for_status()
    klines = response.json()
    out = []
    for k in klines:
        open_time_ms, close_price = k[0], float(k[4])
        date = time.strftime("%Y-%m-%d", time.gmtime(open_time_ms / 1000))
        out.append({"date": date, "close": close_price})
    return out


def get_historical_klines(interval: str, limit: int = 200):
    """
    Real OHLC bars straight from Binance's public klines endpoint (same
    public, no-key API already used by get_historical_daily_closes) -
    lets predict_5min/15min/30min_direction() in math_engine.py read
    live-updating bars instead of the static alpha_gold_*min_history.csv
    snapshots, which stopped being refreshed months ago and pinned those
    predictions to a frozen date. Drops the final kline before returning,
    since it's Binance's still-forming (not yet closed) candle.
    """
    response = requests.get(
        "https://api.binance.com/api/v3/klines",
        params={"symbol": BINANCE_SYMBOL, "interval": interval, "limit": limit},
        timeout=15,
    )
    response.raise_for_status()
    klines = response.json()[:-1]
    out = []
    for k in klines:
        open_time_ms = k[0]
        out.append({
            "datetime": time.strftime("%Y-%m-%d %H:%M:%S", time.gmtime(open_time_ms / 1000)),
            "open": float(k[1]), "high": float(k[2]), "low": float(k[3]), "close": float(k[4]),
        })
    return out


if __name__ == "__main__":
    print("First call (bootstrap fetch if cache empty):")
    print(get_current_gold_price_detailed())
    print("\nSecond call immediately after (should be instant, from cache, no API hit):")
    print(get_current_gold_price_detailed())
