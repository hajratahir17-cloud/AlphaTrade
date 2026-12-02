"""
Manual testing workflow (Option 2), until a hosted sentiment endpoint exists.

Usage:
  1. Run a headline through the sentiment model on Kaggle (predict() function).
  2. Come back here, run this script, and type in the headline + the
     sentiment result you got.
  3. This calls the REAL Bi-LSTM (local, live price data) and the fusion
     engine, and saves the result to the real audit_log.db - the only
     manual part is the sentiment lookup itself.
"""

from fusion_engine import fuse_signals
from math_engine import predict_next_day_change


def main():
    print("=== AlphaTrade Manual Fusion Test ===\n")
    headline = input("Paste the headline you tested on Kaggle: ").strip()
    sentiment = input("What did the sentiment model say? (POSITIVE/NEGATIVE/NEUTRAL): ").strip().upper()

    while sentiment not in ("POSITIVE", "NEGATIVE", "NEUTRAL"):
        sentiment = input("Please type exactly one of POSITIVE, NEGATIVE, or NEUTRAL: ").strip().upper()

    print("\nFetching real Bi-LSTM prediction from live price data...")
    math_change = predict_next_day_change()
    print(f"Bi-LSTM predicted next-day change: {math_change:+.4%}\n")

    result = fuse_signals(headline, sentiment, math_change)

    print("=== FUSION RESULT ===")
    print(f"Headline:        {result['headline']}")
    print(f"Sentiment:       {result['sentiment']}")
    print(f"Math direction:  {result['math_direction']} ({result['math_predicted_pct_change']:+.4%})")
    print(f"FINAL DECISION:  {result['final_decision']}")
    print(f"Confidence:      {result['confidence']:.0%}")
    print(f"Reasoning:       {result['reasoning']}")
    print("\n(Saved to audit_log.db)")


if __name__ == "__main__":
    main()
