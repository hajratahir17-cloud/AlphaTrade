import os
import yfinance as yf
import pandas as pd
from datetime import datetime

BASE_DIR = os.path.dirname(os.path.abspath(__file__))
CSV_PATH = os.path.join(BASE_DIR, "alpha_gold_prices_full.csv")

# GC=F is the primary COMEX Gold Futures ticker
TICKER = "GC=F"
START = "2017-01-01"


def refresh_price_data() -> int:
    """
    Pulls real daily OHLCV for gold from Yahoo Finance and overwrites
    alpha_gold_prices_full.csv - the same file math_engine.py reads its
    technical indicators (DPO, SMI, candlestick Z-score, ATR) from. Those
    indicators are recomputed fresh on every request, but only as current
    as this file is - this needs to run daily or they silently go stale.
    Returns the number of rows written.
    """
    end = datetime.now().strftime('%Y-%m-%d')  # avoid requesting 'future' data, which crashes the API
    df = yf.download(TICKER, start=START, end=end, interval="1d", auto_adjust=True)

    if df.empty:
        raise RuntimeError("Yahoo Finance returned no data - check internet connection or ticker validity.")

    if isinstance(df.columns, pd.MultiIndex):
        df.columns = df.columns.get_level_values(0)

    df = df.reset_index()
    df.to_csv(CSV_PATH, index=False)
    return len(df)


if __name__ == "__main__":
    print(f"AlphaTrade System: Initializing robust fetch for {TICKER} OHLCV...")
    rows = refresh_price_data()
    print(f"System: SUCCESS. {rows} rows of OHLCV data saved to '{CSV_PATH}'.")
