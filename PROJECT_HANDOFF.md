# AlphaTrade — Project Handoff / Report Notes

Hajra Bibi's FYP: an AI-powered gold (XAU/USD) trading signal system with a
Solana paper-trading flow. This document exists so (a) a fresh Claude Code
session in VS Code can pick up full context instantly, and (b) the FYP
report can be written directly from this — it separates what is **real,
validated evidence** from what is **exploratory / negative results**, which
matters a lot for how you write the report honestly.

---

## 1. The single most important finding of this whole project

**Next-day gold price DIRECTION is extremely hard to predict from price/technical
features alone — every model tried lands at or near a 50% coin-flip, with one
real exception.**

This was tested across an unusually wide range of models, datasets, and
methodologies, and the result replicated every time:

| Model | Target | Result | Verdict |
|---|---|---|---|
| XGBoost (candlestick Z-score + SMI) | next-day direction, XAU/USD | ~50–55% | No real edge |
| XGBoost (same features) | next-day direction, GC=F | ~50–55% | No real edge |
| LSTM / BiLSTM | next-day direction, XAU/USD | near/below naive | No real edge |
| LSTM on pure random-walk dummy data | direction (sanity check) | ~48–50% | Confirms pipeline itself is honest (no leak) |
| SVC (lagged features, time-ordered split) | next-day GLD direction | 48.9% vs 51.1% naive | **-2.2pp, worse than naive** |
| Tuned SVR-RBF (replicating a published paper) | next-day return, XAU/USD, full history | 45.76% vs 54.13% naive | **-8.37pp** |
| Tuned SVR-RBF (same, post-COVID 2020-2025 only) | next-day return, XAU/USD | 56.31% vs 59.55% naive | **-3.24pp** |
| RandomForestRegressor (same-day features, random split) | same-day GLD price *level* | R²=0.989 | **Meaningless — not a forecast, just same-day cross-asset correlation (GLD↔SLV)** |

**The one real exception:**

| Model | Target | Result | Verdict |
|---|---|---|---|
| **Garman-Klass volatility regime (XGBoost)** | will realized volatility over next 3 days exceed prior 3 days? (magnitude, NOT direction) | **69.1% walk-forward accuracy, 2010-2026, n=4,107, p<0.00002** | **Real, validated edge** |
| London Open Breakout filter (XGBoost) | is an Asian-range breakout at London open real or false? | **58.8% win rate, p=0.050** | Borderline — weaker tier of evidence, but genuinely above chance |

**Why this matters for the report:** this is a legitimate, interesting
finding in its own right — a systematic negative result across many model
families (tree-based, kernel/SVM, recurrent deep learning) on the same
underlying problem (next-day gold direction), using proper walk-forward /
time-ordered validation throughout. The volatility-regime result is the
project's strongest contribution: it predicts *magnitude* of movement, not
direction, and that turned out to be the tractable sub-problem.

---

## 2. Methodology used throughout (the "honest" standard)

Every real test in this project followed the same rules, after several bugs
were found and fixed (see Section 4):

- **Walk-forward / chronological splits only** — never `train_test_split(...,
  shuffle=True)` on time series. Train on the past, test strictly on the
  future.
- **No same-day leakage** — every feature uses `.shift(1)` or a rolling
  window computed up to and including the prior day only.
- **Naive baselines as the bar to clear** — persistence (today's close =
  tomorrow's prediction), majority-class, or 7-day MA. A model that doesn't
  beat its naive baseline is not a finding.
- **Directional Accuracy (DA)**, defined precisely as:
  `sign(predicted_t+1 - close_t) == sign(actual_t+1 - close_t)`
- Weekend rows filtered (`dayofweek < 5`) before computing any indicator —
  a real bug found mid-project (see below).
- Report honestly, including negative results — every model's docstring/live
  output states its real validation tier, never oversells.

A separate GitHub project pasted into this session
("gold-price-prediction" by Garlapati/Makani/Rana, MCX India INR/10g data,
19 engineered lagged features, walk-forward CV with nested
`GridSearchCV(TimeSeriesSplit)`, Ridge/XGBoost/SVR/RandomForest + Persistence
and 7-day-MA baselines) uses this exact same rigor — it's a good citable
reference for "this is the correct way to do this," not a new technique.

---

## 3. Live system architecture (what's actually running)

### Backend (`alphatrade_backend/`)

- **`math_engine.py`** — the model layer. Key functions:
  - `predict_price_direction(symbol)` — XGBoost, weak edge (~50-55%), drives
    the live BUY/SELL decision anyway (it's the most direct "price
    forecasting" signal available, despite being weak — labeled honestly in
    its own docstring).
  - `predict_volatility_regime()` — the strong, validated model (69.1%,
    p<00.00002). Informational/risk-context only — doesn't drive BUY/SELL
    because it predicts magnitude, not direction.
  - `predict_london_breakout()` — session-timing filter, 58.8%/p=0.050.
    Informational only. Only fires on days the Asian range is actually
    broken at London open (most days: `NO_BREAKOUT`).
  - `predict_svr_next_return()` — the SVR-RBF paper replication. **No
    validated edge** (see Section 1). Informational only, shown live anyway
    per explicit request to see real-time behavior.
  - `predict_5min_direction()` — separate day-trading timeframe model, not
    used in the final decision.
  - `get_indicator_breakdown(symbol)` — shows what each raw indicator
    (candlestick Z-score, SMI) is reading right now.
  - `check_crisis_mode()` — VIX-based risk multiplier.

- **`live_dual_signal_report.py`** — `build_report()` assembles all of the
  above into one JSON; `print_report()` renders it as text. The final
  `action`/`decision` field is **price-model-only** — sentiment, volatility,
  London breakout, and SVR are all informational context, not decision
  inputs. Position sizing = `base_fraction * crisis_multiplier *
  health_multiplier`.

- **Self-monitoring (the "how do we know to trust this" layer):**
  - `signal_monitor.py` — pre-existing, tracks the price model's live
    accuracy.
  - `volatility_monitor.py` — records each volatility prediction, settles
    it against real future data, computes rolling live accuracy vs. the
    69.1% backtest baseline (flags DEGRADED/CRITICAL if live performance
    falls short).
  - `svr_monitor.py` — same pattern for the SVR model, but the comparison
    baseline is honestly set to 50% (chance), since the replication test
    showed no real backtest edge to defend.

- **`live_price_feed.py`** — real-time tick source for the UI. Originally
  Twelve Data (API key, 800 calls/day limit, 5-min cache). **Switched to
  Binance's public PAXG/USDT ticker** — zero API key, no rate limit,
  confirmed genuinely free (unlike a Pyth Network option that was
  considered: its actual price-read endpoint returns `401 Unauthorized`
  without a key despite being described as fully public — only its
  metadata-listing endpoint is open). PAXG tracks spot XAU/USD within a few
  cents. Cached 5s server-side, shared across all requests.

- **`main.py`** — FastAPI app. Key endpoints: `/api/signal` (full report),
  `/api/live-price` (Binance tick), `/api/price-history`,
  `/api/candlestick-history`, `/api/indicator-breakdown`,
  `/api/signal-health`, `/api/paper-portfolio`, `/api/manual-portfolio/*`,
  `/api/news`. Scheduled jobs (APScheduler) refresh price/macro data daily.

### Frontend (`alphatrade_frontend/`, Next.js + Tailwind)

- **`components/dashboard/sentiment-card.tsx`** ("Market Intelligence"
  card) — shows SIGNAL/CONF/STRESS, per-factor breakdown, and a separate
  sentiment-analysis sub-section (informational, not a trade signal — a
  proper re-test found news sentiment has a *negative* edge at every
  horizon, so it's shown as context only, not fed into the decision).
- **`components/dashboard/live-price-card.tsx`** (new) — real-time tick
  display, polls `/api/live-price` every 3s, color-flashes green/red on
  each up/down tick. Source label shows `binance_paxg`.
- **`components/layout/navbar.tsx`** — nav ticker, now polls every 5s
  (previously 60s — safe to speed up since Binance has no quota to
  protect).
- Dashboard page (`app/dashboard/page.tsx`) layout: candlestick chart (main,
  2/3 width) + right column stacking LivePriceCard → SentimentCard →
  NewsFeed.

---

## 4. Real bugs found and fixed during this project (worth citing in the report as part of the methodology/rigor)

1. **Shared features-file bug** — GC=F and XAU/USD direction models both
   wrote to the same `alphatrade_price_direction_features.pkl`, silently
   overwriting each other. Fixed: each symbol now has its own features
   file, keyed in `math_engine._KNOWN_SYMBOLS`.
2. **Weekend-row bug** — production training never filtered Saturday/Sunday
   rows, unlike later research scripts (169 stray rows in the daily CSV).
   Fixed across both training scripts and both live inference functions.
3. **DPO (Detrended Price Oscillator) leak** — its default `centered=True`
   leaks ~10-11 days of *future* data into the "current" row. This both (a)
   inflated backtest accuracy (a real ~50-55% dressed up as a fake 61-67%)
   and (b) silently froze live predictions on an ~11-day-stale row —
   confirmed in production: the model predicted the same decision on 13/13
   consecutive real days. Removing DPO tested almost identically to fixing
   it (54.8% vs 53.7%, both near-naive) — so removing it was an honesty fix,
   not an accuracy change.
4. **Macro data staleness** — `fetch_macro_proper.py` had a hardcoded `END =
   "2026-10-05"` instead of `datetime.date.today()`, so macro features
   silently went 34 days stale. Fixed and wired into the scheduled daily
   refresh job.
5. **London breakout entry-price leak** — the original version used the
   hour's *open* as the entry price instead of the actual breakout-crossing
   level, leaking ~0.39 ATR of free favorable entry; also used an
   overlapping resolution candle. Both fixed in the final training script
   (`train_final_london_breakout_model.py`), dropping the result from an
   inflated number down to the honest 58.8%/p=0.050.
6. **SVR path bug** (minor, caught immediately) — `math_engine.py`'s new SVR
   paths incorrectly added an extra `".."` relative to `BASE_DIR`, which was
   already the project root. Fixed same session.
7. **Pyth Network claim didn't hold up** — a pasted "zero-key real-time data
   sources" list described Pyth's Hermes API as "100% free public," but its
   actual price-read endpoint (`/v2/updates/price/latest`) returned `401
   Unauthorized` even with the correct feed ID (the pasted ID was also
   wrong — verified the real one via `/v2/price_feeds`). Switched to
   Binance's PAXG/USDT ticker instead, confirmed genuinely free.

---

## 5. Data sources

- **Real MT5 XAU/USD H1 data**: `D:\Desktop\XAUUSD_H1_202306080100_202611061000.csv`
  — 20,063 bars, June 2023–Nov 2026, exported from a free MT5 demo account.
  Used for the London breakout model (hourly resolution needed).
- **`alpha_xauusd_daily.csv`** — daily OHLC, 2008–2026 (~5,025 rows, 4,836
  after weekend filtering), refreshed via `refetch_xauusd_daily.py`. Used
  for price direction, volatility regime, and SVR models.
- **`alpha_macro_data.csv`** — DXY, 10Y yield, VIX, refreshed via
  `fetch_macro_proper.py` (now dynamic end-date).
- **`gld_price_data.csv`** — the Kaggle "Gold Price Data" dataset
  (SPX/GLD/USO/SLV/EUR-USD, 2008-01-02 to 2018-05-16, 2,290 rows) — used
  only for the RandomForestRegressor / SVC exploratory exercises in
  Section 1, not part of the live system.
- **Twelve Data API** — still used for the London breakout model's live
  hourly fetch (`TWELVEDATA_API_KEY`), and previously for live ticks
  (replaced by Binance for ticks specifically, see Section 3).
- **Binance public REST API** — `api.binance.com/api/v3/ticker/price`,
  symbol `PAXGUSDT`. No key required.

---

## 6. Key files map

```
ALPHA_TRADE/
├── alphatrade_backend/
│   ├── math_engine.py                  # all model inference functions
│   ├── live_dual_signal_report.py      # assembles the full live report
│   ├── live_price_feed.py              # Binance PAXG live tick (was Twelve Data)
│   ├── volatility_monitor.py           # live self-tracking, volatility model
│   ├── svr_monitor.py                  # live self-tracking, SVR model (new)
│   ├── signal_monitor.py               # live self-tracking, price model (pre-existing)
│   ├── main.py                         # FastAPI app + endpoints
│   └── audit_log.db                    # sqlite: all prediction logs incl. monitors
├── alphatrade_frontend/
│   ├── app/dashboard/page.tsx
│   ├── components/dashboard/sentiment-card.tsx
│   ├── components/dashboard/live-price-card.tsx   # new
│   └── components/layout/navbar.tsx
├── train_final_london_breakout_model.py
├── train_final_svr_model.py             # trains alphatrade_svr_next_return_*.pkl
├── xauusd_svr_replication.py            # the honest SVR test (full-history + post-COVID)
├── gld_rf_regression.py                 # same-day RF exercise (R²=0.989, not a forecast)
├── gld_svr_direction_forecast.py        # lagged SVC direction test (-2.2pp)
├── alpha_xauusd_daily.csv
├── alpha_macro_data.csv
└── gld_price_data.csv
```

---

## 7. What to say in the FYP report (suggested framing)

- **Thesis**: short-horizon gold price *direction* is not reliably
  predictable from price/technical/macro features alone across a wide range
  of model families (tree ensembles, kernel methods, recurrent deep
  learning), when evaluated honestly with walk-forward validation and naive
  baselines. This is a genuine, repeatedly-replicated negative result, not a
  failure of implementation.
- **Contribution**: the volatility-regime classifier reframes the problem
  (predict magnitude of movement, not direction) and achieves a real,
  statistically significant edge (69.1%, p<0.00002) — this is the project's
  strongest result and the one worth leading with.
  The London breakout session-timing filter is a secondary, weaker-but-real
  result (58.8%, p=0.050).
  The SVR-RBF replication of a published paper's methodology is a good case
  study in reproducibility: the same tuned setup did *not* replicate on this
  project's real data, which itself is a useful, reportable finding about
  how fragile these published results can be to dataset/period choice.
- **Rigor as a contribution in itself**: Section 4's bug list is worth a
  paragraph — leakage bugs (DPO, breakout entry price), data-hygiene bugs
  (weekend rows, stale macro data), and a staleness bug caught via live
  production monitoring (13/13 identical predictions) are exactly the kind
  of failure modes the literature on financial ML warns about, and this
  project found and fixed real instances of each.
