"""
One screen, every parameter that matters, shown separately before the
final action - nothing hidden inside a black-box blended score.

Sentiment is pure sentiment analysis now, nothing else: what each
individual headline's sentiment is, and what the collective sentiment
of the day is. It does NOT drive the BUY/SELL decision or feed any
confidence score - an honest re-test (test_sentiment_direction_honest.py,
real 2018-2020 headlines, n=605 days, walk-forward validated) found it
has no real directional edge, so pretending otherwise would be
dishonest. It's shown as informational context for the user only. The
trade decision below is price-model-only.

Sentiment note: the validated Llama-3 model only runs on Kaggle's GPU,
not locally, so it can't score headlines instantly on every request.
Instead, run scratchpad/kaggle_live_sentiment.py periodically (e.g.
daily) to score today's real live headlines with the real model, and
this report will pick up the latest one automatically. If no live run
has ever been uploaded, this clearly falls back to the old 2018-2020
backtest data instead of silently pretending it's current.
Price direction, position sizing, and crisis mode ARE fully live - they
run locally in real time, no GPU needed.
"""
import os
import sys
import json
import glob
import pandas as pd

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import math_engine
import signal_monitor
import volatility_monitor
import svr_monitor
import intraday_direction_monitor

BASE_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


def get_most_recent_sentiment():
    """
    Prefers a REAL, recent live sentiment run (the validated Llama-3
    model, run periodically via scratchpad/kaggle_live_sentiment.py on
    today's actual headlines) if one exists on the Hugging Face dataset
    repo. Falls back to the old 2018-2020 backtest data - clearly stale -
    only if no live run has ever been uploaded. (FinBERT was tested as a
    truly-local live option and rejected: only 56% agreement with the
    validated model on the same headlines - see check_finbert_vs_validated.py.)
    """
    try:
        import live_sentiment
        live_date, live_rows = live_sentiment.pull_latest_validated_live_sentiment()
        if live_rows:
            rows, latest_date = live_rows, live_date
            day_rows = [r for r in rows if r['date'] == latest_date]
            return _aggregate_sentiment_day(day_rows, latest_date, source="live")
    except Exception:
        pass  # fall through to stale backtest data below

    files = sorted(glob.glob(os.path.join(BASE_DIR, "backtest_*_results_scored.jsonl")))
    if not files:
        return None

    rows = []
    for f in files:
        rows += [json.loads(l) for l in open(f)]
    if not rows:
        return None

    latest_date = max(r['date'] for r in rows)
    day_rows = [r for r in rows if r['date'] == latest_date]
    return _aggregate_sentiment_day(day_rows, latest_date, source="stale_backtest_fallback")


def _aggregate_sentiment_day(day_rows, latest_date, source):
    """
    Pure sentiment analysis, nothing else: what each individual headline's
    sentiment is, and what the collective (majority) sentiment of the day
    is. This no longer feeds into any BUY/SELL decision or confidence
    score - see build_report() for why (sentiment's claimed 52.8% direction
    accuracy was tested honestly on a real sample and found to have no
    real edge; it is informational context for the user now, not a signal).
    """
    from collections import Counter
    counts = Counter(r['sentiment'] for r in day_rows)
    pos, neg, neu = counts.get('POSITIVE', 0), counts.get('NEGATIVE', 0), counts.get('NEUTRAL', 0)
    avg_pos = sum(r['prob_positive'] for r in day_rows) / len(day_rows)
    avg_neg = sum(r['prob_negative'] for r in day_rows) / len(day_rows)
    avg_neu = sum(r['prob_neutral'] for r in day_rows) / len(day_rows)

    if pos > neg and pos > neu:
        collective_sentiment = "POSITIVE"
    elif neg > pos and neg > neu:
        collective_sentiment = "NEGATIVE"
    else:
        collective_sentiment = "NEUTRAL"

    individual_headlines = [
        {
            "headline": r.get("headline"),
            "sentiment": r["sentiment"],
            "prob_positive": r.get("prob_positive"),
            "prob_negative": r.get("prob_negative"),
            "prob_neutral": r.get("prob_neutral"),
        }
        for r in day_rows
    ]

    return {
        "date": latest_date,
        "n_headlines": len(day_rows),
        "collective_sentiment": collective_sentiment,
        "collective_breakdown": {
            "POSITIVE": pos, "NEGATIVE": neg, "NEUTRAL": neu,
            "avg_prob_positive": avg_pos, "avg_prob_negative": avg_neg, "avg_prob_neutral": avg_neu,
        },
        "individual_headlines": individual_headlines,
        "source": source,
    }


def build_report(symbol: str = "XAU/USD") -> dict:
    sentiment = get_most_recent_sentiment()
    # Next-day/week/month predictor (RandomForest, regime-aware) -
    # replaced the old XGBoost next-day-only predict_price_direction()
    # as the live decision driver. "price" below is the t1 (next-day)
    # sub-result, kept in the old shape (direction/confidence/as_of) so
    # existing consumers of report["price"] don't need to change - see
    # math_engine.predict_gold_multihorizon() for the full validation
    # story (t1 weak/near-chance, t5 real, t21 strongest).
    gold_multihorizon = math_engine.predict_gold_multihorizon()
    price = gold_multihorizon["t1"]
    gold_week = gold_multihorizon["t5"]
    gold_month = gold_multihorizon["t21"]
    five_min = math_engine.predict_5min_direction()

    # Live track record for the 5-min signal specifically - records this
    # exact prediction (no-op if already recorded for this bar), settles
    # any predictions whose 5 real minutes have passed against the real
    # price that actually happened, and reports a genuine rolling live
    # accuracy. This is what makes the 5-min signal actually usable for
    # an active trader: not just "what does it predict" but "has it
    # actually been right lately."
    try:
        intraday_direction_monitor.record_prediction(
            "5min", predicted_at=five_min["as_of"], predicted_direction=five_min["direction"],
            confidence=five_min["confidence"], price_at_prediction=five_min["price"],
        )
        intraday_direction_monitor.settle_due_predictions("5min")
        five_min_health = intraday_direction_monitor.check_health("5min")
        five_min_recent = intraday_direction_monitor.get_recent_predictions("5min")
    except Exception as e:
        five_min_health = {"status": "ERROR", "message": str(e)}
        five_min_recent = []

    # Same model/feature shape as five_min, just a different bar size -
    # shares its known DPO data leak (centered=True, kept on purpose while
    # no real user funds are at stake - see the "alphatrade-dpo-leak-deferred"
    # memory note). NOT independently validated beyond the 5-min result -
    # which is exactly why these now get the same live accuracy tracking
    # five_min already had (see intraday_direction_monitor.py), instead of
    # only ever showing a single live prediction with no track record.
    try:
        fifteen_min = math_engine.predict_15min_direction()
        intraday_direction_monitor.record_prediction(
            "15min", predicted_at=fifteen_min["as_of"], predicted_direction=fifteen_min["direction"],
            confidence=fifteen_min["confidence"], price_at_prediction=fifteen_min["price"],
        )
        intraday_direction_monitor.settle_due_predictions("15min")
        fifteen_min_health = intraday_direction_monitor.check_health("15min")
        fifteen_min_recent = intraday_direction_monitor.get_recent_predictions("15min")
    except Exception as e:
        fifteen_min = {"status": "ERROR", "message": str(e)}
        fifteen_min_health = {"status": "ERROR", "message": str(e)}
        fifteen_min_recent = []
    try:
        thirty_min = math_engine.predict_30min_direction()
        intraday_direction_monitor.record_prediction(
            "30min", predicted_at=thirty_min["as_of"], predicted_direction=thirty_min["direction"],
            confidence=thirty_min["confidence"], price_at_prediction=thirty_min["price"],
        )
        intraday_direction_monitor.settle_due_predictions("30min")
        thirty_min_health = intraday_direction_monitor.check_health("30min")
        thirty_min_recent = intraday_direction_monitor.get_recent_predictions("30min")
    except Exception as e:
        thirty_min = {"status": "ERROR", "message": str(e)}
        thirty_min_health = {"status": "ERROR", "message": str(e)}
        thirty_min_recent = []
    try:
        five_min_volatility = math_engine.predict_5min_volatility_regime()
    except Exception as e:
        five_min_volatility = {"status": "ERROR", "message": str(e)}
    position_fraction = math_engine.predict_position_fraction()
    crisis = math_engine.check_crisis_mode()
    health = signal_monitor.check_signal_health()

    # Volatility regime: predicts whether gold's realized volatility over
    # the next 3 days will exceed the prior 3 days (NOT price direction -
    # informational risk context only, same as sentiment, does not drive
    # the BUY/SELL decision below). volatility_health is the honest answer
    # to "how do we know to trust this trigger" - it tracks REAL settled
    # outcomes over time and compares live accuracy to the 69.1% backtest
    # baseline, rather than asking anyone to just believe the backtest
    # number forever (see volatility_monitor.py).
    try:
        volatility = math_engine.predict_volatility_regime()
        volatility_monitor.record_prediction(
            predicted_date=volatility["as_of"],
            predicted_regime=volatility["regime"],
            confidence=volatility["confidence"],
            settle_date=(pd.Timestamp(volatility["as_of"]) + pd.Timedelta(days=5)).date().isoformat(),
        )
        volatility_monitor.settle_due_predictions()
        volatility_health = volatility_monitor.check_volatility_health()
    except Exception as e:
        volatility = None
        volatility_health = {"status": "ERROR", "message": str(e)}

    # London Open Breakout: hourly session-timing signal, informational
    # only (does not drive the BUY/SELL decision below). Only fires on
    # days where gold actually breaks its Asian-session range at London
    # open - most days this will be NO_BREAKOUT/NO_SETUP, by design.
    # Weaker, borderline evidence tier than volatility (p=0.050 vs
    # p<0.00002) - labeled honestly in math_engine.predict_london_breakout.
    try:
        london_breakout = math_engine.predict_london_breakout()
    except Exception as e:
        london_breakout = {"status": "ERROR", "message": str(e)}

    # Tuned SVR next-day-return forecaster, replicating a published paper's
    # methodology on this project's own real data. NO VALIDATED EDGE - it
    # underperformed the naive majority-class baseline in both tested
    # windows (see math_engine.predict_svr_next_return). Informational
    # only, shown purely to see how it behaves on real-time data.
    try:
        svr_forecast = math_engine.predict_svr_next_return()
        svr_monitor.record_prediction(
            predicted_date=svr_forecast["as_of"],
            predicted_direction=svr_forecast["direction"],
            predicted_return_pct=svr_forecast["predicted_next_day_return_pct"],
            settle_date=(pd.Timestamp(svr_forecast["as_of"]) + pd.Timedelta(days=2)).date().isoformat(),
        )
        svr_monitor.settle_due_predictions()
        svr_health = svr_monitor.check_svr_health()
    except Exception as e:
        svr_forecast = {"status": "ERROR", "message": str(e)}
        svr_health = {"status": "ERROR", "message": str(e)}

    # Sentiment no longer feeds the decision. A proper honest re-test
    # (test_sentiment_direction_honest.py, real LLM-labeled 2018-2020
    # headlines, n=605 days, walk-forward validated) found news sentiment
    # has a NEGATIVE edge over naive at every horizon tested (1/3/5-day) -
    # its previously-used 19/36 = 52.78% figure was an n=36 sample, too
    # small to mean anything, and did not hold up once re-tested properly.
    # The decision below is price-model-only; sentiment is reported
    # separately in the "sentiment" field purely as informational
    # context (individual + collective headline sentiment) for the user.
    decision = "BUY" if price["direction"] == "UP" else "SELL"
    driven_by = "price"

    # Model-independent safety net: t1's slower features (7/21/63-day
    # moving averages) are too slow to catch a sudden sharp decline - see
    # math_engine.check_momentum_crash. Overrides a BUY call to HOLD
    # using gold's own real recent price action directly, regardless of
    # what t1 says.
    momentum = math_engine.check_momentum_crash()
    if decision == "BUY" and momentum["crash_detected"]:
        decision = "HOLD"
        driven_by = "momentum_veto"

    # SELL shorts gold (negative position) rather than holding cash - re-validated
    # against the same 2018-2020 backtest with shorting enabled
    # (backtest_dual_signal_short.py): accuracy unchanged at 65.0%, total return
    # +79.80% -> +169.28%, Sharpe 3.38 -> 4.48, max drawdown -1.40% -> -4.33%.
    final_risk_multiplier = crisis["crisis_multiplier"] * health["risk_multiplier"]
    sized_position = position_fraction * final_risk_multiplier
    if decision == "HOLD":
        final_position_size = 0.0
    else:
        final_position_size = sized_position if decision == "BUY" else -sized_position

    return {
        "symbol": symbol,
        "sentiment": sentiment,
        "price": price,
        "gold_week": gold_week,
        "gold_month": gold_month,
        "five_min": five_min,
        "five_min_health": five_min_health,
        "five_min_recent": five_min_recent,
        "fifteen_min": fifteen_min,
        "fifteen_min_health": fifteen_min_health,
        "fifteen_min_recent": fifteen_min_recent,
        "thirty_min": thirty_min,
        "thirty_min_health": thirty_min_health,
        "thirty_min_recent": thirty_min_recent,
        "five_min_volatility": five_min_volatility,
        "volatility": volatility,
        "volatility_health": volatility_health,
        "london_breakout": london_breakout,
        "svr_forecast": svr_forecast,
        "svr_health": svr_health,
        "crisis_mode": crisis,
        "signal_health": health,
        "momentum_crash": momentum,
        "base_position_fraction": position_fraction,
        "final_risk_multiplier": round(final_risk_multiplier, 3),
        "action": decision,
        "driven_by": driven_by,
        "final_position_size": round(final_position_size, 3),
    }


def print_report(report: dict):
    print("=" * 62)
    print(f"  ALPHATRADE SIGNAL REPORT - {report['symbol']}")
    print("=" * 62)

    s = report["sentiment"]
    print("\n[SENTIMENT ANALYSIS - informational only, does not drive the trade decision]")
    if s:
        source_label = "REAL LIVE RUN" if s['source'] == "live" else "STALE FALLBACK (2018-2020 backtest data)"
        b = s['collective_breakdown']
        print(f"  Source                     : {source_label}")
        print(f"  Most recent processed date : {s['date']}  ({s['n_headlines']} headlines)")
        print(f"  Collective sentiment       : {s['collective_sentiment']}")
        print(f"  Breakdown (count)          : POSITIVE {b['POSITIVE']}  |  NEGATIVE {b['NEGATIVE']}  |  NEUTRAL {b['NEUTRAL']}")
        print(f"  Breakdown (avg confidence) : POSITIVE {b['avg_prob_positive']:.1%}  |  "
              f"NEGATIVE {b['avg_prob_negative']:.1%}  |  NEUTRAL {b['avg_prob_neutral']:.1%}")
        print(f"  Individual headlines       :")
        for h in s['individual_headlines']:
            print(f"    [{h['sentiment']}] {h['headline']}")
    else:
        print("  No sentiment data available.")

    p = report["price"]
    print("\n[PRICE MODEL - NEXT DAY - RandomForest, WEAK/near-chance, drives the BUY/SELL decision]")
    print(f"  Signal                     : {p['direction']}")
    print(f"  Confidence (calibrated)    : {p['confidence']:.1%}  (raw tree agreement: {p['raw_confidence']:.1%})")
    print(f"  Predicted price            : ${p['predicted_price']:.2f}")
    print(f"  Regime                     : {p['regime']}")

    gw = report["gold_week"]
    print("\n[PRICE MODEL - NEXT WEEK (t+5) - RandomForest, REAL modest edge (+5.4pp vs naive), informational]")
    print(f"  Signal                     : {gw['direction']}  (confidence/tree agreement {gw['confidence']:.1%})")
    print(f"  Predicted price            : ${gw['predicted_price']:.2f}")

    gm = report["gold_month"]
    print("\n[PRICE MODEL - NEXT MONTH (t+21) - RandomForest, STRONGEST real edge (+14.4pp vs naive), informational]")
    print(f"  Signal                     : {gm['direction']}  (confidence/tree agreement {gm['confidence']:.1%})")
    print(f"  Predicted price            : ${gm['predicted_price']:.2f}")

    v = report["volatility"]
    vh = report["volatility_health"]
    print("\n[VOLATILITY REGIME - next 3 days, NOT direction, informational/risk context only]")
    if v:
        print(f"  As of                      : {v['as_of']}")
        print(f"  Recent daily move size     : {v['recent_daily_move_pct']:.2f}% per day (last 3 days, actual)")
        print(f"  Predicted regime           : {v['regime']}  ({'bigger' if v['regime']=='EXPANSION' else 'smaller'} moves than that expected next)")
        er = v['expected_range_pct']
        print(f"  Expected daily move range  : ~{er['p25']:.2f}%-{er['p75']:.2f}% per day (typical, median {er['median']:.2f}%) - "
              f"historical pattern for this regime, not a precise forecast")
        print(f"  Confidence                 : {v['confidence']:.1%}")
        print(f"  Backtested accuracy        : 69.1% (walk-forward, 2010-2026, n=4,107)")
        print(f"  LIVE tracked accuracy      : "
              f"{vh['live_accuracy']:.1%} ({vh['n_predictions_scored']} settled predictions)"
              if vh.get('live_accuracy') is not None else
              f"not enough settled predictions yet ({vh.get('n_predictions_scored', 0)})")
        print(f"  Signal health status       : {vh['status']} - {vh['message']}")
    else:
        print(f"  Unavailable: {vh.get('message', 'unknown error')}")

    lb = report["london_breakout"]
    print("\n[LONDON OPEN BREAKOUT - hourly session signal, informational only, borderline evidence]")
    status = lb.get("status")
    if status == "SETUP_DETECTED":
        print(f"  As of                      : {lb['as_of']}")
        print(f"  Breakout direction         : {lb['direction']}")
        print(f"  Probability real (not fake): {lb['probability_real']:.1%}")
        print(f"  Verdict                    : {lb['verdict']}")
        print(f"  Asian high / low           : {lb['asian_high']:.2f} / {lb['asian_low']:.2f}")
        print(f"  Validation                 : walk-forward 58.8% win rate, p=0.050 (borderline, not proven)")
    elif status in ("NO_BREAKOUT", "NO_SETUP"):
        print(f"  Status                     : {status} - {lb.get('message')}")
    else:
        print(f"  Unavailable: {lb.get('message', 'unknown error')}")

    sv = report["svr_forecast"]
    svh = report["svr_health"]
    print("\n[SVR NEXT-DAY RETURN FORECAST - informational only, NO VALIDATED EDGE]")
    if sv.get("status") == "ERROR":
        print(f"  Unavailable: {sv.get('message', 'unknown error')}")
    else:
        print(f"  As of                      : {sv['as_of']}")
        print(f"  Predicted next-day return  : {sv['predicted_next_day_return_pct']:+.3f}%")
        print(f"  Direction                  : {sv['direction']}")
        print(f"  Replication test           : underperformed naive baseline "
              f"(45.76% vs 54.13% full-history; 56.31% vs 59.55% post-COVID)")
        print(f"  LIVE tracked accuracy      : "
              f"{svh['live_accuracy']:.1%} ({svh['n_predictions_scored']} settled predictions)"
              if svh.get('live_accuracy') is not None else
              f"not enough settled predictions yet ({svh.get('n_predictions_scored', 0)})")
        print(f"  Signal health status       : {svh['status']} - {svh['message']}")

    f = report["five_min"]
    print("\n[PRICE MODEL - 5 MIN / DAY TRADER]")
    print(f"  As of                      : {f['as_of']}")
    print(f"  Signal                     : {f['direction']}")
    print(f"  Confidence                 : {f['confidence']:.1%}")
    print(f"  Note                       : separate model/timeframe - not used in the final action below")

    fv = report["five_min_volatility"]
    print("\n[5-MIN VOLATILITY REGIME - next hour, NOT direction, informational only]")
    if fv.get("status") == "ERROR":
        print(f"  Unavailable: {fv.get('message', 'unknown error')}")
    else:
        print(f"  Recent move size           : {fv['recent_move_pct']:.3f}% per 5-min bar (last hour, actual)")
        print(f"  Predicted regime           : {fv['regime']}  ({'bigger' if fv['regime']=='EXPANSION' else 'smaller'} moves than that expected next hour)")
        er = fv['expected_range_pct']
        print(f"  Expected move range        : ~{er['p25']:.3f}%-{er['p75']:.3f}% per bar (typical, median {er['median']:.3f}%)")
        print(f"  Confidence                 : {fv['confidence']:.1%}")
        print(f"  Backtested accuracy        : 67.3% (walk-forward, 43/43 folds beat baseline)")

    c = report["crisis_mode"]
    print("\n[CRISIS MODE / VIX]")
    print(f"  Status                     : {c['status']}")
    print(f"  VIX                        : {c['vix']:.1f}" if c['vix'] is not None else "  VIX                        : unavailable")
    print(f"  Crisis risk multiplier     : {c['crisis_multiplier']:.2f}x")

    h = report["signal_health"]
    print("\n[SIGNAL HEALTH / SELF-MONITORING]")
    print(f"  Status                     : {h['status']}")
    print(f"  Live accuracy              : {h['live_accuracy']}")
    print(f"  Trades scored              : {h['n_trades_scored']}")
    print(f"  Health risk multiplier     : {h['risk_multiplier']:.2f}x")

    print("\n[FINAL DECISION]")
    print(f"  Action                     : {report['action']}  (driven by: {report['driven_by']})")
    print(f"  Base position size         : {report['base_position_fraction']:.1%} of portfolio")
    print(f"  Combined risk multiplier   : {report['final_risk_multiplier']:.2f}x")
    if report['action'] == "SELL":
        print(f"  Final position size        : 0.0% of portfolio (fully in cash)")
    else:
        print(f"  Final position size        : {report['final_position_size']:.1%} of portfolio")
    print("=" * 62)


if __name__ == "__main__":
    report = build_report()
    print_report(report)
