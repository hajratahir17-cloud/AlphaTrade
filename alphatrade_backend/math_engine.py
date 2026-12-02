"""
Real Bi-LSTM inference - runs locally on CPU, no GPU needed.

Reproduces the exact same 30-indicator feature pipeline used during training
(build_ultra_tensor.py), takes the most recent real 60-day window, and
predicts the next-day closing price. Returns the predicted % change, which
feeds directly into fusion_engine.fuse_signals().
"""

import os
import numpy as np
import pandas as pd
import pandas_ta as ta
import joblib
import tensorflow as tf
import live_price_feed

BASE_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))  # ALPHA_TRADE folder
PRICE_CSV = os.path.join(BASE_DIR, "alpha_gold_prices_full.csv")
# The validated, final model: predicts next-day % RETURN directly (not a
# price level to inverse-transform). Backtested at 43.5-43.8% directional
# accuracy on real held-out 2019/2020 data - see project backtest results.
MODEL_PATH = os.path.join(BASE_DIR, "alphatrade_math_engine_returns.h5")
SCALER_PATH = os.path.join(BASE_DIR, "alphatrade_math_scaler_returns.gz")

FEATURE_COLS = [
    'close', 'sma_20', 'ema_50', 'wma_20', 'hma_20', 'trix', 'adx', 'dmp', 'dmn',
    'rsi', 'cci', 'stoch_k', 'stoch_d', 'willr', 'roc', 'ao', 'macd',
    'bb_u', 'bb_l', 'bb_m', 'atr', 'kc_u', 'kc_l',
    'obv', 'mfi', 'cmf', 'eom', 'pvt',
    'kurt', 'skew'
]

_model = None
_scaler = None


def _load_artifacts():
    global _model, _scaler
    if _model is None:
        # Rebuild the exact architecture and load_weights() instead of
        # load_model() - the saved .h5 trips a known Keras legacy-format
        # deserialization bug on the optimizer/loss config. Weights-only
        # loading sidesteps it cleanly (same approach as the validated
        # backtest script).
        from tensorflow.keras.models import Sequential
        from tensorflow.keras.layers import Input, Bidirectional, LSTM, Dropout, Dense
        _model = Sequential([
            Input(shape=(60, 30)),
            Bidirectional(LSTM(units=128, return_sequences=True)),
            Dropout(0.3),
            Bidirectional(LSTM(units=64)),
            Dense(units=32, activation='relu'),
            Dense(units=1)
        ])
        _model.load_weights(MODEL_PATH)
    if _scaler is None:
        _scaler = joblib.load(SCALER_PATH)


def _cached(name: str, loader):
    """
    Lazy-load-once helper: calls `loader()` only the first time this
    `name` is requested, then caches the result as a real module-level
    global of that exact name (via globals()) so it stays directly
    readable as math_engine._whatever by external code that already
    depends on that (see main.py's /api/model-info, which reads
    math_engine._five_min_model etc. directly).

    Replaces the same hand-written "global _x; if _x is None: _x =
    joblib.load(...)" block that was copy-pasted at roughly a dozen
    separate call sites across this file (one per model/feature-list
    pair) - an architecture review flagged this as real duplication, not
    just verbose code. Every call site below still pre-declares its own
    `_x = None` module global beforehand (unchanged) so the attribute
    exists even if read before the first prediction call.
    """
    value = globals().get(name)
    if value is None:
        value = loader()
        globals()[name] = value
    return value


def _build_features(df: pd.DataFrame) -> pd.DataFrame:
    df = df.copy()
    df.columns = [c.lower() for c in df.columns]
    df['date'] = pd.to_datetime(df['date'])
    df = df.sort_values('date')
    for col in ['open', 'high', 'low', 'close', 'volume']:
        df[col] = pd.to_numeric(df[col], errors='coerce').astype(float)
    df = df.dropna(subset=['close', 'high', 'low'])

    df['sma_20'] = ta.sma(df['close'], length=20)
    df['ema_50'] = ta.ema(df['close'], length=50)
    df['wma_20'] = ta.wma(df['close'], length=20)
    df['hma_20'] = ta.hma(df['close'], length=20)
    df['trix'] = ta.trix(df['close'], length=18).iloc[:, 0]
    adx_df = ta.adx(df['high'], df['low'], df['close'])
    df['adx'] = adx_df.iloc[:, 0]
    df['dmp'] = adx_df.iloc[:, 1]
    df['dmn'] = adx_df.iloc[:, 2]

    df['rsi'] = ta.rsi(df['close'], length=14)
    df['cci'] = ta.cci(df['high'], df['low'], df['close'], length=14)
    stoch_df = ta.stoch(df['high'], df['low'], df['close'])
    df['stoch_k'] = stoch_df.iloc[:, 0]
    df['stoch_d'] = stoch_df.iloc[:, 1]
    df['willr'] = ta.willr(df['high'], df['low'], df['close'])
    df['roc'] = ta.roc(df['close'], length=10)
    df['ao'] = ta.ao(df['high'], df['low'])
    macd_df = ta.macd(df['close'])
    df['macd'] = macd_df.iloc[:, 0]

    bbands_df = ta.bbands(df['close'], length=20, std=2)
    df['bb_u'] = bbands_df.iloc[:, 0]
    df['bb_l'] = bbands_df.iloc[:, 2]
    df['bb_m'] = bbands_df.iloc[:, 1]
    df['atr'] = ta.atr(df['high'], df['low'], df['close'], length=14)
    kc_df = ta.kc(df['high'], df['low'], df['close'])
    df['kc_u'] = kc_df.iloc[:, 0]
    df['kc_l'] = kc_df.iloc[:, 2]

    df['obv'] = ta.obv(df['close'], df['volume'])
    df['mfi'] = ta.mfi(df['high'], df['low'], df['close'], df['volume'])
    df['cmf'] = ta.cmf(df['high'], df['low'], df['close'], df['volume'])
    df['eom'] = ta.eom(df['high'], df['low'], df['close'], df['volume'])
    df['pvt'] = ta.pvt(df['close'], df['volume'])

    df['kurt'] = df['close'].rolling(window=20).kurt()
    df['skew'] = df['close'].rolling(window=20).skew()
    df['var'] = ta.variance(df['close'], length=20)

    df = df.dropna(subset=FEATURE_COLS).replace([np.inf, -np.inf], 0)
    return df


def _clip_to_training_range(window: np.ndarray) -> np.ndarray:
    """
    Defensive safety net: MinMaxScaler was fit on a specific historical range
    per feature. If a live value falls outside that range (e.g. gold hits a
    new all-time high beyond what the scaler ever saw), silently feeding it
    in produces a distorted, out-of-distribution scaled value the model was
    never trained to handle. This clips any such value to the boundary the
    scaler actually learned, and logs a warning so the drift is visible
    instead of silently corrupting the prediction.
    """
    clipped = window.copy()
    for col_idx, col_name in enumerate(FEATURE_COLS):
        col_min = _scaler.data_min_[col_idx]
        col_max = _scaler.data_max_[col_idx]
        col_values = clipped[:, col_idx]

        below = col_values < col_min
        above = col_values > col_max

        if below.any() or above.any():
            print(
                f"WARNING: '{col_name}' has live value(s) outside the scaler's "
                f"training range [{col_min:.4f}, {col_max:.4f}]. "
                f"Clipping {below.sum() + above.sum()} value(s) to the boundary. "
                f"This means market conditions have moved beyond what the model "
                f"was trained on - consider refitting the scaler on fresh data."
            )
            clipped[:, col_idx] = np.clip(col_values, col_min, col_max)

    return clipped


def predict_next_day_change() -> float:
    """Returns the predicted next-day % change in gold's closing price, using
    the real most recent 60-day window from alpha_gold_prices_full.csv."""
    _load_artifacts()

    raw = pd.read_csv(PRICE_CSV)
    df = _build_features(raw)

    if len(df) < 60:
        raise ValueError(f"Need at least 60 valid rows after indicator calculation, got {len(df)}")

    window = df[FEATURE_COLS].tail(60).values  # shape (60, 30)
    window = _clip_to_training_range(window)
    scaled_window = _scaler.transform(window)
    X = scaled_window.reshape(1, 60, 30)

    # Model outputs the predicted % return directly - no inverse-transform
    # needed (only the input features were scaled, not the target).
    predicted_return = _model.predict(X, verbose=0)[0][0]

    return float(predicted_return)


def _append_live_price(raw: pd.DataFrame, live_price: float) -> pd.DataFrame:
    """
    Takes the static historical price CSV and updates/appends "today's" bar
    using the live price from live_price_feed, so the rolling 60-day window
    reflects the current moment instead of stopping at yesterday's close.

    If today's date is already the last row (e.g. the CSV was refreshed
    today), we update that row's close/high/low in place. Otherwise we
    append a new row for today, using the live price as open/high/low/close
    (a simple approximation - true intraday OHLC would require tracking the
    running high/low since this function started polling).
    """
    raw = raw.copy()
    raw.columns = [c.lower() for c in raw.columns]
    raw['date'] = pd.to_datetime(raw['date'])
    raw = raw.sort_values('date').reset_index(drop=True)

    today = pd.Timestamp.now().normalize()
    last_date = raw['date'].iloc[-1]

    if last_date == today:
        idx = raw.index[-1]
        raw.loc[idx, 'close'] = live_price
        raw.loc[idx, 'high'] = max(raw.loc[idx, 'high'], live_price)
        raw.loc[idx, 'low'] = min(raw.loc[idx, 'low'], live_price)
    else:
        last_volume = raw['volume'].iloc[-1]
        new_row = {
            'date': today, 'open': live_price, 'high': live_price,
            'low': live_price, 'close': live_price, 'volume': last_volume,
        }
        raw = pd.concat([raw, pd.DataFrame([new_row])], ignore_index=True)

    return raw


def predict_live_change() -> float:
    """
    Same as predict_next_day_change(), but refreshes "today's" bar with the
    real current price (via live_price_feed) before predicting - so the
    prediction reflects the live moment, not just yesterday's close.
    """
    from live_price_feed import get_current_gold_price

    _load_artifacts()

    raw = pd.read_csv(PRICE_CSV)
    live_price = get_current_gold_price()
    raw = _append_live_price(raw, live_price)

    df = _build_features(raw)
    if len(df) < 60:
        raise ValueError(f"Need at least 60 valid rows after indicator calculation, got {len(df)}")

    window = df[FEATURE_COLS].tail(60).values
    window = _clip_to_training_range(window)
    scaled_window = _scaler.transform(window)
    X = scaled_window.reshape(1, 60, 30)

    predicted_return = _model.predict(X, verbose=0)[0][0]
    return float(predicted_return)


# Registry of known, validated instruments -> their dedicated model file,
# dedicated FEATURES file, and historical price CSV. Each was
# specifically trained and walk-forward validated on that instrument -
# NOT interchangeable by assumption. Previously both symbols wrote to
# the same shared features file, silently overwriting each other
# depending on which training script ran last - each now has its own.
# Add a new symbol here only after it has been validated the same way
# (see verify_xauusd_compatibility.py as the template).
_KNOWN_SYMBOLS = {
    "GC=F": {
        "model_path": os.path.join(BASE_DIR, "alphatrade_price_direction_xgboost.pkl"),
        "features_path": os.path.join(BASE_DIR, "alphatrade_price_direction_features_gcf.pkl"),
        "price_csv": PRICE_CSV,
    },
    "XAU/USD": {
        "model_path": os.path.join(BASE_DIR, "alphatrade_price_direction_xauusd.pkl"),
        "features_path": os.path.join(BASE_DIR, "alphatrade_price_direction_features_xauusd.pkl"),
        "price_csv": os.path.join(BASE_DIR, "alpha_xauusd_daily.csv"),
    },
}

_direction_models = {}
_direction_features = {}


class UnknownSymbolError(Exception):
    """Raised when asked to predict on an instrument we've never validated."""
    pass


def predict_price_direction(symbol: str = "XAU/USD") -> dict:
    """
    Price-direction predictor: XGBoost on 2 features (candlestick
    Z-score, SMI). DPO was REMOVED (not just fixed): its default
    centered=True leaks ~10-11 days of future data, which both inflated
    backtest accuracy (a real ~50-55% dressed up as a fake 61-67% -
    see compare_dpo_centered.py) and, worse, silently froze every live
    prediction on an ~11-day-old row (confirmed in production: the
    model predicted the same decision on 13/13 consecutive real days -
    see audit_log.db). Removing DPO tested almost identically to fixing
    it (54.8% vs 53.7% single-split, both near-naive baseline - see
    test_remove_dpo_fast.py), so this is not a meaningful accuracy
    change, just an honest one. Real accuracy on this target has never
    been shown to exceed ~50-55%, inconsistently, across every feature
    set and model type tried - see the project's investigation scripts
    for the full record. Do not trust this signal as a strong edge;
    it's shown as context, same as sentiment and volatility.

    symbol: which instrument's dedicated model to use - must be one of
    the keys in _KNOWN_SYMBOLS. For any symbol we haven't specifically
    validated, this refuses cleanly (raises UnknownSymbolError) rather
    than silently guessing with a possibly-wrong model - the caller
    (fusion_engine) should catch this and default to HOLD, not crash.
    """
    if symbol not in _KNOWN_SYMBOLS:
        raise UnknownSymbolError(
            f"'{symbol}' has not been validated (known symbols: {list(_KNOWN_SYMBOLS.keys())}). "
            f"Refusing to guess with a model trained on a different instrument - "
            f"validate it first (see verify_xauusd_compatibility.py) before trusting it live."
        )

    if symbol not in _direction_models:
        _direction_models[symbol] = joblib.load(_KNOWN_SYMBOLS[symbol]["model_path"])
    if symbol not in _direction_features:
        _direction_features[symbol] = joblib.load(_KNOWN_SYMBOLS[symbol]["features_path"])

    model = _direction_models[symbol]
    features = _direction_features[symbol]
    raw = pd.read_csv(_KNOWN_SYMBOLS[symbol]["price_csv"])
    raw.columns = [c.lower() for c in raw.columns]
    raw['date'] = pd.to_datetime(raw['date'])
    raw = raw[raw['date'].dt.dayofweek < 5].copy()  # match training: weekend rows excluded
    raw = raw.sort_values('date').reset_index(drop=True)
    for col in ['open', 'high', 'low', 'close']:
        raw[col] = pd.to_numeric(raw[col], errors='coerce').astype(float)
    raw = raw.dropna(subset=['close', 'high', 'low'])

    cdl_z = ta.cdl_z(raw['open'], raw['high'], raw['low'], raw['close'], full=False)
    raw['auto_cdl_z_high_Z_30_1'] = cdl_z['high_Z_30_1'] if 'high_Z_30_1' in cdl_z.columns else cdl_z.iloc[:, 1]
    smi = ta.smi(raw['close'])
    smi_o_col = [c for c in smi.columns if 'SMIo' in c][0]
    raw['auto_smi_SMIo_5_20_5_1.0'] = smi[smi_o_col]

    latest_row = raw.dropna(subset=features).iloc[[-1]]
    pred_class = model.predict(latest_row[features])[0]
    pred_proba = model.predict_proba(latest_row[features])[0]

    direction = "UP" if pred_class == 1 else "DOWN"
    confidence = float(pred_proba[pred_class])
    as_of_date = latest_row['date'].iloc[0]

    return {
        "direction": direction, "confidence": confidence, "symbol": symbol,
        "as_of": as_of_date.isoformat(),
    }


VOLATILITY_MODEL_PATH = os.path.join(BASE_DIR, "alphatrade_volatility_regime_xgboost.pkl")
VOLATILITY_FEATURES_PATH = os.path.join(BASE_DIR, "alphatrade_volatility_regime_features.pkl")
MACRO_CSV = os.path.join(BASE_DIR, "alpha_macro_data.csv")

_volatility_model = None
_volatility_features = None


def predict_volatility_regime() -> dict:
    """
    The REAL, validated volatility-regime predictor: XGBoost on
    Garman-Klass realized volatility + HAR-style lag/acceleration/
    z-score features + macro volatility (DXY/yield/VIX), confirmed via
    walk-forward testing across 16 years (2010-2026, n=4,107 out-of-
    sample days) to achieve 69.1% real accuracy predicting whether
    gold's realized volatility over the next 3 days will exceed the
    prior 3 days - see verify_enhanced_vol_walkforward.py for the
    validation. This predicts volatility, NOT price direction - a
    "1" means a bigger move is likely, in either direction.
    """
    _cached("_volatility_model", lambda: joblib.load(VOLATILITY_MODEL_PATH))
    _cached("_volatility_features", lambda: joblib.load(VOLATILITY_FEATURES_PATH))

    price = pd.read_csv(os.path.join(BASE_DIR, "alpha_xauusd_daily.csv"))
    price.columns = [c.lower() for c in price.columns]
    price['date'] = pd.to_datetime(price['date'])
    price = price[price['date'].dt.dayofweek < 5].copy()

    macro = pd.read_csv(MACRO_CSV)
    macro.columns = [c.lower() for c in macro.columns]
    macro['date'] = pd.to_datetime(macro['date'])

    df = pd.merge(price, macro, on='date', how='inner').sort_values('date').reset_index(drop=True)
    for col in ['open', 'high', 'low', 'close', 'dxy', 'yield_10y', 'vix']:
        df[col] = pd.to_numeric(df[col], errors='coerce').astype(float)
    df = df.dropna(subset=['open', 'high', 'low', 'close', 'dxy', 'yield_10y', 'vix']).reset_index(drop=True)

    log_hl = np.log(df['high'] / df['low'])
    log_co = np.log(df['close'] / df['open'])
    df['gk_vol'] = np.sqrt(0.5 * (log_hl ** 2) - (2 * np.log(2) - 1) * (log_co ** 2))
    df['log_vol'] = np.log(np.maximum(df['gk_vol'], 1e-8))
    df['bwd_vol_3d'] = df['gk_vol'].rolling(3).mean()
    df['log_bwd_vol_3d'] = np.log(np.maximum(df['bwd_vol_3d'], 1e-8))
    df['vol_acceleration'] = df['log_vol'] - df['log_bwd_vol_3d']
    mean_60 = df['log_bwd_vol_3d'].rolling(60).mean()
    std_60 = df['log_bwd_vol_3d'].rolling(60).std()
    df['vol_squeeze_z'] = (df['log_bwd_vol_3d'] - mean_60) / np.maximum(std_60, 1e-6)
    df['log_vol_w'] = df['log_vol'].rolling(5).mean()
    df['log_vol_m'] = df['log_vol'].rolling(22).mean()
    df['ratio_3d_to_monthly'] = df['log_bwd_vol_3d'] - df['log_vol_m']
    df['parkinson_vol'] = np.sqrt((1.0 / (4.0 * np.log(2.0))) * (log_hl ** 2))
    df['dxy_vol_5d'] = df['dxy'].pct_change().rolling(5).std()
    df['yield_vol_5d'] = df['yield_10y'].diff().rolling(5).std()
    df['vix_level'] = df['vix']
    df['vix_chg_5d'] = df['vix'].pct_change(5)
    df['vix_ratio'] = df['vix'] / df['vix'].rolling(20).mean()
    df['ret_3d'] = df['close'].pct_change(3)

    latest_row = df.dropna(subset=_volatility_features).iloc[[-1]]
    pred_class = _volatility_model.predict(latest_row[_volatility_features])[0]
    pred_proba = _volatility_model.predict_proba(latest_row[_volatility_features])[0]

    regime = "EXPANSION" if pred_class == 1 else "COMPRESSION"
    confidence = float(pred_proba[pred_class])
    as_of_date = latest_row['date'].iloc[0]
    recent_daily_move_pct = float(latest_row['bwd_vol_3d'].iloc[0]) * 100

    # Empirical expected magnitude range (NOT predicted by the classifier
    # itself - it only predicts the EXPANSION/COMPRESSION label). This is
    # the REAL historical distribution of what daily moves actually
    # looked like on days that later turned out to be each regime (see
    # compute_volatility_magnitude_ranges.py, 2008-2026, n=4,851) - gives
    # an honest approximate "how much" range to go with the label,
    # without pretending a precise future % forecast exists.
    EXPECTED_RANGE_PCT = {
        "COMPRESSION": {"median": 0.75, "p25": 0.60, "p75": 0.95},
        "EXPANSION": {"median": 0.94, "p25": 0.75, "p75": 1.21},
    }

    return {
        "regime": regime,
        "confidence": confidence,
        "as_of": as_of_date.isoformat(),
        "recent_daily_move_pct": recent_daily_move_pct,
        "expected_range_pct": EXPECTED_RANGE_PCT[regime],
        "note": "Predicts whether gold's daily price swings over the NEXT 3 days will "
                "be BIGGER (EXPANSION) or SMALLER (COMPRESSION) than the recent average "
                "shown in recent_daily_move_pct. expected_range_pct is NOT a model "
                "forecast - it's the real historical range of daily moves seen on past "
                "days of this regime (median/25th/75th percentile, n=4,851), given as an "
                "honest approximate guide, not a precise prediction. 69.1% walk-forward "
                "accuracy on the EXPANSION/COMPRESSION call itself, validated 2010-2026 "
                "(n=4,107).",
    }


LONDON_BREAKOUT_MODEL_PATH = os.path.join(BASE_DIR, "alphatrade_london_breakout_xgboost.pkl")
LONDON_BREAKOUT_FEATURES_PATH = os.path.join(BASE_DIR, "alphatrade_london_breakout_features.pkl")

_london_breakout_model = None
_london_breakout_features = None


def predict_london_breakout() -> dict:
    """
    The London Open Breakout filter: checks whether gold broke out of
    its Asian-session (00:00-07:00 UTC) range at London open (07:00
    UTC), and if so, uses an XGBoost filter to estimate whether that
    breakout is likely real (continuation) or a false move. Validated
    via walk-forward on real MT5 hourly data (3.4 years, 329 setups):
    58.8% win rate vs 50% theoretical baseline, p=0.050 - borderline
    evidence, genuinely weaker than the volatility model's p<0.00002.
    Label this honestly wherever it's shown - this is "worth watching",
    not "proven".

    Fetches real hourly XAU/USD bars from Twelve Data (free tier,
    already used elsewhere in this project). Returns a NO_SETUP status
    on any day where the Asian range wasn't broken at London open (most
    days) - this signal does not fire daily, by design.
    """
    import requests
    import datetime as dt

    _cached("_london_breakout_model", lambda: joblib.load(LONDON_BREAKOUT_MODEL_PATH))
    _cached("_london_breakout_features", lambda: joblib.load(LONDON_BREAKOUT_FEATURES_PATH))

    api_key = os.environ.get("TWELVEDATA_API_KEY")
    if not api_key:
        return {"status": "ERROR", "message": "TWELVEDATA_API_KEY not set"}

    resp = requests.get(
        "https://api.twelvedata.com/time_series",
        params={"symbol": "XAU/USD", "interval": "1h", "outputsize": 48,
                "timezone": "UTC", "apikey": api_key},
        timeout=15,
    )
    resp.raise_for_status()
    payload = resp.json()
    if payload.get("status") != "ok" or "values" not in payload:
        return {"status": "ERROR", "message": f"Twelve Data error: {payload}"}

    bars = pd.DataFrame(payload["values"])
    bars = bars.rename(columns={"datetime": "datetime"})
    bars["datetime"] = pd.to_datetime(bars["datetime"])
    for col in ["open", "high", "low", "close"]:
        bars[col] = pd.to_numeric(bars[col])
    bars = bars.sort_values("datetime").reset_index(drop=True)

    bars["hl"] = bars["high"] - bars["low"]
    bars["atr_24"] = bars["hl"].rolling(24).mean()
    bars["ema_20"] = bars["close"].ewm(span=20).mean()
    bars["dist_ema"] = (bars["close"] - bars["ema_20"]) / bars["close"]
    bars["date_only"] = bars["datetime"].dt.date
    bars["hour"] = bars["datetime"].dt.hour

    today = bars["date_only"].max()
    today_rows = bars[bars["date_only"] == today]
    asian_hours = today_rows[(today_rows["hour"] >= 0) & (today_rows["hour"] < 7)]
    london_entry = today_rows[today_rows["hour"] == 7]

    if len(asian_hours) < 5 or len(london_entry) == 0:
        return {
            "status": "NO_SETUP", "as_of": str(today),
            "message": "Not enough Asian-session data yet, or London open hour hasn't printed today.",
        }

    asian_high, asian_low = asian_hours["high"].max(), asian_hours["low"].min()
    asian_range = asian_high - asian_low
    entry_row = london_entry.iloc[0]
    atr = entry_row["atr_24"]

    if pd.isna(atr) or atr <= 0:
        return {"status": "NO_SETUP", "as_of": str(today), "message": "ATR not available yet."}

    breakout_type = 0
    if entry_row["high"] > asian_high:
        breakout_type = 1
    elif entry_row["low"] < asian_low:
        breakout_type = -1

    if breakout_type == 0:
        return {
            "status": "NO_BREAKOUT", "as_of": str(today),
            "message": "Asian range not broken at London open today - no trade signal.",
            "asian_high": float(asian_high), "asian_low": float(asian_low),
        }

    compression_ratio = float(asian_range / atr)
    dist_ema = float(entry_row["dist_ema"])
    row = pd.DataFrame([{
        "breakout_type": breakout_type, "compression_ratio": compression_ratio,
        "dist_ema": dist_ema, "atr": float(atr),
    }])
    prob_success = float(_london_breakout_model.predict_proba(row[_london_breakout_features])[0, 1])

    direction = "BUY" if breakout_type == 1 else "SELL"
    verdict = "LIKELY_REAL" if prob_success > 0.52 else "LIKELY_FALSE"

    return {
        "status": "SETUP_DETECTED",
        "as_of": str(today),
        "direction": direction,
        "probability_real": prob_success,
        "verdict": verdict,
        "asian_high": float(asian_high), "asian_low": float(asian_low),
        "note": "Borderline evidence (walk-forward 58.8% win rate, p=0.050) - "
                "weaker validation tier than the volatility model. Treat as "
                "'worth watching', not a proven edge.",
    }


SVR_MODEL_PATH = os.path.join(BASE_DIR, "alphatrade_svr_next_return_model.pkl")
SVR_SCALER_PATH = os.path.join(BASE_DIR, "alphatrade_svr_next_return_scaler.pkl")
SVR_FEATURES_PATH = os.path.join(BASE_DIR, "alphatrade_svr_next_return_features.pkl")

_svr_model = None
_svr_scaler = None
_svr_features = None


def predict_svr_next_return() -> dict:
    """
    Tuned RBF-SVR next-day-return forecaster, replicating the
    methodology of Sulman et al. ("Forecasting Next-Day Gold Returns
    under Market Volatility") on this project's own real XAU/USD daily
    data. NO VALIDATED EDGE - unlike the paper's reported 59.32%
    directional accuracy, this exact setup (same model, same tuned
    hyperparameters via grid search, same chronological 80/20 split)
    underperformed the naive majority-class baseline on this data in
    BOTH tested windows:
      - Full history (2008-2026): 45.76% DirAcc vs 54.13% naive baseline
      - Post-COVID only (2020-2025): 56.31% DirAcc vs 59.55% naive baseline
    See xauusd_svr_replication.py for the walk-forward test. Shown live
    anyway per explicit request to see how it behaves on real-time
    data - label this as "not shown to beat chance" wherever displayed,
    in contrast to the volatility (69.1%, p<0.00002) and London
    breakout (58.8%, p=0.050) models.
    """
    _cached("_svr_model", lambda: joblib.load(SVR_MODEL_PATH))
    _cached("_svr_scaler", lambda: joblib.load(SVR_SCALER_PATH))
    _cached("_svr_features", lambda: joblib.load(SVR_FEATURES_PATH))

    df = pd.read_csv(os.path.join(BASE_DIR, "alpha_xauusd_daily.csv"))
    df.columns = [c.lower() for c in df.columns]
    df['date'] = pd.to_datetime(df['date'])
    df = df[df['date'].dt.dayofweek < 5].copy()
    df = df.sort_values('date').reset_index(drop=True)
    for col in ['open', 'high', 'low', 'close']:
        df[col] = pd.to_numeric(df[col], errors='coerce').astype(float)
    df = df.dropna(subset=['close', 'high', 'low'])

    df['return_1d'] = df['close'].pct_change()
    for lag in [1, 2, 3, 5]:
        df[f'ret_lag{lag}'] = df['return_1d'].shift(lag - 1)
    df['hl_range'] = (df['high'] - df['low']) / df['close']
    df['oc_range'] = (df['close'] - df['open']) / df['open']
    df['vol_5d'] = df['return_1d'].rolling(5).std()
    df['ma_5'] = df['close'].rolling(5).mean() / df['close']
    df['ma_20'] = df['close'].rolling(20).mean() / df['close']

    latest_row = df.dropna(subset=_svr_features).iloc[[-1]]
    X_s = _svr_scaler.transform(latest_row[_svr_features])
    predicted_return = float(_svr_model.predict(X_s)[0])
    as_of_date = latest_row['date'].iloc[0]

    return {
        "predicted_next_day_return_pct": predicted_return * 100,
        "direction": "UP" if predicted_return > 0 else "DOWN",
        "as_of": as_of_date.isoformat(),
        "note": "NOT shown to beat a naive majority-class baseline on real "
                "XAU/USD data (45.76% vs 54.13% naive full-history; 56.31% "
                "vs 59.55% naive post-COVID) despite replicating a published "
                "paper's tuned SVR-RBF setup. Informational only - do not "
                "treat this as a validated signal.",
    }


GOLD_MH_MODEL_PATHS = {h: os.path.join(BASE_DIR, f"alphatrade_gold_multihorizon_t{h}_rf.pkl") for h in (1, 5, 21)}
GOLD_MH_SCALER_PATHS = {h: os.path.join(BASE_DIR, f"alphatrade_gold_multihorizon_t{h}_scaler.pkl") for h in (1, 5, 21)}
GOLD_MH_FEATURES_PATH = os.path.join(BASE_DIR, "alphatrade_gold_multihorizon_features.pkl")
GOLD_MH_CONFIG_PATH = os.path.join(BASE_DIR, "alphatrade_gold_multihorizon_config.pkl")
GOLD_T1_CALIBRATION_PATH = os.path.join(BASE_DIR, "alphatrade_gold_t1_confidence_calibration.pkl")

_gold_mh_models = {}
_gold_mh_scalers = {}
_gold_mh_features = None
_gold_mh_config = None
_gold_t1_calibration = None


def _calibrate_t1_confidence(raw_confidence: float) -> float:
    """
    Maps the t1 model's raw tree-agreement confidence to its REAL
    historical accuracy within that confidence range (see
    test_rf_confidence_calibration.py - found that raw confidence runs
    hot on this trending asset: mean 79%, 70% of days >= 65%, but real
    accuracy in most of those buckets sits at or below chance. Only the
    90-100% raw bucket genuinely clears 65% real accuracy (67.4%).
    Falls back to the raw value if the calibration table is unavailable
    (fails safe, doesn't crash live predictions).
    """
    global _gold_t1_calibration
    if _gold_t1_calibration is None:
        try:
            _gold_t1_calibration = joblib.load(GOLD_T1_CALIBRATION_PATH)
        except FileNotFoundError:
            _gold_t1_calibration = {}

    bins = [0.5, 0.6, 0.7, 0.8, 0.9, 1.01]
    labels = ["50-60%", "60-70%", "70-80%", "80-90%", "90-100%"]
    for lo, hi, label in zip(bins[:-1], bins[1:], labels):
        if lo <= raw_confidence < hi:
            bucket = _gold_t1_calibration.get(label)
            return bucket["real_accuracy"] if bucket else raw_confidence
    return raw_confidence

GOLD_MH_VALIDATION_NOTES = {
    1: ("WEAK, inconsistent edge - replicates a GitHub repo's regime-switching "
        "approach on real XAU/USD (not the repo's own MCX India data). Walk-forward "
        "edge over naive baseline ranged from -1.0pp (full 2008-2026 history) to "
        "+2.2pp (2014-2026 window) to 0.0pp (2019-2026 window) - i.e. near-chance, "
        "the same weak result found for every next-day model tried in this project. "
        "Confirmed honest via a pure-random-walk dummy-data sanity check (-3.4pp, "
        "no fake edge manufactured by the pipeline). Do not let this drive strong "
        "position sizing on its own."),
    5: ("REAL, modest edge - +5.4pp walk-forward directional accuracy over naive "
        "baseline on real XAU/USD (2008-2026, n=202 folds)."),
    21: ("STRONG, REAL edge - +14.4pp walk-forward directional accuracy over naive "
         "baseline on real XAU/USD (2008-2026, n=202 folds) - the most trustworthy "
         "of the three horizons."),
}
GOLD_MH_LABELS = {1: "next-day", 5: "weekly", 21: "monthly"}


def predict_gold_multihorizon() -> dict:
    """
    RandomForest next-day/week/month gold price predictor, replacing the
    old XGBoost next-day-only predict_price_direction() as the live
    decision driver. Replicates a GitHub repo's regime-switching
    RandomForest approach (see test_rf_multihorizon_xauusd.py,
    test_rf_xauusd_2014window.py), but trained and validated on this
    project's own real XAU/USD data, not the repo's MCX India dataset -
    results genuinely differ between the two markets (see
    diagnose_predictability_gap.py), so only the XAU/USD numbers are
    trusted here.

    Returns one sub-dict per horizon (t1/t5/t21), each shaped like the
    old predict_price_direction()'s output (direction, confidence,
    symbol, as_of) for drop-in compatibility with existing callers that
    only look at t1 - plus a predicted_price and an honest
    validation_note per horizon (see GOLD_MH_VALIDATION_NOTES - t1 is
    weak/near-chance, t5 is real-but-modest, t21 is the strongest).

    "confidence" here is NOT a classifier probability (these are
    regressors predicting price, not classifiers predicting direction) -
    it's the fraction of the RandomForest's individual trees that agree
    with the majority-vote direction, a legitimate ensemble-agreement
    proxy, not a calibrated probability.
    """
    _cached("_gold_mh_features", lambda: joblib.load(GOLD_MH_FEATURES_PATH))
    _cached("_gold_mh_config", lambda: joblib.load(GOLD_MH_CONFIG_PATH))
    for h in (1, 5, 21):
        if h not in _gold_mh_models:
            _gold_mh_models[h] = joblib.load(GOLD_MH_MODEL_PATHS[h])
        if h not in _gold_mh_scalers:
            _gold_mh_scalers[h] = joblib.load(GOLD_MH_SCALER_PATHS[h])

    vol_window = _gold_mh_config["VOLATILITY_WINDOW"]
    vol_thresh = _gold_mh_config["VOLATILITY_THRESH"]

    df = pd.read_csv(os.path.join(BASE_DIR, "alpha_xauusd_daily.csv"))
    df.columns = [c.lower() for c in df.columns]
    df["date"] = pd.to_datetime(df["date"])
    df = df[df["date"].dt.dayofweek < 5].copy()
    df = df.sort_values("date").reset_index(drop=True)
    for col in ["open", "high", "low", "close"]:
        df[col] = pd.to_numeric(df[col], errors="coerce").astype(float)
    df = df.dropna(subset=["close", "high", "low"]).reset_index(drop=True)
    df = df.rename(columns={"close": "Price", "open": "Open", "high": "High", "low": "Low"})

    for i in [1, 5, 10, 21, 63]:
        df[f"Lag_{i}"] = df["Price"].shift(i)
    for window in [7, 21, 63]:
        df[f"MA_{window}"] = df["Price"].rolling(window).mean().shift(1)
        df[f"Std_{window}"] = df["Price"].rolling(window).std().shift(1)
    df["ROC_5"] = df["Price"].pct_change(5).shift(1) * 100
    df["ROC_21"] = df["Price"].pct_change(21).shift(1) * 100
    df["HL_Spread"] = (df["High"] - df["Low"]).shift(1)
    df["Log_Return"] = np.log(df["Price"] / df["Price"].shift(1)).shift(1)
    df["DayOfWeek"] = df["date"].dt.dayofweek
    df["Month"] = df["date"].dt.month
    df["MA7_vs_MA21"] = (df["MA_7"] / df["MA_21"] - 1) * 100
    df["MA21_vs_MA63"] = (df["MA_21"] / df["MA_63"] - 1) * 100
    df["ZScore_21"] = (df["Price"].shift(1) - df["MA_21"]) / df["Std_21"]
    df["Vol_21"] = df["Log_Return"].rolling(vol_window).std()
    df["Is_Volatile"] = (df["Vol_21"] > vol_thresh).astype(int)

    latest_row = df.dropna(subset=_gold_mh_features).iloc[[-1]]
    prev_close = float(latest_row["Price"].iloc[0])
    as_of_date = latest_row["date"].iloc[0]
    regime = "EXPANSION" if latest_row["Is_Volatile"].iloc[0] == 1 else "COMPRESSION"

    result = {}
    for h in (1, 5, 21):
        scaler = _gold_mh_scalers[h]
        model = _gold_mh_models[h]
        X_s = scaler.transform(latest_row[_gold_mh_features])
        predicted_price = float(model.predict(X_s)[0])

        tree_preds = np.array([est.predict(X_s)[0] for est in model.estimators_])
        tree_directions = tree_preds > prev_close
        majority_up = tree_directions.mean() > 0.5
        raw_confidence = float(tree_directions.mean() if majority_up else 1 - tree_directions.mean())

        # For t1 only: raw tree-agreement runs hot on this trending asset
        # (mean 79%, decoupled from real accuracy - see
        # test_rf_confidence_calibration.py) and was silently defeating
        # the paper-trading engine's "only trade on 65%+ confidence"
        # gate (70% of days cleared it). "confidence" below is now the
        # CALIBRATED real historical accuracy for predictions at this
        # raw-confidence level, not the raw tree-agreement itself.
        confidence = _calibrate_t1_confidence(raw_confidence) if h == 1 else raw_confidence

        result[f"t{h}"] = {
            "direction": "UP" if majority_up else "DOWN",
            "confidence": confidence,
            "raw_confidence": raw_confidence,
            "predicted_price": predicted_price,
            "symbol": "XAU/USD",
            "as_of": as_of_date.isoformat(),
            "horizon_label": GOLD_MH_LABELS[h],
            "regime": regime,
            "validation_note": GOLD_MH_VALIDATION_NOTES[h],
        }

    return result


FIVE_MIN_VOL_MODEL_PATH = os.path.join(BASE_DIR, "alphatrade_5min_volatility_xgboost.pkl")
FIVE_MIN_VOL_FEATURES_PATH = os.path.join(BASE_DIR, "alphatrade_5min_volatility_features.pkl")
FIVE_MIN_VOL_CONFIG_PATH = os.path.join(BASE_DIR, "alphatrade_5min_volatility_config.pkl")
FIVE_MIN_VOL_RANGES_PATH = os.path.join(BASE_DIR, "alphatrade_5min_volatility_ranges.pkl")
# Still the static CSV snapshot (not live Binance data) - this function
# needs real open/high/low/close history for Garman-Klass vol, a
# different need than predict_5min_direction()'s live feed switch.
FIVE_MIN_CSV = os.path.join(BASE_DIR, "alpha_gold_5min_history.csv")

_five_min_vol_model = None
_five_min_vol_features = None
_five_min_vol_config = None
_five_min_vol_ranges = None


def predict_5min_volatility_regime() -> dict:
    """
    5-minute counterpart to predict_volatility_regime(): same Garman-
    Klass + HAR-style methodology, scaled from daily to 5-min bars
    (next-hour vs prior-hour realized volatility, instead of next-3-
    days vs prior-3-days - see test_5min_volatility_walkforward.py for
    the full scaling rationale and validation). Walk-forward validated
    at 67.3% mean accuracy, +14.5pp edge over naive, 43/43 folds beat
    baseline (2025-09 to 2026-10, n=104,117 5-min bars) - consistent,
    real result, comparable in strength to the daily volatility model.

    No macro features (DXY/VIX/yield are daily-only) - price-only,
    same constraint as the existing 5-min direction model.
    """
    _cached("_five_min_vol_model", lambda: joblib.load(FIVE_MIN_VOL_MODEL_PATH))
    _cached("_five_min_vol_features", lambda: joblib.load(FIVE_MIN_VOL_FEATURES_PATH))
    _cached("_five_min_vol_config", lambda: joblib.load(FIVE_MIN_VOL_CONFIG_PATH))
    _cached("_five_min_vol_ranges", lambda: joblib.load(FIVE_MIN_VOL_RANGES_PATH))

    short_bars = _five_min_vol_config["SHORT_BARS"]
    squeeze_bars = _five_min_vol_config["SQUEEZE_BARS"]
    medium_bars = _five_min_vol_config["MEDIUM_BARS"]

    df = pd.read_csv(FIVE_MIN_CSV)
    df.columns = [c.lower() for c in df.columns]
    df["datetime"] = pd.to_datetime(df["datetime"])
    df = df.sort_values("datetime").reset_index(drop=True)
    for col in ["open", "high", "low", "close"]:
        df[col] = pd.to_numeric(df[col], errors="coerce").astype(float)
    df = df.dropna(subset=["open", "high", "low", "close"]).reset_index(drop=True)

    log_hl = np.log(df["high"] / df["low"])
    log_co = np.log(df["close"] / df["open"])
    df["gk_vol"] = np.sqrt(0.5 * (log_hl ** 2) - (2 * np.log(2) - 1) * (log_co ** 2))
    df["log_vol"] = np.log(np.maximum(df["gk_vol"], 1e-10))
    df["bwd_vol_short"] = df["gk_vol"].rolling(short_bars).mean()
    df["log_bwd_vol_short"] = np.log(np.maximum(df["bwd_vol_short"], 1e-10))
    df["vol_acceleration"] = df["log_vol"] - df["log_bwd_vol_short"]

    mean_sq = df["log_bwd_vol_short"].rolling(squeeze_bars).mean()
    std_sq = df["log_bwd_vol_short"].rolling(squeeze_bars).std()
    df["vol_squeeze_z"] = (df["log_bwd_vol_short"] - mean_sq) / np.maximum(std_sq, 1e-6)

    df["log_vol_medium"] = df["log_vol"].rolling(medium_bars).mean()
    df["ratio_short_to_medium"] = df["log_bwd_vol_short"] - df["log_vol_medium"]
    df["parkinson_vol"] = np.sqrt((1.0 / (4.0 * np.log(2.0))) * (log_hl ** 2))
    df["ret_short"] = df["close"].pct_change(short_bars)

    latest_row = df.dropna(subset=_five_min_vol_features).iloc[[-1]]
    pred_class = _five_min_vol_model.predict(latest_row[_five_min_vol_features])[0]
    pred_proba = _five_min_vol_model.predict_proba(latest_row[_five_min_vol_features])[0]

    regime = "EXPANSION" if pred_class == 1 else "COMPRESSION"
    confidence = float(pred_proba[pred_class])
    as_of_date = latest_row["datetime"].iloc[0]
    recent_move_pct = float(latest_row["bwd_vol_short"].iloc[0]) * 100

    return {
        "regime": regime,
        "confidence": confidence,
        "as_of": str(as_of_date),
        "recent_move_pct": recent_move_pct,
        "expected_range_pct": _five_min_vol_ranges[regime],
        "note": "Predicts whether gold's 5-min price swings over the NEXT HOUR will be "
                "BIGGER (EXPANSION) or SMALLER (COMPRESSION) than the recent average shown "
                "in recent_move_pct. expected_range_pct is the real historical range for "
                "this regime (median/25th/75th percentile), not a precise forecast. 67.3% "
                "mean walk-forward accuracy, +14.5pp edge over naive, 43/43 folds beat "
                "baseline (2025-09 to 2026-10, n=104,117 bars).",
    }


def get_indicator_breakdown(symbol: str = "XAU/USD") -> dict:
    """
    What each individual technical indicator the model actually uses is
    reading right now, on its own - separate from predict_price_direction()'s
    single combined decision. The model doesn't use these in isolation
    (XGBoost weighs them together, non-linearly), so "lean" below is each
    indicator's own conventional/textbook reading of its current raw
    value, not a sub-prediction the model itself makes - useful for
    seeing WHY the combined call looks the way it does, not a replacement
    for it.

    DPO is deliberately NOT shown here anymore - it was removed from the
    model itself (see predict_price_direction's docstring for why), so
    displaying it would misleadingly imply it still influences the
    decision when it no longer does.
    """
    if symbol not in _KNOWN_SYMBOLS:
        raise UnknownSymbolError(f"'{symbol}' has not been validated (known symbols: {list(_KNOWN_SYMBOLS.keys())}).")

    if symbol not in _direction_features:
        _direction_features[symbol] = joblib.load(_KNOWN_SYMBOLS[symbol]["features_path"])
    features = _direction_features[symbol]

    raw = pd.read_csv(_KNOWN_SYMBOLS[symbol]["price_csv"])
    raw.columns = [c.lower() for c in raw.columns]
    raw['date'] = pd.to_datetime(raw['date'])
    raw = raw[raw['date'].dt.dayofweek < 5].copy()  # match training: weekend rows excluded
    raw = raw.sort_values('date').reset_index(drop=True)
    for col in ['open', 'high', 'low', 'close']:
        raw[col] = pd.to_numeric(raw[col], errors='coerce').astype(float)
    raw = raw.dropna(subset=['close', 'high', 'low'])

    cdl_z = ta.cdl_z(raw['open'], raw['high'], raw['low'], raw['close'], full=False)
    raw['auto_cdl_z_high_Z_30_1'] = cdl_z['high_Z_30_1'] if 'high_Z_30_1' in cdl_z.columns else cdl_z.iloc[:, 1]
    smi = ta.smi(raw['close'])
    smi_o_col = [c for c in smi.columns if 'SMIo' in c][0]
    raw['auto_smi_SMIo_5_20_5_1.0'] = smi[smi_o_col]

    latest = raw.dropna(subset=features).iloc[-1]
    as_of_date = latest['date'].strftime('%Y-%m-%d')

    smi_val = float(latest['auto_smi_SMIo_5_20_5_1.0'])
    cdl_z_val = float(latest['auto_cdl_z_high_Z_30_1'])

    return {
        "symbol": symbol,
        "as_of": as_of_date,
        "indicators": [
            {
                "name": "SMI",
                "label": "Stochastic Momentum Index",
                "value": round(smi_val, 3),
                "lean": "bullish" if smi_val > 0 else ("bearish" if smi_val < 0 else "neutral"),
                "note": (
                    "Overbought territory (>40) - closing consistently near recent highs." if smi_val > 40
                    else "Oversold territory (<-40) - closing consistently near recent lows." if smi_val < -40
                    else "Positive means closing nearer recent highs (bullish momentum); negative means nearer recent lows (bearish)."
                ),
            },
            {
                "name": "Candle Z-Score",
                "label": "Candlestick High Z-Score (30-day)",
                "value": round(cdl_z_val, 3),
                "lean": "bullish" if cdl_z_val > 0 else ("bearish" if cdl_z_val < 0 else "neutral"),
                "note": "How statistically unusual today's high is vs the last 30 days - a more extreme reading (either direction) means a more unusual candle shape, which the model learned correlates with next-day direction.",
            },
        ],
    }


def _fetch_live_ohlc(interval: str, limit: int = 200) -> pd.DataFrame:
    """
    Live-updating OHLC bars from Binance's public PAXG/USDT klines
    (see live_price_feed.get_historical_klines) - replaces reading from
    the static alpha_gold_*min_history.csv snapshots, which stopped
    being refreshed months ago (5min file ends 2026-10-08, 15/30min end
    2026-01-30) and pinned predictions to that frozen date no matter
    when this function was called. PAXG tracks spot XAU/USD within a
    few cents (see live_price_feed.py's module docstring) but trades
    24/7 unlike the FX-hours vendor data the models were trained on -
    a real distribution difference, accepted for now along with the
    DPO leak since no real funds are at stake yet.
    """
    bars = live_price_feed.get_historical_klines(interval=interval, limit=limit)
    df = pd.DataFrame(bars)
    df['date'] = pd.to_datetime(df['datetime'])
    return df


def _live_centered_dpo(close: pd.Series) -> pd.Series:
    """
    ta.dpo(centered=True) needs ~11 bars of future closes to compute the
    most recent bars (see the "alphatrade-dpo-leak-deferred" memory) -
    which don't exist yet for the live latest bar, so it comes back NaN
    and predict_*min_direction() falls back to a stale row instead of
    "now". Pad with the last known close (flat extrapolation) so the
    real latest bar gets a non-NaN value instead of going stale - same
    centered=True formula the models were trained on, no retrain, just
    enough synthetic "future" to satisfy its lookahead window. This does
    NOT fix the leak itself (still deliberately left as-is); it only
    stops staleness from hiding the newest bar entirely.
    """
    clean = close.reset_index(drop=True)
    padded = pd.concat([clean, pd.Series([clean.iloc[-1]] * 15)], ignore_index=True)
    result = ta.dpo(padded).iloc[: len(clean)]
    result.index = close.index
    return result


FIVE_MIN_MODEL_PATH = os.path.join(BASE_DIR, "alphatrade_5min_direction_xgboost.pkl")
FIVE_MIN_FEATURES_PATH = os.path.join(BASE_DIR, "alphatrade_5min_direction_features.pkl")

_five_min_model = None
_five_min_features = None


def predict_5min_direction() -> dict:
    """
    The "day trader" counterpart to predict_price_direction(): same
    validation philosophy (walk-forward tested), but a completely
    separate model - different timeframe (5-min bars, not daily),
    different feature set (DPO, PGO, SMI - proven to generalize across
    BOTH a recent uptrend and the 2013 crash regime, see
    train_5min_2013_walkforward.py). The original 65.1% figure included
    DPO's centered=True lookahead leak; fixed to centered=False and
    retrained (train_final_5min_model.py) - an honest chronological
    holdout (compare_5min_dpo_fix.py) confirmed a real +11.0pp edge over
    naive (61.8% vs 50.8%) survives the fix, unlike the 15-min/30-min
    siblings where the same fix revealed no real edge at all. Trained on
    alpha_gold_5min_history.csv (a one-time vendor download that stopped
    updating months ago), but served live from Binance's PAXG/USDT
    klines via _fetch_live_ohlc() instead of that frozen file, so
    "as_of" tracks the real current time instead of being pinned to
    whenever the CSV was last downloaded.

    Only ever predicts on this one data source - there is no multi-symbol
    registry here yet (unlike the daily model), since only this feed has
    been validated for 5-minute prediction so far.
    """
    _cached("_five_min_model", lambda: joblib.load(FIVE_MIN_MODEL_PATH))
    _cached("_five_min_features", lambda: joblib.load(FIVE_MIN_FEATURES_PATH))

    raw = _fetch_live_ohlc("5m")

    # centered=False (fixed, no leak) - confirmed via an honest holdout
    # test (compare_5min_dpo_fix.py) that this still has a real +11.0pp
    # edge over naive, unlike 15-min/30-min where fixing the same leak
    # destroyed the apparent edge entirely. Needs no future bars (unlike
    # centered=True), so the stale-bar workaround (_live_centered_dpo) is
    # no longer needed here - plain ta.dpo works on the real latest bar.
    raw['auto_dpo'] = ta.dpo(raw['close'], centered=False)
    raw['auto_pgo'] = ta.pgo(raw['high'], raw['low'], raw['close'])
    smi = ta.smi(raw['close'])
    smi_o_col = [c for c in smi.columns if 'SMIo' in c][0]
    raw['auto_smi_SMIo_5_20_5_1.0'] = smi[smi_o_col]

    latest_row = raw.dropna(subset=_five_min_features).iloc[[-1]]
    pred_class = _five_min_model.predict(latest_row[_five_min_features])[0]
    pred_proba = _five_min_model.predict_proba(latest_row[_five_min_features])[0]

    direction = "UP" if pred_class == 1 else "DOWN"
    confidence = float(pred_proba[pred_class])
    latest_timestamp = latest_row['date'].iloc[0]
    latest_close = float(latest_row['close'].iloc[0])

    return {
        "direction": direction, "confidence": confidence,
        "timeframe": "5min", "as_of": str(latest_timestamp), "price": latest_close,
    }


FIFTEEN_MIN_MODEL_PATH = os.path.join(BASE_DIR, "alphatrade_15min_direction_xgboost.pkl")
FIFTEEN_MIN_FEATURES_PATH = os.path.join(BASE_DIR, "alphatrade_15min_direction_features.pkl")

_fifteen_min_model = None
_fifteen_min_features = None


def predict_15min_direction() -> dict:
    """
    Same shape and feature set as predict_5min_direction() (DPO + PGO +
    SMI, XGBoost), applied to 15-min bars. NOT INDEPENDENTLY VALIDATED -
    DPO is left at its default centered=True, which is a confirmed data
    leak (pandas-ta Issue #60: inflates backtest accuracy from ~51% to
    ~65%). Kept leaky on purpose for now since this system has no real
    user funds yet - see the "alphatrade-dpo-leak-deferred" memory note.
    Must be fixed (centered=False) before this ever drives a real
    decision. Served live from Binance's PAXG/USDT klines (see
    _fetch_live_ohlc) rather than the frozen alpha_gold_15min_history.csv
    snapshot, so "as_of" is at most one 15-min bar old, not months old.
    """
    _cached("_fifteen_min_model", lambda: joblib.load(FIFTEEN_MIN_MODEL_PATH))
    _cached("_fifteen_min_features", lambda: joblib.load(FIFTEEN_MIN_FEATURES_PATH))

    raw = _fetch_live_ohlc("15m")

    raw['auto_dpo'] = _live_centered_dpo(raw['close'])
    raw['auto_pgo'] = ta.pgo(raw['high'], raw['low'], raw['close'])
    smi = ta.smi(raw['close'])
    smi_o_col = [c for c in smi.columns if 'SMIo' in c][0]
    raw['auto_smi_SMIo_5_20_5_1.0'] = smi[smi_o_col]

    latest_row = raw.dropna(subset=_fifteen_min_features).iloc[[-1]]
    pred_class = _fifteen_min_model.predict(latest_row[_fifteen_min_features])[0]
    pred_proba = _fifteen_min_model.predict_proba(latest_row[_fifteen_min_features])[0]

    direction = "UP" if pred_class == 1 else "DOWN"
    confidence = float(pred_proba[pred_class])
    latest_timestamp = latest_row['date'].iloc[0]

    return {
        "direction": direction, "confidence": confidence,
        "timeframe": "15min", "as_of": str(latest_timestamp),
        "price": float(latest_row['close'].iloc[0]),
    }


THIRTY_MIN_MODEL_PATH = os.path.join(BASE_DIR, "alphatrade_30min_direction_xgboost.pkl")
THIRTY_MIN_FEATURES_PATH = os.path.join(BASE_DIR, "alphatrade_30min_direction_features.pkl")

_thirty_min_model = None
_thirty_min_features = None


def predict_30min_direction() -> dict:
    """
    Same shape and feature set as predict_5min_direction() (DPO + PGO +
    SMI, XGBoost), applied to 30-min bars. NOT INDEPENDENTLY VALIDATED -
    DPO is left at its default centered=True, which is a confirmed data
    leak (pandas-ta Issue #60: inflates backtest accuracy from ~51% to
    ~65%). Kept leaky on purpose for now since this system has no real
    user funds yet - see the "alphatrade-dpo-leak-deferred" memory note.
    Must be fixed (centered=False) before this ever drives a real
    decision. Served live from Binance's PAXG/USDT klines (see
    _fetch_live_ohlc) rather than the frozen alpha_gold_30min_history.csv
    snapshot, so "as_of" is at most one 30-min bar old, not months old.
    """
    _cached("_thirty_min_model", lambda: joblib.load(THIRTY_MIN_MODEL_PATH))
    _cached("_thirty_min_features", lambda: joblib.load(THIRTY_MIN_FEATURES_PATH))

    raw = _fetch_live_ohlc("30m")

    raw['auto_dpo'] = _live_centered_dpo(raw['close'])
    raw['auto_pgo'] = ta.pgo(raw['high'], raw['low'], raw['close'])
    smi = ta.smi(raw['close'])
    smi_o_col = [c for c in smi.columns if 'SMIo' in c][0]
    raw['auto_smi_SMIo_5_20_5_1.0'] = smi[smi_o_col]

    latest_row = raw.dropna(subset=_thirty_min_features).iloc[[-1]]
    pred_class = _thirty_min_model.predict(latest_row[_thirty_min_features])[0]
    pred_proba = _thirty_min_model.predict_proba(latest_row[_thirty_min_features])[0]

    direction = "UP" if pred_class == 1 else "DOWN"
    confidence = float(pred_proba[pred_class])
    latest_timestamp = latest_row['date'].iloc[0]

    return {
        "direction": direction, "confidence": confidence,
        "timeframe": "30min", "as_of": str(latest_timestamp),
        "price": float(latest_row['close'].iloc[0]),
    }


MACRO_CSV = os.path.join(BASE_DIR, "alpha_macro_data.csv")
# Calibrated from real historical VIX data, not guessed: normal median
# ~17.5. 95th percentile (~35) = elevated stress. 99th percentile (~56)
# = genuine crisis territory - the COVID crash (Mar-Apr 2020) averaged
# 53.8, ranging 32-82.7, confirming this threshold against a real event.
VIX_ELEVATED_THRESHOLD = 35
VIX_CRISIS_THRESHOLD = 56


def check_crisis_mode() -> dict:
    """
    Broad market-panic detector (separate from gold-specific ATR
    volatility sizing). The direction model has zero awareness of
    real-world events - it only sees price shapes. This gives the
    SYSTEM crisis-awareness through a different, legitimate channel:
    VIX, the standard market "fear index" real trading desks use.
    """
    try:
        macro = pd.read_csv(MACRO_CSV)
        macro['date'] = pd.to_datetime(macro['date'])
        current_vix = macro.sort_values('date')['vix'].iloc[-1]
    except Exception:
        return {"status": "UNKNOWN", "vix": None, "crisis_multiplier": 1.0,
                "message": "VIX data unavailable - operating at normal risk."}

    if current_vix >= VIX_CRISIS_THRESHOLD:
        return {
            "status": "CRISIS", "vix": float(current_vix), "crisis_multiplier": 0.25,
            "message": f"VIX at {current_vix:.1f} is in genuine crisis territory (comparable to the COVID "
                       f"crash, which averaged 53.8). Position sizes cut sharply; both sentiment and price "
                       f"signals must agree before trading at all."
        }
    elif current_vix >= VIX_ELEVATED_THRESHOLD:
        return {
            "status": "ELEVATED", "vix": float(current_vix), "crisis_multiplier": 0.6,
            "message": f"VIX at {current_vix:.1f} is elevated (top 5% of historical readings). "
                       f"Position sizes reduced as a precaution."
        }
    else:
        return {
            "status": "NORMAL", "vix": float(current_vix), "crisis_multiplier": 1.0,
            "message": f"VIX at {current_vix:.1f} is within normal range."
        }


MOMENTUM_CRASH_LOOKBACK_DAYS = 3
MOMENTUM_CRASH_THRESHOLD_PCT = -0.04  # -4% over the lookback window triggers the veto


def check_momentum_crash(symbol: str = "XAU/USD") -> dict:
    """
    Model-independent safety net for the t1 price model's known weak
    spot: its features (7/21/63-day moving averages, lags, Z-scores) are
    too slow to react to a sudden multi-day crash (confirmed live -
    gold fell ~9% over 3 real trading days in Nov 2026 while t1 kept
    predicting UP the whole way through, because none of those slower
    indicators had moved enough yet to flip). Refuses to let a BUY
    through while gold is in the middle of a sharp recent decline,
    regardless of what t1 says.

    Reads from live_price_feed.get_historical_daily_closes() (real
    Binance PAXG daily closes, 24/7) rather than PRICE_CSV - that CSV is
    a weekday-only, once-a-day-refreshed file that goes stale over any
    weekend (confirmed live: it sat frozen on a Friday close for 3 full
    days while the real price had already recovered, so this veto kept
    blocking BUYs using a crash reading that was days out of date). The
    live feed has no such gap, so "recent" here always means the real
    last N days, not the last N stale rows.
    """
    from live_price_feed import get_historical_daily_closes
    closes = get_historical_daily_closes(days=MOMENTUM_CRASH_LOOKBACK_DAYS + 5)

    if len(closes) <= MOMENTUM_CRASH_LOOKBACK_DAYS:
        return {"crash_detected": False, "recent_return_pct": None, "message": "Not enough price history to check."}

    latest_close = closes[-1]["close"]
    lookback_close = closes[-1 - MOMENTUM_CRASH_LOOKBACK_DAYS]["close"]
    recent_return = float(latest_close / lookback_close - 1)
    crash_detected = recent_return <= MOMENTUM_CRASH_THRESHOLD_PCT

    return {
        "crash_detected": crash_detected,
        "recent_return_pct": recent_return,
        "lookback_days": MOMENTUM_CRASH_LOOKBACK_DAYS,
        "threshold_pct": MOMENTUM_CRASH_THRESHOLD_PCT,
        "message": (
            f"Gold moved {recent_return:+.1%} over the last {MOMENTUM_CRASH_LOOKBACK_DAYS} real days - "
            f"{'sharp decline, vetoing new BUY signals until it stabilizes' if crash_detected else 'within normal range'}."
        ),
    }


def predict_position_fraction() -> float:
    """
    Returns how much of the portfolio to commit (0.2 to 0.9), based on
    current market volatility (ATR%) ranked against the full historical
    distribution. Lower volatility -> larger position; higher volatility
    -> smaller position. This NEVER decides direction - only size. Same
    logic validated in backtest_sentiment_driven.py.
    """
    raw = pd.read_csv(PRICE_CSV)
    raw.columns = [c.lower() for c in raw.columns]
    raw['date'] = pd.to_datetime(raw['date'])
    raw = raw.sort_values('date').reset_index(drop=True)
    for col in ['open', 'high', 'low', 'close', 'volume']:
        raw[col] = pd.to_numeric(raw[col], errors='coerce').astype(float)
    raw = raw.dropna(subset=['close', 'high', 'low'])

    atr = ta.atr(raw['high'], raw['low'], raw['close'], length=14)
    atr_pct = atr / raw['close']
    vol_percentile = atr_pct.rank(pct=True)
    position_fraction = (1 - vol_percentile).clip(0.2, 0.9)

    return float(position_fraction.iloc[-1])


if __name__ == "__main__":
    change = predict_next_day_change()
    print(f"Predicted next-day gold price change (static data): {change:+.4%}")

    live_change = predict_live_change()
    print(f"Predicted next-day gold price change (live price injected): {live_change:+.4%}")

    fraction = predict_position_fraction()
    print(f"Recommended position size (volatility-based, NOT direction): {fraction:.1%} of portfolio")
