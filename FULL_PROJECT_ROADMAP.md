# AlphaTrade — Complete Project Roadmap (Start to Finish)

_A ground-up plan as if beginning from zero, with testing/verification built into every phase, not bolted on at the end._

---

## Phase 0 — Planning & Requirements
**Deliverable**: a written problem statement, scope, and epic list.

- Define the core problem precisely: "Reaction Gap" — humans react too slowly to protect savings from PKR devaluation.
- Define scope honestly upfront: single asset (gold), research prototype (not licensed financial advice), Devnet not mainnet, human-in-the-loop not autonomous.
- Write the 12 epics / user stories / acceptance criteria (already exists in your report — keep this).
- **Verification**: can you explain the whole system in 3 sentences to someone with no background? If not, scope is still too vague.

---

## Phase 1 — Data Collection & Preparation
**Deliverable**: clean, honestly-labeled datasets, ready for training.

### 1.1 Price data
- Fetch real historical gold OHLCV data (yfinance `GC=F` or similar), full available history.
- **Verification**: check for gaps, verify date range matches expectations, spot-check a few known historical price points against public sources.

### 1.2 News/sentiment data
- Source a real, credible, human-annotated sentiment dataset if one exists for your asset (e.g., Sinha-Khandait for gold) — don't invent your own labels from scratch if a trustworthy one exists.
- Supplement with your own scraped headlines only where needed, labeled via **real price outcomes** (next-day movement, not same-day — same-day risks leakage since headlines often describe that day's move directly).
- **Critical rule learned the hard way**: never label data via simple keyword-matching ("if headline contains 'fell', label SELL") — this produces a model that pattern-matches words instead of reasoning. Always ground labels in either real human annotation or real measured outcomes.
- **Verification**: manually spot-check 20-30 random labeled rows — do the labels actually make sense given the headline? Check class balance (is one label wildly overrepresented?).

### 1.3 Scope inputs correctly
- Only include inputs that actually causally relate to the target asset (e.g., DXY/rates/inflation for gold — not an unrelated country's currency, which was a real mistake caught and fixed this project).
- **Verification**: for each input feature, can you explain in one sentence why it should affect the target? If not, cut it.

### 1.4 Train/test split — do this BEFORE any training
- Split off a genuine held-out test set (~15%), stratified by class, **before** touching model training.
- Never let the model see the test set during training, ever, under any circumstance.
- **Verification**: confirm zero overlap between train and test files (row-level check).

---

## Phase 2 — Sentiment Model Development
**Deliverable**: a fine-tuned classifier with a real, honest accuracy number.

- Choose a legitimate base model (a modern open-weight LLM, e.g., Llama-3-8B-Instruct) — name it accurately in documentation (don't claim to use a specific named model, like FinGPT, unless you actually loaded that model's weights).
- Fine-tune via LoRA/PEFT — efficient, doesn't require full-model retraining, doesn't risk catastrophic forgetting.
- **Critical design decision**: scope the model to ONE job. Don't ask an LLM to both interpret news AND predict price movement in one step — that's two different skills and produces a much harder, poorly-learnable task. Sentiment classification (positive/negative/neutral) is what LLMs are actually good at; leave price prediction to a separate, purpose-built model.
- **Verification** (in order, don't skip steps):
  1. Sanity-check on 2-3 hand-picked, obvious examples.
  2. Run the full held-out test set, get a real accuracy number.
  3. Check the confusion matrix — verify the model isn't collapsing to one class (a balanced test set makes this mathematically checkable: accuracy near the random baseline = red flag).
  4. Test on genuinely new, live, current headlines the model has never seen (not from any dataset) — including at least one that doesn't mention the asset by name, to check it's reasoning about context, not keyword-matching.
  5. Only after all of this, trust the model.

---

## Phase 3 — Price Forecasting Model Development
**Deliverable**: a trained numerical model with a real, honest error metric.

- Build technical indicator features from OHLCV data (moving averages, RSI, MACD, Bollinger Bands, etc.) — a broad, standard indicator set.
- Choose a sequence model suited to time-series (e.g., Bidirectional LSTM) over a rolling window (e.g., 60 days).
- Scale features (e.g., MinMaxScaler) — **but understand this scaler will not generalize to values outside its fitted range**. Document this as a known limitation, and add a defensive clip/warning check at inference time so it fails loudly (a log warning) rather than silently producing distorted predictions if the asset hits a new all-time high/low beyond training range.
- **Verification**:
  1. Check the training loss curve actually converges (not still dropping sharply, not flat from step 1).
  2. Hold out a time-based test period if possible (train on earlier years, test on later ones) to avoid lookahead bias — this is more rigorous than a random split for time-series data.
  3. Test live inference against real, current data and sanity-check the output magnitude (is a predicted 40% overnight move plausible? No — that's a bug, not a real signal).

---

## Phase 4 — Fusion & Decision Logic
**Deliverable**: a documented, explainable rule combining both models into one decision.

- Design an explicit, simple rule: both models agree → confident action; one signal is neutral/uncertain → defer to the other; models disagree → default to the safe option (HOLD) pending human review.
- Generate genuine plain-English reasoning for every decision — don't just show raw numbers.
- **Critical rule learned the hard way**: if you use keyword/regex-based logic anywhere (e.g., to describe *why* a decision was made), test it against multiple real phrasing variations before trusting it — regex is very easy to get subtly, confidently wrong (a real bug was caught this way: describing a weakening currency as "strengthening").
- Log every decision to a real, persistent, queryable database — not just console output.
- **Verification**:
  1. Run several test cases by hand (agree, neutral, conflict) and manually check the output makes sense.
  2. Specifically test edge cases: ambiguous headlines, headlines with no clear asset mention, headlines with mixed/conflicting signals.
  3. Check the database is actually persisting records correctly across restarts.

---

## Phase 5 — Backtesting
**Deliverable**: real historical performance numbers, not assumptions.

- Simulate following the fusion engine's decisions day-by-day over historical data.
- Track a simulated portfolio; compute total return, Sharpe ratio, max drawdown.
- Compare against a simple buy-and-hold benchmark — if you don't beat this, that's an honest, important finding, not a failure to hide.
- **Verification**:
  1. Sanity-check the simulation logic on a tiny, hand-traceable example (e.g., 5 days) before trusting a multi-year run.
  2. Disclose any lookahead-bias risk honestly (e.g., if the forecasting model was trained on the same historical period being backtested).

---

## Phase 6 — Backend Development
**Deliverable**: a real API serving real decisions, not placeholder logic.

- Build REST/WebSocket endpoints wrapping the fusion engine.
- Add authentication (JWT), and protect sensitive endpoints (return 401 when unauthenticated — verify this explicitly, don't assume).
- Add a background scheduler for continuous monitoring, with deduplication (don't reprocess the same headline twice) and error handling per data source (one broken feed shouldn't crash the whole loop).
- **Verification**:
  1. Test every endpoint manually (curl/Postman) before connecting a frontend.
  2. Test the unauthenticated-request case explicitly.
  3. Let the scheduler run for an extended period and confirm it doesn't crash, leak memory, or duplicate work.

---

## Phase 7 — Frontend Development
**Deliverable**: a real trading-app UI connected to real data.

- Real-time candlestick charts (a proven charting library, not custom-built), wired to real OHLCV data.
- Live decision feed, trade approval flow, portfolio view — matching standard trading dashboard patterns (holdings table with P&L, watchlist, risk metrics).
- WebSocket connection for live updates, not manual refresh.
- **Verification**:
  1. Confirm every visible number traces back to a real backend value — audit each component for leftover mock/placeholder data.
  2. Test with a slow/interrupted network connection — does the UI show loading states and handle errors gracefully, or does it break silently?
  3. Full manual click-through of the entire user flow (view signal → approve → see result) before considering it done.

---

## Phase 8 — Blockchain Integration (Devnet)
**Deliverable**: real, working transaction settlement — on a test network, not real funds.

- Non-custodial wallet connect (e.g., Phantom) — user signs their own transactions, backend never holds private keys (for the human-approved flow).
- Real Devnet swap/transfer execution behind the approval gate.
- Add basic risk limits (max trade size, daily cap) before any execution logic goes live, even on Devnet.
- **Verification**:
  1. Test the full approve → sign → settle flow multiple times, including intentionally rejecting a proposal to confirm nothing executes without approval.
  2. Verify the on-chain transaction hash is real and traceable on a Devnet block explorer.

---

## Phase 9 — Security & Risk Review
**Deliverable**: a documented, honest account of what's protected and what isn't.

- Audit all code for hardcoded secrets — move everything to environment variables.
- Document known limitations explicitly: no professional smart-contract audit, no regulatory licensing, free/unlicensed data sources rather than institutional feeds.
- **Verification**: search the entire codebase for API keys, passwords, or secrets before any commit/share; confirm `.gitignore` actually excludes `.env` and other sensitive files.

---

## Phase 10 — Deployment & Live Operation
**Deliverable**: a system that runs reliably outside your own laptop.

- Containerize the backend; deploy frontend and backend to real hosting (not tied to your local machine or a temporary tunnel).
- Set up model hosting that survives restarts (a proper hosted endpoint, not a notebook session).
- **Verification**: from a completely different device/network, confirm the full app loads and works end-to-end.

---

## Phase 11 — Documentation & Defense Preparation
**Deliverable**: a report and demo that accurately reflect what was actually built.

- Ensure every claim in the written report matches the real, verified system — correct any outdated or aspirational claims made early in planning that didn't end up matching the final implementation.
- Write an explicit "Limitations and Future Work" section — this reads as maturity, not weakness.
- Prepare backup materials (pre-verified test examples, a screen recording) in case live demo conditions fail.
- **Verification**: have someone unfamiliar with the project read the report and try to poke holes in it — every claim should survive scrutiny.

---

## The single most important cross-cutting rule
**Test and verify at the end of every phase, not just at the end of the project.** Every serious bug this kind of project tends to hit — bad labels, broken architecture choices, silent data drift, regex mistakes, fake confidence numbers — is far cheaper to catch immediately after building the piece that caused it than after everything downstream has been built on top of the mistake.
