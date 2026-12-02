"""
Genuinely LIVE sentiment scoring - fetches real, current gold-related
headlines from MULTIPLE free sources (not just NewsAPI.org - that free
tier is rate-limited and explicitly not meant for production use) and
scores them with FinBERT (ProsusAI/finbert), a well-known CPU-friendly
finance sentiment model.

Sources, in the order they're tried (all free):
  - NewsAPI.org          (needs NEWSAPI_KEY env var - existing source)
  - Finnhub.io           (needs FINNHUB_KEY env var - free, 60 req/min,
                           general + forex news)
  - Alpha Vantage        (needs ALPHAVANTAGE_KEY env var - free, 25
                           req/day, has its own pre-computed sentiment
                           too, but we re-score with FinBERT for
                           consistency with every other source)
  - yfinance (GC=F news) (NO key needed - unlimited, zero setup)
  - RSS feeds            (NO key needed - ForexLive, FXStreet, Federal
                           Reserve press releases, filtered to
                           gold/macro keywords)
Any source that isn't configured (missing key) or fails (network error)
is silently skipped - this is a best-effort aggregation, not an
all-or-nothing pipeline. Headlines are deduplicated by exact text
before scoring.

This is NOT the same model validated in the backtests (that one is the
fine-tuned Llama-3, 90.7% held-out accuracy, which only runs on a Kaggle
GPU). FinBERT is a different, lighter model used specifically so sentiment
can be genuinely live every time this runs, instead of frozen on old
backtest data. Treat its output as a live approximation, not the
validated number - label it as such wherever it's shown.
"""
import os
import json
import requests
from collections import Counter

NEWSAPI_KEY = os.environ.get("NEWSAPI_KEY")
NEWSAPI_URL = "https://newsapi.org/v2/everything"
FINNHUB_KEY = os.environ.get("FINNHUB_KEY")
ALPHAVANTAGE_KEY = os.environ.get("ALPHAVANTAGE_KEY")

GOLD_KEYWORDS = ['gold', 'xau', 'bullion', 'fed', 'cpi', 'powell', 'dollar',
                  'inflation', 'rate hike', 'rate cut', 'treasury', 'yield']

RSS_FEEDS = [
    "https://www.forexlive.com/feed/news",
    "https://www.fxstreet.com/rss/news",
    "https://www.federalreserve.gov/feeds/press_all.xml",
]

_finbert_pipeline = None


def _load_env(path):
    if os.path.exists(path):
        with open(path, "r", encoding="utf-8") as f:
            for line in f:
                line = line.strip()
                if not line or line.startswith("#") or "=" not in line:
                    continue
                key, _, value = line.partition("=")
                os.environ.setdefault(key.strip(), value.strip())


_load_env(".env")
_load_env(os.path.join(os.path.dirname(__file__), "..", ".env"))
NEWSAPI_KEY = NEWSAPI_KEY or os.environ.get("NEWSAPI_KEY")
FINNHUB_KEY = FINNHUB_KEY or os.environ.get("FINNHUB_KEY")
ALPHAVANTAGE_KEY = ALPHAVANTAGE_KEY or os.environ.get("ALPHAVANTAGE_KEY")


def pull_latest_validated_live_sentiment():
    """
    Downloads the most recent live_sentiment_<date>.jsonl produced by
    the REAL validated model (scratchpad/kaggle_live_sentiment.py,
    run periodically on Kaggle) from the Hugging Face dataset repo.
    Returns (date, list_of_rows) or (None, None) if none exist yet.
    """
    from huggingface_hub import HfApi, hf_hub_download

    api = HfApi()
    files = api.list_repo_files(repo_id="Hajratahir/alphatrade-reasoning-dataset", repo_type="dataset")
    live_files = sorted(f for f in files if f.startswith("live_sentiment_") and f.endswith(".jsonl"))
    if not live_files:
        return None, None

    latest_file = live_files[-1]  # dated filenames sort chronologically
    path = hf_hub_download(repo_id="Hajratahir/alphatrade-reasoning-dataset", repo_type="dataset", filename=latest_file)
    rows = [json.loads(l) for l in open(path)]
    file_date = latest_file.replace("live_sentiment_", "").replace(".jsonl", "")
    return file_date, rows


def _load_finbert():
    global _finbert_pipeline
    if _finbert_pipeline is None:
        from transformers import pipeline
        _finbert_pipeline = pipeline("sentiment-analysis", model="ProsusAI/finbert")
    return _finbert_pipeline


def fetch_live_headlines(
    query: str = '"gold price" OR "gold prices" OR "gold market" OR "gold bullion" OR XAU/USD '
                 'NOT medal NOT olympics NOT actor NOT movie NOT television NOT celebrity',
    page_size: int = 20,
):
    """Real, current headlines from NewsAPI - no mock data, no stale fallback here."""
    if not NEWSAPI_KEY:
        raise RuntimeError(
            "NEWSAPI_KEY not set. Add it to .env (project root or this folder), "
            "e.g. NEWSAPI_KEY=your_key_here. Get a free key at https://newsapi.org/register"
        )
    response = requests.get(NEWSAPI_URL, params={
        "q": query,
        "language": "en",
        "sortBy": "publishedAt",
        "pageSize": page_size,
        "apiKey": NEWSAPI_KEY,
    }, timeout=15)
    response.raise_for_status()
    data = response.json()
    if data.get("status") != "ok":
        raise RuntimeError(f"NewsAPI error: {data}")
    return [
        {"headline": a["title"], "source": a["source"]["name"], "published_at": a["publishedAt"], "url": a["url"]}
        for a in data["articles"] if a.get("title") and a["title"] != "[Removed]"
    ]


def fetch_finnhub_headlines(page_size: int = 20):
    """Free (60 req/min, email signup only) - category=general covers Fed/
    rates/inflation macro news, category=forex covers DXY/dollar moves.
    Returns [] (not an error) if FINNHUB_KEY isn't set, so this source is
    simply skipped rather than breaking the whole aggregation."""
    if not FINNHUB_KEY:
        return []
    out = []
    for category in ("general", "forex"):
        try:
            resp = requests.get(
                "https://finnhub.io/api/v1/news",
                params={"category": category, "token": FINNHUB_KEY},
                timeout=15,
            )
            resp.raise_for_status()
            for a in resp.json()[:page_size]:
                if a.get("headline"):
                    out.append({
                        "headline": a["headline"], "source": a.get("source", "Finnhub"),
                        "published_at": a.get("datetime"), "url": a.get("url"),
                    })
        except Exception:
            continue  # best-effort aggregation - one source failing shouldn't break the rest
    return out


def fetch_alphavantage_headlines(page_size: int = 20):
    """Free (25 req/day, email signup only) - topics tuned to gold-relevant
    macro themes. Alpha Vantage returns its own pre-computed sentiment too,
    but we deliberately re-score everything with FinBERT below so every
    source is judged by the same consistent model. Returns [] if
    ALPHAVANTAGE_KEY isn't set."""
    if not ALPHAVANTAGE_KEY:
        return []
    try:
        resp = requests.get("https://www.alphavantage.co/query", params={
            "function": "NEWS_SENTIMENT",
            "topics": "financial_markets,economy_monetary",
            "apikey": ALPHAVANTAGE_KEY,
        }, timeout=15)
        resp.raise_for_status()
        data = resp.json()
        return [
            {"headline": f["title"], "source": f.get("source", "Alpha Vantage"),
             "published_at": f.get("time_published"), "url": f.get("url")}
            for f in data.get("feed", [])[:page_size] if f.get("title")
        ]
    except Exception:
        return []


def fetch_yfinance_headlines(page_size: int = 20):
    """NO key, NO rate limit - breaking news tagged directly to the gold
    futures ticker (GC=F) via yfinance. Returns [] on any failure."""
    try:
        import yfinance as yf
        gold = yf.Ticker("GC=F")
        out = []
        for item in (gold.news or [])[:page_size]:
            content = item.get("content", item)  # yfinance has changed this shape across versions
            title = content.get("title")
            if title:
                out.append({
                    "headline": title, "source": "Yahoo Finance",
                    "published_at": content.get("pubDate"), "url": content.get("canonicalUrl", {}).get("url")
                    if isinstance(content.get("canonicalUrl"), dict) else content.get("link"),
                })
        return out
    except Exception:
        return []


def fetch_rss_headlines(page_size: int = 20):
    """NO key, NO rate limit - straight from source RSS feeds (ForexLive,
    FXStreet, Federal Reserve press releases), filtered to gold/macro
    keywords since these feeds cover all markets, not just gold."""
    try:
        import feedparser
    except ImportError:
        return []

    out = []
    for feed_url in RSS_FEEDS:
        try:
            feed = feedparser.parse(feed_url)
            for entry in feed.entries[:page_size]:
                title = entry.get("title", "")
                if any(k in title.lower() for k in GOLD_KEYWORDS):
                    out.append({
                        "headline": title, "source": feed_url,
                        "published_at": entry.get("published"), "url": entry.get("link"),
                    })
        except Exception:
            continue
    return out


def fetch_all_live_headlines(query: str = None, page_size: int = 20):
    """
    Aggregates every available free source (NewsAPI, Finnhub, Alpha
    Vantage, yfinance GC=F news, RSS feeds), skipping any that aren't
    configured or that fail, then deduplicates by exact headline text.
    This is what get_live_sentiment_signal() uses instead of relying on
    NewsAPI alone.
    """
    all_headlines = []

    try:
        if query is not None:
            all_headlines += fetch_live_headlines(query=query, page_size=page_size)
        else:
            all_headlines += fetch_live_headlines(page_size=page_size)
    except Exception:
        pass  # NEWSAPI_KEY missing or NewsAPI itself down - skip, don't break the rest

    all_headlines += fetch_finnhub_headlines(page_size)
    all_headlines += fetch_alphavantage_headlines(page_size)
    all_headlines += fetch_yfinance_headlines(page_size)
    all_headlines += fetch_rss_headlines(page_size)

    seen = set()
    deduped = []
    for h in all_headlines:
        key = h["headline"].strip().lower()
        if key and key not in seen:
            seen.add(key)
            deduped.append(h)
    return deduped


def score_headline(headline: str) -> dict:
    """FinBERT's own label (positive/negative/neutral) + confidence,
    translated to the same POSITIVE/NEGATIVE/NEUTRAL vocabulary used
    throughout the rest of the system."""
    clf = _load_finbert()
    result = clf(headline)[0]
    label = result["label"].upper()
    return {"headline": headline, "sentiment": label, "confidence": float(result["score"])}


def get_live_sentiment_signal(
    query: str = '"gold price" OR "gold prices" OR "gold market" OR "gold bullion" OR XAU/USD '
                 'NOT medal NOT olympics NOT actor NOT movie NOT television NOT celebrity',
) -> dict:
    """
    The live counterpart to live_dual_signal_report.get_most_recent_sentiment():
    fetches real current headlines from every configured free source
    (NewsAPI, Finnhub, Alpha Vantage, yfinance, RSS feeds - see
    fetch_all_live_headlines) and scores them all with FinBERT right now,
    instead of relying on a single source or replaying old backtest data.
    """
    headlines = fetch_all_live_headlines(query=query)
    if not headlines:
        return None

    scored = [score_headline(h["headline"]) for h in headlines]
    counts = Counter(s["sentiment"] for s in scored)
    pos = sum(s["confidence"] for s in scored if s["sentiment"] == "POSITIVE")
    neg = sum(s["confidence"] for s in scored if s["sentiment"] == "NEGATIVE")
    neu = sum(s["confidence"] for s in scored if s["sentiment"] == "NEUTRAL")
    n = len(scored)

    pos_count, neg_count, neu_count = counts.get("POSITIVE", 0), counts.get("NEGATIVE", 0), counts.get("NEUTRAL", 0)
    if pos_count > neg_count and pos_count > neu_count:
        signal, confidence = "POSITIVE", pos / n
    elif neg_count > pos_count and neg_count > neu_count:
        signal, confidence = "NEGATIVE", neg / n
    else:
        signal, confidence = "NEUTRAL", neu / n

    import datetime
    return {
        "date": datetime.date.today().isoformat(),
        "signal": signal,
        "confidence": confidence,
        "n_headlines": n,
        "avg_prob_positive": pos / n,
        "avg_prob_negative": neg / n,
        "avg_prob_neutral": neu / n,
        "model": "FinBERT (live approximation, not the validated 90.7% Llama-3 model)",
        "headlines": scored,
    }


if __name__ == "__main__":
    signal = get_live_sentiment_signal()
    if signal is None:
        print("No live headlines found.")
    else:
        print(f"Live sentiment ({signal['date']}, {signal['n_headlines']} headlines, model: {signal['model']}):")
        print(f"  Signal: {signal['signal']} ({signal['confidence']:.1%})")
        print(f"  Breakdown: POSITIVE {signal['avg_prob_positive']:.1%} | "
              f"NEGATIVE {signal['avg_prob_negative']:.1%} | NEUTRAL {signal['avg_prob_neutral']:.1%}")
        print("\nSample headlines scored:")
        for h in signal["headlines"][:5]:
            print(f"  [{h['sentiment']} {h['confidence']:.0%}] {h['headline']}")
