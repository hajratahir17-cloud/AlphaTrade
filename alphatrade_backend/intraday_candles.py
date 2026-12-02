"""
Real intraday OHLC candles for the chart's 5m/15m/30m/2h interval modes -
pulled straight from Binance's public klines endpoint for PAXG/USDT
(Paxos Gold, the same 1:1 gold-backed token live_price_feed.py already
uses for the live tick), no API key required. Binance's own interval
strings ("5m", "15m", "30m", "2h") happen to match exactly what the
frontend's interval selector offers, so no remapping is needed.

Kept entirely separate from the daily chart's data path
(main.py's _load_clean_ohlc, backed by the real XAU/USD daily CSV) -
daily candles stay on their existing, longer, true-XAU/USD history;
this module only serves the four new intraday zoom levels.
"""
import pandas as pd
import pandas_ta as ta
import requests

BINANCE_KLINES_URL = "https://api.binance.com/api/v3/klines"
SYMBOL = "PAXGUSDT"
SUPPORTED_INTERVALS = {"5m", "15m", "30m", "2h"}

# Same notable-pattern allowlist as main.py's daily endpoint, duplicated
# here (not imported from main.py) to avoid a circular import - main.py
# imports this module, not the other way around.
NOTABLE_COLUMNS = [
    "CDL_ENGULFING", "CDL_HAMMER", "CDL_HANGINGMAN", "CDL_INVERTEDHAMMER",
    "CDL_SHOOTINGSTAR", "CDL_MORNINGSTAR", "CDL_EVENINGSTAR",
    "CDL_MORNINGDOJISTAR", "CDL_EVENINGDOJISTAR", "CDL_3WHITESOLDIERS",
    "CDL_3BLACKCROWS", "CDL_DARKCLOUDCOVER", "CDL_PIERCING",
    "CDL_HARAMI", "CDL_HARAMICROSS", "CDL_MARUBOZU", "CDL_3OUTSIDE", "CDL_3INSIDE",
]


def fetch_intraday_candles(interval: str, limit: int = 300) -> dict:
    if interval not in SUPPORTED_INTERVALS:
        raise ValueError(f"Unsupported interval '{interval}' - must be one of {sorted(SUPPORTED_INTERVALS)}")
    limit = max(50, min(limit, 1000))  # Binance's own cap is 1000 per call

    response = requests.get(
        BINANCE_KLINES_URL,
        params={"symbol": SYMBOL, "interval": interval, "limit": limit},
        timeout=15,
    )
    response.raise_for_status()
    raw = response.json()

    # Each row: [openTime, open, high, low, close, volume, closeTime, ...]
    df = pd.DataFrame(raw, columns=[
        "open_time", "open", "high", "low", "close", "volume", "close_time",
        "quote_volume", "num_trades", "taker_buy_base", "taker_buy_quote", "ignore",
    ])
    for col in ["open", "high", "low", "close", "volume"]:
        df[col] = pd.to_numeric(df[col], errors="coerce")
    df["epoch_seconds"] = (df["open_time"].astype("int64") // 1000)
    df = df.dropna(subset=["open", "high", "low", "close"]).reset_index(drop=True)

    df["sma20"] = ta.sma(df["close"], length=20)
    df["ema50"] = ta.ema(df["close"], length=50)

    all_patterns_df = ta.cdl_pattern(df["open"], df["high"], df["low"], df["close"], name="all")
    matching_cols = [c for c in NOTABLE_COLUMNS if c in all_patterns_df.columns]
    patterns_df = all_patterns_df[matching_cols]
    df = pd.concat([df, patterns_df], axis=1)

    candles = []
    for _, row in df.iterrows():
        detected = []
        for col in matching_cols:
            val = row[col]
            if pd.notna(val) and val != 0:
                detected.append({
                    "name": col.replace("CDL_", "").replace("_", " ").title(),
                    "direction": "bullish" if val > 0 else "bearish",
                })
        candles.append({
            "date": int(row["epoch_seconds"]),  # unix seconds - the chart needs real sub-day precision here
            "open": float(row["open"]),
            "high": float(row["high"]),
            "low": float(row["low"]),
            "close": float(row["close"]),
            "volume": float(row["volume"]),
            "sma20": float(row["sma20"]) if pd.notna(row["sma20"]) else None,
            "ema50": float(row["ema50"]) if pd.notna(row["ema50"]) else None,
            "patterns": detected,
        })
    return {"has_volume": True, "candles": candles}
