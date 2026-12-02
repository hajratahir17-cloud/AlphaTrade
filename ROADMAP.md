# AlphaTrade — Project Roadmap

_Last updated: 2026-09-02_

## Current State — What's Actually Built and Verified

### ✅ AI Engine (real, tested, working)
- **Sentiment model**: Llama-3-8B, LoRA fine-tuned, trained on real human-annotated data (Sinha-Khandait dataset). Achieves **90.70% accuracy** on a held-out test set (1,054 unseen headlines). Verified on live, real, current headlines pulled independently — including a headline that never mentions "gold" at all (tests real macro reasoning, not keyword matching). Hosted on Hugging Face Hub (`Hajratahir/alphatrade-sentiment-final`).
- **Bi-LSTM**: trained on 30 real technical indicators from real gold price history (2017–2026). Runs locally on CPU, no GPU required. Has a defensive safety check that clips/warns if live data drifts outside the range the model was trained on (protects against silent bad predictions if gold sets a new all-time high).
- **Fusion engine** (`fusion_engine.py`): rule-based decision layer — both signals agree → confident BUY/SELL; sentiment neutral → defer to math; signals conflict → HOLD (safety lock, matches the project's own HITL design). Generates genuine plain-English reasoning (a real bug was found and fixed here — a regex mismatch that described a weakening dollar as "strengthening"). Every decision is persisted to a real SQLite audit log (`audit_log.db`).

### ✅ Engineering hygiene
- Removed a hardcoded, exposed Tiingo API key; moved secrets to `.env` (git-ignored).
- Cleaned ~21 dead/superseded files from earlier failed pipeline attempts.
- Corrected a real data-labeling bug (keyword-based mislabeling, replaced with real price-outcome and human-annotated labels).
- Corrected a real architecture mistake (the LLM was originally asked to predict price directly — a much harder task that scored near-random; pivoted to sentiment-only classification, matching published FinBERT-style research, which is what got accuracy from ~38% to 90.70%).

### ❌ Tried and honestly rejected (documented, not hidden)
- **Reasoning-augmented sentiment model**: retrained the LLM to explain itself — accuracy dropped to 77.78% (smaller dataset, harder task). Decision: don't use it; rely on the fusion engine's rule-based explanation layer instead, which is accurate and doesn't cost classifier performance.
- **RL trading agent**: rejected as infeasible given timeline — RL-for-trading is a notoriously hard, overfitting-prone research area even for experts.
- **Full autonomy (no human approval)**: rejected for now — no completed backtest, no security audit, no risk limits yet; premature given current validation level.
- **Multi-agent debate framework** (Bull/Bear/Risk Manager/Trader personas): investigated real published research (TradingAgents, FinCom), but concluded that without genuinely different data feeding each persona, it's the same model debating itself on identical facts — theater, not real reasoning. Not built.

### ❌ Not yet built
- Backtest with real performance metrics
- Research Agent tools (portfolio/volatility/cross-asset/calendar checks + conditional web search)
- FastAPI backend wired to the real fusion engine (currently still has placeholder/broken logic)
- Frontend connected to real data (currently 100% mock data)
- Any blockchain execution (Devnet or mainnet)

---

## Phase 1 — Backtest (highest priority, do first)
**Goal**: prove (or honestly disprove) that the system's decisions would have been profitable historically.

- Simulate the fusion engine's decisions day-by-day over real historical price + headline data (`alpha_gold_prices_full.csv`, existing headline datasets).
- Track a simulated portfolio: BUY converts paper-cash to paper-gold, SELL reverses, HOLD does nothing.
- Compute real metrics: total return %, Sharpe ratio, max drawdown, compared against a buy-and-hold benchmark.
- **Known caveat to disclose honestly**: the Bi-LSTM was trained on the full historical range without a time-based holdout, so backtesting over those same dates has some lookahead bias. Mitigate by focusing the backtest window on the most recent months, and state this limitation explicitly in the report.

## Phase 2 — Research Agent tools
**Goal**: give the decision engine access to genuinely new information, not just re-processing the same three facts.

- **Cheap, deterministic tools (pure Python, no LLM, build first)**:
  - `check_portfolio_exposure()` — current holdings
  - `check_market_volatility()` — real calculation from existing price data
  - `check_cross_asset_signals()` — current DXY/oil levels
  - `check_economic_calendar()` — is a Fed meeting/CPI release imminent?
  - `check_historical_patterns()` — query `audit_log.db` for similar past headlines
- **Conditional, expensive tool**:
  - `web_search(query)` — only triggered when sentiment/math disagree or confidence is low (Python decides this deterministically, not the LLM freely guessing — more reliable given this model's demonstrated formatting fragility)
- **Integration**: all gathered context feeds into one single, reliable LLM reasoning call — not a freely-orchestrating multi-step agent loop, which would be more fragile with an 8B model.
- **Validation step**: test on real ambiguous headlines, compare decisions with vs. without the new context, before trusting it in production.
- **Naming for the report**: "AlphaTrade Research Agent" — accurate, not oversold. This is one internal decision-making component, not the product itself.

## Phase 3 — Backend integration
- Replace `alphatrade_backend/main.py`'s placeholder `/v1/predict` logic with real calls to `fusion_engine.py` + `math_engine.py`.
- Add JWT authentication (Epic E11).
- Add a background scheduler (APScheduler) for continuous headline monitoring (polling every 10–15 minutes).
- Add a "pending proposals" table (pending/approved/rejected/executed) for the HITL flow.

## Phase 4 — Frontend integration
- Connect the existing Next.js dashboard to the real backend (replace all mock data — currently `price-chart.tsx`, `sentiment-card.tsx`, `portfolio-card.tsx` etc. show static data).
- Real-time updates via WebSocket (FastAPI supports this natively).
- Wire the existing "Trade Approval Required" modal to real pending decisions.
- Reference industry-standard trading dashboard elements: order entry, holdings table with cost basis/P&L, watchlist panel, risk analytics (Sharpe/VaR display using Phase 1's backtest output).

## Phase 5 — Blockchain (Devnet only, not mainnet)
- Phantom wallet connect (`@solana/wallet-adapter`).
- Real Devnet transaction execution, gated behind human approval (HITL).
- Position sizing / risk limits before any execution logic (max trade size, daily trade cap).

## Phase 6 — Report and defense preparation
- Correct inaccurate claims in the existing report (drop "FinGPT" naming — the model is a Llama-3-8B LoRA fine-tune; correct data source list — Tiingo/FRED were largely replaced by yfinance/feedparser/Kaggle archives in practice).
- Add an explicit "Limitations and Future Work" section: free/unlicensed data sources (not institutional feeds), Devnet not mainnet, no SECP licensing (out of scope for a research prototype), Bi-LSTM backtest lookahead caveat, reasoning-model accuracy tradeoff finding.
- Prepare 3–4 verified live-headline test examples (already have several from this session) as a backup in case live internet/Kaggle access fails during the defense.
- Record a backup screen-recording of the full pipeline working, in case of live demo failure.

---

## Explicitly Out of Scope (documented, not silently ignored)
- Real trading with real capital (regulatory risk — SECP licensing required for real advisory services in Pakistan; not pursued for this academic prototype).
- RL-based autonomous trading agent (infeasible given timeline; real research area even for experts).
- Multi-asset support (e.g., silver) — same architecture could extend to it, but requires a comparable labeled dataset that doesn't currently exist; deferred.
- Full production-grade compliance (KYC/AML, PCI DSS) — appropriate for a real product, out of scope for a research prototype.

---

## Sources referenced during roadmap research
- [FinBERT-LSTM: Predicting Stock Prices with News Sentiment](https://arxiv.org/pdf/2211.07392)
- [TradingAgents: Multi-Agents LLM Financial Trading Framework](https://arxiv.org/abs/2412.20138)
- [Stock Trading App Development Guide 2026](https://riseuplabs.com/stock-trading-app-development-guide/)
- [Features Every Modern Trading App Needs in 2026](https://openwebsolutions.in/blog/features-every-modern-trading-app-needs/)
- [Pakistan Fintech Regulations Guide (SBP & SECP)](https://digitalpakistan.pk/pakistan-fintech-regulations-guide-what-startups-need-to-know-sbp-secp/)
