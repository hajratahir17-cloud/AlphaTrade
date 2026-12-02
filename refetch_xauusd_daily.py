"""
Keeps alpha_xauusd_daily.csv current - this is the REAL file the live
XAU/USD price-direction model reads (see math_engine.py's _KNOWN_SYMBOLS
registry). Uses Twelve Data (the same real provider already used for the
live price ticker in live_price_feed.py), not Yahoo Finance/GC=F - that's
a different instrument's file (alpha_gold_prices_full.csv), kept separate
on purpose since each model was validated on its own specific data source.

Only fetches recent days and merges them in, rather than re-downloading
the full 18-year history every run - cheaper on the free API quota, and
the historical rows never change anyway.
"""
import os
import requests
import pandas as pd

BASE_DIR = os.path.dirname(os.path.abspath(__file__))
CSV_PATH = os.path.join(BASE_DIR, "alpha_xauusd_daily.csv")
SYMBOL = "XAU/USD"
URL = "https://api.twelvedata.com/time_series"


def _load_env(path):
    if os.path.exists(path):
        with open(path, "r", encoding="utf-8") as f:
            for line in f:
                line = line.strip()
                if not line or line.startswith("#") or "=" not in line:
                    continue
                key, _, value = line.partition("=")
                os.environ.setdefault(key.strip(), value.strip())


_load_env(os.path.join(BASE_DIR, ".env"))
API_KEY = os.environ.get("TWELVEDATA_API_KEY")


def refresh_xauusd_data(lookback_days: int = 60) -> int:
    """
    Fetches the last `lookback_days` of real daily XAU/USD OHLC bars from
    Twelve Data and merges them into the existing CSV (new rows win on
    any overlapping date, so a partial/rerun is always safe). Returns the
    total row count after the merge.
    """
    if not API_KEY:
        raise RuntimeError("TWELVEDATA_API_KEY not set - cannot refresh XAU/USD history.")

    response = requests.get(
        URL,
        params={"symbol": SYMBOL, "interval": "1day", "outputsize": lookback_days, "apikey": API_KEY},
        timeout=15,
    )
    response.raise_for_status()
    data = response.json()
    if data.get("status") != "ok" or "values" not in data:
        raise RuntimeError(f"Twelve Data error response: {data}")

    new_rows = pd.DataFrame(data["values"])
    new_rows = new_rows.rename(columns={"datetime": "date"})[["date", "open", "high", "low", "close"]]
    new_rows["date"] = pd.to_datetime(new_rows["date"])
    for col in ["open", "high", "low", "close"]:
        new_rows[col] = pd.to_numeric(new_rows[col])

    existing = pd.read_csv(CSV_PATH)
    existing["date"] = pd.to_datetime(existing["date"])

    combined = pd.concat([existing, new_rows], ignore_index=True)
    combined = combined.drop_duplicates(subset="date", keep="last")
    combined = combined.sort_values("date").reset_index(drop=True)
    combined["date"] = combined["date"].dt.strftime("%Y-%m-%d")
    combined.to_csv(CSV_PATH, index=False)
    return len(combined)


if __name__ == "__main__":
    total = refresh_xauusd_data()
    print(f"SUCCESS: {CSV_PATH} now has {total} rows.")
