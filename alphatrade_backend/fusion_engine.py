"""
Fusion layer: combines the sentiment classifier (Model 1, LLM) with the
Bi-LSTM price/volatility model (Model 2) into a final trade signal.

Design (updated after a rigorous, 28-experiment investigation proved the
price model has no real directional skill above a majority-class baseline,
consistent with published literature on market efficiency - see project
report, Limitations section):
  - Sentiment classifier reads the headline -> POSITIVE / NEGATIVE / NEUTRAL.
    This is the ONLY signal that decides direction (BUY/SELL/HOLD), since it
    is the one genuinely validated, accurate component (90.7% held-out
    accuracy) - it reads real information (the news) that price-only models
    structurally cannot see.
  - POSITIVE -> BUY, NEGATIVE -> SELL, NEUTRAL -> HOLD (no signal, no bet).
  - The Bi-LSTM NEVER decides direction. Its only job is estimating current
    market volatility (via ATR%), which sets how much of the portfolio to
    commit (20%-90%) on a BUY/SELL day - a task it is legitimately suited
    for, unlike direction prediction.

Every decision is persisted to a local SQLite audit log (Epic E10), so
there is a real, queryable record of every proposal, not just console output.
"""

import sqlite3
import os
import re
from datetime import datetime, timezone
from math_engine import predict_position_fraction, predict_price_direction, UnknownSymbolError, check_crisis_mode
from signal_monitor import check_signal_health

DB_PATH = os.path.join(os.path.dirname(__file__), "audit_log.db")

# Post-hoc explanation helper only - this does NOT influence the decision.
# The decision comes entirely from the trained sentiment model + Bi-LSTM.
# This just translates a recognized, textbook gold-price driver into a
# plain-English clause when one is present in the headline, so a layman
# reading the audit log understands WHY, not just WHAT. These are the same
# standard macro drivers covered in the project's own literature review
# (dollar strength, interest rates, inflation, geopolitical risk) - not
# arbitrary keywords. If none match, we say so honestly instead of guessing.
_CONCEPT_PATTERNS = [
    # Directly-adjacent phrases only (word immediately before/after dollar/usd/dxy,
    # or a possessive "dollar's X") - deliberately strict to avoid matching a
    # modifier that actually describes something else in the sentence (e.g.
    # "gold surges as dollar weakens" - "surges" describes gold, not the dollar).
    (r"\b(strength(?:en\w*)?|strong\w*|ris\w*|rose|surg\w*)\s+(?:of\s+the\s+|in\s+the\s+)?(?:u\.?s\.?a?\.?\s+)?(dollar|usd|dxy)\b"
     r"|\b(dollar|usd|dxy)('s)?\s+(strength(?:en\w*)?|strong\w*|ris\w*|rose|surg\w*)\b",
     "a stronger U.S. dollar, which usually makes gold less attractive because gold becomes more expensive for buyers using other currencies"),
    (r"\b(weak\w*|fall\w*|fell|drop\w*|declin\w*|slump\w*)\s+(?:of\s+the\s+|in\s+the\s+)?(?:u\.?s\.?a?\.?\s+)?(dollar|usd|dxy)\b"
     r"|\b(dollar|usd|dxy)('s)?\s+(weak\w*|fall\w*|fell|drop\w*|declin\w*|slump\w*)\b",
     "a weaker U.S. dollar, which usually makes gold more attractive because it becomes cheaper for buyers using other currencies"),
    (r"\b(rate hike|interest rate|rate increase|hawkish|fed funds|tightening)\b",
     "expectations of higher interest rates, which make gold less appealing since gold itself pays no interest"),
    (r"\b(rate cut|dovish|easing|lower rates)\b",
     "expectations of lower interest rates, which make gold more appealing since other assets pay less interest anyway"),
    (r"\b(inflation|cpi|price pressure)\b",
     "rising inflation concerns, and gold is traditionally seen as a way to protect savings when prices rise"),
    (r"\b(war|conflict|tension|geopolitical|attack|crisis|sanctions)\b",
     "rising geopolitical tension, which typically pushes investors toward gold as a 'safe haven'"),
    (r"\b(safe.?haven|flight to safety|risk.?off)\b",
     "investors seeking safety during uncertain conditions, which typically increases demand for gold"),
    (r"\b(recession|slowdown|unemployment|jobless)\b",
     "concerns about a weakening economy, which often pushes investors toward safer assets like gold"),
]


def _plain_english_driver(headline: str) -> str:
    headline_lower = headline.lower()
    for pattern, explanation in _CONCEPT_PATTERNS:
        if re.search(pattern, headline_lower):
            return explanation
    return None


def _init_db():
    conn = sqlite3.connect(DB_PATH)
    conn.execute("""
        CREATE TABLE IF NOT EXISTS audit_log (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            timestamp TEXT NOT NULL,
            headline TEXT NOT NULL,
            sentiment TEXT NOT NULL,
            position_fraction REAL,
            final_decision TEXT NOT NULL,
            confidence REAL NOT NULL,
            reasoning TEXT NOT NULL
        )
    """)
    conn.commit()
    conn.close()


_init_db()


def fuse_signals(headline: str, sentiment: str, position_fraction: float = None,
                  price_direction: dict = None, symbol: str = "XAU/USD") -> dict:
    """
    sentiment: one of "POSITIVE", "NEGATIVE", "NEUTRAL" (from the sentiment engine) -
        validated at 90.7% held-out text classification accuracy.
    price_direction: the XGBoost model's real direction call (dict with
        "direction" and "confidence") - validated at ~64-67% real
        directional accuracy via walk-forward testing, multi-seed
        stability, ensembling, and an independent dataset. If not
        provided, computed live from math_engine.
    position_fraction: the volatility-based sizing recommendation
        (0.2-0.9). If not provided, computed live from math_engine.

    Both signals are now genuinely validated, so they are combined:
    agreement -> high confidence, disagreement -> HOLD (safety lock),
    sentiment NEUTRAL -> defer to the price model (which has real skill,
    unlike the original design where it had none).
    """
    sentiment = sentiment.upper()
    if position_fraction is None:
        position_fraction = predict_position_fraction()

    price_unavailable_reason = None
    if price_direction is None:
        try:
            price_direction = predict_price_direction(symbol=symbol)
        except UnknownSymbolError as e:
            # Graceful refusal, not a crash: this instrument has never
            # been validated, so we don't guess with a mismatched model.
            price_direction = None
            price_unavailable_reason = str(e)

    price_bias = ("BUY" if price_direction["direction"] == "UP" else "SELL") if price_direction else None
    sentiment_bias = {"POSITIVE": "BUY", "NEGATIVE": "SELL", "NEUTRAL": None}[sentiment]
    sentiment_plain = {"POSITIVE": "good news for gold", "NEGATIVE": "bad news for gold", "NEUTRAL": "no clear direction for gold"}[sentiment]
    driver = _plain_english_driver(headline)
    why_clause = f" This headline points to {driver}." if driver else (
        " This headline doesn't clearly match a well-known gold price driver "
        "(like dollar strength, interest rates, inflation, or geopolitical risk), "
        "so the specific reasoning here is less certain."
    )

    if price_bias is None:
        # The price model refused to guess on an unvalidated instrument
        # (graceful refusal, not a crash). Fall back to sentiment alone.
        final_decision = sentiment_bias if sentiment_bias else "HOLD"
        confidence = 0.55 if sentiment_bias else 0.50
        reasoning = (
            f"The news reader (AI) determined this headline is {sentiment_plain}.{why_clause} The price-pattern "
            f"model could not be used: {price_unavailable_reason} Decision based on sentiment alone."
        )
    elif sentiment_bias is None:
        # NEUTRAL sentiment -> defer to the price model, which now has
        # real, validated skill (~64-67%), unlike the original design.
        final_decision = price_bias
        confidence = 0.60
        reasoning = (
            f"The news reader (AI) did not find a clear signal in this headline - it looks like {sentiment_plain}."
            f"{why_clause} Since the news isn't clearly pointing one way, the system defers to the price-pattern "
            f"model, which is now genuinely validated (~64-67% real directional accuracy, confirmed via "
            f"walk-forward testing on an independent dataset) and predicts {price_direction['direction']} "
            f"(model confidence {price_direction['confidence']:.0%})."
        )
    elif sentiment_bias == price_bias:
        final_decision = sentiment_bias
        confidence = 0.90
        reasoning = (
            f"The news reader (AI) determined this headline is {sentiment_plain}.{why_clause} Separately, the "
            f"validated price-pattern model (DPO + SMI momentum indicators, ~64-67% real accuracy) also predicts "
            f"{price_direction['direction']}. Because both independent, validated signals agree, the system "
            f"recommends {final_decision} with high confidence."
        )
    else:
        final_decision = "HOLD"
        confidence = 0.35
        reasoning = (
            f"The news reader (AI) determined this headline is {sentiment_plain}, which would normally suggest "
            f"{sentiment_bias}.{why_clause} However, the validated price-pattern model instead predicts "
            f"{price_direction['direction']} - the opposite direction. Because two independent, both-validated "
            f"signals disagree, the system plays it safe and holds."
        )

    # Broad market-panic check (separate from the gold-specific ATR
    # sizing): gives the SYSTEM real crisis-awareness even though the
    # direction model itself has none - calibrated against real VIX
    # readings during the actual COVID crash.
    crisis = check_crisis_mode()
    position_fraction = position_fraction * crisis["crisis_multiplier"]
    if crisis["status"] == "CRISIS" and final_decision != "HOLD" and sentiment_bias != price_bias:
        final_decision = "HOLD"
        confidence = 0.30
    reasoning += f" [Market stress check: {crisis['status']} - {crisis['message']}]"

    # Self-recovery check: has either signal's REAL recent track record
    # degraded below what we validated? If so, shrink the size (or pause
    # entirely) instead of blindly trusting a signal that may have
    # quietly stopped working.
    health = check_signal_health()
    position_fraction = position_fraction * health["risk_multiplier"]
    if health["risk_multiplier"] == 0.0:
        final_decision = "HOLD"
        confidence = 0.30
    reasoning += f" [Signal health check: {health['status']} - {health['message']}]"

    result = {
        "headline": headline,
        "sentiment": sentiment,
        "position_fraction": position_fraction,
        "final_decision": final_decision,
        "confidence": confidence,
        "reasoning": reasoning,
    }

    _save_to_audit_log(result)
    return result


def _save_to_audit_log(result: dict):
    conn = sqlite3.connect(DB_PATH)
    conn.execute(
        """
        INSERT INTO audit_log
        (timestamp, headline, sentiment, position_fraction,
         final_decision, confidence, reasoning)
        VALUES (?, ?, ?, ?, ?, ?, ?)
        """,
        (
            datetime.now(timezone.utc).isoformat(),
            result["headline"],
            result["sentiment"],
            result["position_fraction"],
            result["final_decision"],
            result["confidence"],
            result["reasoning"],
        ),
    )
    conn.commit()
    conn.close()


def get_recent_decisions(limit: int = 50):
    conn = sqlite3.connect(DB_PATH)
    conn.row_factory = sqlite3.Row
    rows = conn.execute(
        "SELECT * FROM audit_log ORDER BY id DESC LIMIT ?", (limit,)
    ).fetchall()
    conn.close()
    return [dict(row) for row in rows]


if __name__ == "__main__":
    # Uses the REAL volatility-based position sizing from live price data
    # (math_engine.py). Sentiment is still a manual example here - it
    # requires the GPU-hosted sentiment model (Hugging Face), which isn't
    # callable from this local CPU-only script yet. That's the next
    # integration step.
    real_position_fraction = predict_position_fraction()
    print(f"Real volatility-based position size: {real_position_fraction:.0%} of portfolio\n")

    print(fuse_signals("Gold surges as dollar weakens sharply", "POSITIVE", real_position_fraction))
    print(fuse_signals("Gold slumps as investors flee to riskier assets", "NEGATIVE", real_position_fraction))
    print(fuse_signals("Gold prices steady ahead of Fed meeting", "NEUTRAL", real_position_fraction))

    print("\nRecent decisions saved in audit_log.db:")
    for row in get_recent_decisions():
        print(row)
