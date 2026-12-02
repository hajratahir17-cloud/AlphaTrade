"""
Fetches real macro/fundamental data that actually drives gold prices,
according to established market literature: US Dollar Index (DXY),
10-Year Treasury yield (real rates), and VIX (risk sentiment).
This is a genuinely different test from the earlier failed macro attempt -
that one used a low-quality rate proxy bolted onto 30 redundant price
indicators. This time the macro data is real and properly sourced.
"""
import datetime
import os
import yfinance as yf
import pandas as pd

START = "2000-01-01"
# Must be absolute, anchored to this file's own directory - a bare relative
# path resolves against whatever directory the CALLING process happens to
# be running from (main.py runs with cwd=alphatrade_backend/), which
# silently wrote a second, shadow copy there instead of here, while
# math_engine.py's MACRO_CSV kept reading this file's real location and
# never saw a single update for two weeks.
OUT_PATH = os.path.join(os.path.dirname(os.path.abspath(__file__)), "alpha_macro_data.csv")


def refresh_macro_data() -> int:
    """
    Refetches DXY/yield/VIX up through today and overwrites
    alpha_macro_data.csv. Returns the number of rows written. Callable
    from a scheduler (main.py) as well as standalone.
    """
    end = datetime.date.today().isoformat()

    print("Fetching DXY (ICE US Dollar Index)...")
    dxy = yf.download("DX-Y.NYB", start=START, end=end, auto_adjust=True)[['Close']].rename(columns={'Close': 'dxy'})
    if dxy.empty:
        print("DX-Y.NYB failed, trying DX=F (Dollar Index futures)...")
        dxy = yf.download("DX=F", start=START, end=end, auto_adjust=True)[['Close']].rename(columns={'Close': 'dxy'})
    if dxy.empty:
        print("DX=F failed too, trying UUP (Dollar Index ETF proxy - NOT the same scale, flag if used)...")
        dxy = yf.download("UUP", start=START, end=end, auto_adjust=True)[['Close']].rename(columns={'Close': 'dxy'})

    print("Fetching 10-Year Treasury Yield...")
    tnx = yf.download("^TNX", start=START, end=end, auto_adjust=True)[['Close']].rename(columns={'Close': 'yield_10y'})

    print("Fetching VIX (risk sentiment)...")
    vix = yf.download("^VIX", start=START, end=end, auto_adjust=True)[['Close']].rename(columns={'Close': 'vix'})

    print("Fetching CPI (inflation, FRED - real, free, no API key needed)...")
    cpi = pd.read_csv(
        "https://fred.stlouisfed.org/graph/fredgraph.csv?id=CPIAUCSL",
        parse_dates=["observation_date"],
    ).rename(columns={"observation_date": "date", "CPIAUCSL": "cpi"}).set_index("date")
    cpi["cpi_yoy"] = cpi["cpi"].pct_change(12) * 100
    # CPI for month M isn't actually published until well into month M+1 (BLS
    # releases ~2-3 weeks after month-end) - using the raw observation date
    # as if the market knew it that day would be lookahead bias. Shifting the
    # whole series forward by 45 days is a deliberately conservative
    # approximation of "when this was actually knowable", not an exact BLS
    # release-calendar model.
    cpi.index = cpi.index + pd.Timedelta(days=45)

    # yfinance returns multi-level columns even for a single ticker/field -
    # flatten dxy/tnx/vix to flat column names before joining with cpi
    # (already flat), or pandas refuses to merge mismatched index levels.
    dxy.columns = [c if isinstance(c, str) else c[0] for c in dxy.columns]
    tnx.columns = [c if isinstance(c, str) else c[0] for c in tnx.columns]
    vix.columns = [c if isinstance(c, str) else c[0] for c in vix.columns]

    macro = dxy.join(tnx, how='outer').join(vix, how='outer').join(cpi[['cpi_yoy']], how='outer')
    macro.index.name = 'date'
    macro = macro.ffill().dropna()  # weekends/holidays/monthly-CPI gaps: carry forward last known value
    macro.to_csv(OUT_PATH)

    print(f"SUCCESS: saved {OUT_PATH}")
    print(f"{len(macro)} rows, {macro.index.min().date()} to {macro.index.max().date()}")
    return len(macro)


if __name__ == "__main__":
    n = refresh_macro_data()
    print(f"\n{n} total rows written.")
