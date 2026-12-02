// Real backend client - talks to the actual FastAPI server (alphatrade_backend/main.py),
// which runs the validated price/sentiment models. No mock data here.

const API_BASE = process.env.NEXT_PUBLIC_API_BASE || "http://localhost:8000"

// Informational only - does not drive the trade decision. An honest
// re-test found sentiment has no real directional edge, so it is now
// reported as pure sentiment analysis (individual + collective), not a signal.
export interface SentimentHeadline {
  headline: string
  sentiment: "POSITIVE" | "NEGATIVE" | "NEUTRAL"
  prob_positive: number
  prob_negative: number
  prob_neutral: number
}

export interface SentimentSignal {
  date: string
  n_headlines: number
  collective_sentiment: "POSITIVE" | "NEGATIVE" | "NEUTRAL"
  collective_breakdown: {
    POSITIVE: number
    NEGATIVE: number
    NEUTRAL: number
    avg_prob_positive: number
    avg_prob_negative: number
    avg_prob_neutral: number
  }
  individual_headlines: SentimentHeadline[]
  source: "live" | "stale_backtest_fallback"
}

export interface PriceSignal {
  direction: "UP" | "DOWN"
  confidence: number
  symbol?: string
  timeframe?: string
  as_of?: string
}

export interface CrisisMode {
  status: "NORMAL" | "ELEVATED" | "CRISIS" | "UNKNOWN"
  vix: number | null
  crisis_multiplier: number
  message: string
}

export interface SignalHealth {
  status: "INSUFFICIENT_DATA" | "HEALTHY" | "DEGRADED" | "CRITICAL"
  risk_multiplier: number
  live_accuracy: number | null
  n_trades_scored: number
  message: string
}

export interface VolatilityRange {
  median: number
  p25: number
  p75: number
}

export interface VolatilityRegime {
  regime: "EXPANSION" | "COMPRESSION"
  confidence: number
  as_of: string
  recent_daily_move_pct?: number
  recent_move_pct?: number
  expected_range_pct: VolatilityRange
  note: string
}

export interface VolatilityHealth {
  status: "INSUFFICIENT_DATA" | "HEALTHY" | "DEGRADED" | "CRITICAL"
  live_accuracy: number | null
  n_predictions_scored: number
  validated_baseline: number
  message: string
}

export interface FiveMinHealth {
  status: "INSUFFICIENT_DATA" | "HEALTHY" | "DEGRADED" | "CRITICAL" | "ERROR"
  live_accuracy: number | null
  n_predictions_scored: number
  backtest_baseline?: number
  message: string
}

export interface FiveMinRecentPrediction {
  predicted_at: string
  predicted_direction: "UP" | "DOWN"
  confidence: number
  actual_direction: "UP" | "DOWN" | null
  status: "pending" | "correct" | "wrong"
}

export interface SignalReport {
  symbol: string
  sentiment: SentimentSignal | null
  price: PriceSignal
  gold_week: PriceSignal
  gold_month: PriceSignal
  five_min: PriceSignal
  five_min_health: FiveMinHealth
  five_min_recent: FiveMinRecentPrediction[]
  fifteen_min: PriceSignal | { status: "ERROR"; message: string }
  thirty_min: PriceSignal | { status: "ERROR"; message: string }
  volatility: VolatilityRegime | null
  volatility_health: VolatilityHealth
  five_min_volatility: VolatilityRegime | { status: "ERROR"; message: string }
  crisis_mode: CrisisMode
  signal_health: SignalHealth
  base_position_fraction: number
  final_risk_multiplier: number
  action: "BUY" | "SELL"
  driven_by: "price"
  final_position_size: number
}

export interface PaperHistoryEntry {
  date: string
  price: number
  price_source: string
  equity: number
  decision: "BUY" | "SELL" | "HOLD"
  candidate_decision: "BUY" | "SELL"
  driven_by: "sentiment" | "price"
  confidence: number
  confidence_threshold: number
  sentiment_signal: string | null
  price_signal: string
  gold_fraction_held: number
  settlement_from_prior_run: {
    prior_decision: string
    price_return: number
    was_correct: boolean | null
    equity_before: number
    equity_after: number
  } | null
}

export interface PaperPortfolio {
  equity: number
  last_price: number | null
  last_gold_fraction: number
  last_decision: string | null
  trade_counter: number
  history: PaperHistoryEntry[]
}

export interface ManualTrade {
  timestamp: string
  action: "BUY" | "SELL"
  usd_amount: number
  price: number
  gold_units: number
  tx_signature?: string | null
}

export interface ManualPortfolio {
  cash: number
  gold_units: number
  gold_value: number
  equity: number
  current_price: number
  total_return_pct: number
  trades: ManualTrade[]
  new_trade_timestamp?: string
}

export interface AutomatedLogEntry {
  date: string
  price: number
  candidate_decision: "BUY" | "SELL"
  confidence: number
  confidence_threshold: number
  action_taken: "BUY" | "SELL" | "NONE"
}

export type AutomatedProfile = "swing" | "long_term" | "pullback" | "hourly"

export interface AutomatedPortfolio {
  enabled: boolean
  profile: AutomatedProfile
  kill_switch_pct: number | null
  cash: number
  gold_units: number
  gold_value: number
  equity: number
  current_price: number
  total_return_pct: number
  trades: ManualTrade[]
  log: AutomatedLogEntry[]
}

export type AlertMetric = "buy_confidence" | "sell_confidence" | "price_above" | "price_below"

export interface AlertCondition {
  id: string
  metric: AlertMetric
  threshold: number
  active: boolean
  created_at: string
  triggered_at: string | null
}

export interface AppNotification {
  id: string
  kind: "automated_trade" | "alert"
  message: string
  created_at: string
  read: boolean
}

export interface PricePoint {
  date: string
  close: number
}

export interface CandlestickPattern {
  name: string
  direction: "bullish" | "bearish"
}

export interface Candle {
  // "yyyy-mm-dd" for daily candles; a real unix-seconds timestamp for
  // intraday candles (5m/15m/30m/2h), which need sub-day precision.
  date: string | number
  open: number
  high: number
  low: number
  close: number
  volume: number | null
  sma20: number | null
  ema50: number | null
  patterns: CandlestickPattern[]
}

export type ChartInterval = "5m" | "15m" | "30m" | "2h" | "1d"

export interface CandlestickHistoryResponse {
  has_volume: boolean
  candles: Candle[]
}

export interface PatternReliabilityEntry {
  name: string
  bullish_occurrences?: number
  bullish_accuracy?: number
  bearish_occurrences?: number
  bearish_accuracy?: number
}

export interface PatternReliabilityResponse {
  horizon_days: number
  patterns: PatternReliabilityEntry[]
}

export interface ModelInfo {
  next_day: { features: string[]; importances: number[]; validated_accuracy_range: string }
  five_min: { features: string[]; importances: number[]; validated_accuracy_range: string }
}

export interface Headline {
  date: string
  headline: string
  sentiment: "POSITIVE" | "NEGATIVE" | "NEUTRAL"
  prob_positive: number
  prob_negative: number
  prob_neutral: number
}

async function fetchJSON<T>(path: string, options?: RequestInit): Promise<T> {
  const res = await fetch(`${API_BASE}${path}`, {
    ...options,
    cache: "no-store",
  })
  if (!res.ok) {
    throw new Error(`API error ${res.status} on ${path}: ${await res.text()}`)
  }
  return res.json()
}

export const api = {
  getSignal: () => fetchJSON<SignalReport>("/api/signal"),
  getPaperPortfolio: (wallet: string) =>
    fetchJSON<PaperPortfolio>(`/api/paper-portfolio?wallet=${encodeURIComponent(wallet)}`),
  tickPaperPortfolio: () =>
    fetchJSON<{ state: PaperPortfolio; settlement: PaperHistoryEntry["settlement_from_prior_run"] }>(
      "/api/paper-portfolio/tick",
      { method: "POST" }
    ),
  getManualPortfolio: (wallet: string) =>
    fetchJSON<ManualPortfolio>(`/api/manual-portfolio?wallet=${encodeURIComponent(wallet)}`),
  manualBuy: (usdAmount: number, sessionToken: string) =>
    fetchJSON<ManualPortfolio>("/api/manual-portfolio/buy", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ usd_amount: usdAmount, session_token: sessionToken }),
    }),
  manualSell: (usdAmount: number, sessionToken: string) =>
    fetchJSON<ManualPortfolio>("/api/manual-portfolio/sell", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ usd_amount: usdAmount, session_token: sessionToken }),
    }),
  attachTradeSignature: (timestamp: string, txSignature: string, sessionToken: string) =>
    fetchJSON<ManualPortfolio>("/api/manual-portfolio/attach-signature", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ timestamp, tx_signature: txSignature, session_token: sessionToken }),
    }),
  getSubscription: (wallet: string) =>
    fetchJSON<{ wallet: string; tier: "NONE" | "BASIC" | "PRO" | "PREMIUM"; started_at: string | null; expires_at: string | null }>(
      `/api/subscription?wallet=${encodeURIComponent(wallet)}`
    ),
  invalidateSubscriptionCache: (wallet: string) =>
    fetchJSON<{ ok: boolean }>(`/api/subscription/invalidate?wallet=${encodeURIComponent(wallet)}`, {
      method: "POST",
    }),
  getAutomatedPortfolio: (wallet: string) =>
    fetchJSON<AutomatedPortfolio>(`/api/automated-portfolio?wallet=${encodeURIComponent(wallet)}`),
  enableAutomatedPortfolio: (sessionToken: string, profile: AutomatedProfile) =>
    fetchJSON<AutomatedPortfolio>("/api/automated-portfolio/enable", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ session_token: sessionToken, profile }),
    }),
  disableAutomatedPortfolio: (sessionToken: string) =>
    fetchJSON<AutomatedPortfolio>("/api/automated-portfolio/disable", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ session_token: sessionToken }),
    }),
  setAutomatedKillSwitch: (sessionToken: string, killSwitchPct: number | null) =>
    fetchJSON<AutomatedPortfolio>("/api/automated-portfolio/kill-switch", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ session_token: sessionToken, kill_switch_pct: killSwitchPct }),
    }),
  getAlerts: (wallet: string) =>
    fetchJSON<AlertCondition[]>(`/api/alerts?wallet=${encodeURIComponent(wallet)}`),
  createAlert: (metric: AlertMetric, threshold: number, sessionToken: string) =>
    fetchJSON<AlertCondition>("/api/alerts", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ session_token: sessionToken, metric, threshold }),
    }),
  deleteAlert: (alertId: string, sessionToken: string) =>
    fetchJSON<AlertCondition[]>("/api/alerts/delete", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ session_token: sessionToken, alert_id: alertId }),
    }),
  getNotifications: (wallet: string) =>
    fetchJSON<AppNotification[]>(`/api/notifications?wallet=${encodeURIComponent(wallet)}`),
  markNotificationRead: (notificationId: string, sessionToken: string) =>
    fetchJSON<AppNotification[]>("/api/notifications/mark-read", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ session_token: sessionToken, notification_id: notificationId }),
    }),
  markAllNotificationsRead: (sessionToken: string) =>
    fetchJSON<AppNotification[]>("/api/notifications/mark-all-read", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ session_token: sessionToken }),
    }),
  getAuthChallenge: (wallet: string) =>
    fetchJSON<{ message: string }>(`/api/auth/challenge?wallet=${encodeURIComponent(wallet)}`),
  verifyAuth: (wallet: string, signatureBase64: string) =>
    fetchJSON<{ session_token: string }>("/api/auth/verify", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ wallet, signature: signatureBase64 }),
    }),
  getPriceHistory: (days = 90, symbol = "XAU/USD") =>
    fetchJSON<PricePoint[]>(`/api/price-history?days=${days}&symbol=${encodeURIComponent(symbol)}`),
  getPriceHistoryMulti: (days = 90) =>
    fetchJSON<{ xau_usd: PricePoint[]; gc_f: PricePoint[]; paxg_usdt: PricePoint[] }>(`/api/price-history-multi?days=${days}`),
  getLivePrice: (symbol = "XAU/USD") =>
    fetchJSON<{ symbol: string; price: number; source: string }>(`/api/live-price?symbol=${encodeURIComponent(symbol)}`),
  getCandlestickHistory: (days = 120, symbol = "XAU/USD") =>
    fetchJSON<CandlestickHistoryResponse>(`/api/candlestick-history?days=${days}&symbol=${encodeURIComponent(symbol)}`),
  getIntradayCandlestickHistory: (interval: Exclude<ChartInterval, "1d">, limit = 300) =>
    fetchJSON<CandlestickHistoryResponse>(`/api/candlestick-history-intraday?interval=${interval}&limit=${limit}`),
  getPatternReliability: (symbol = "XAU/USD", horizonDays = 5) =>
    fetchJSON<PatternReliabilityResponse>(`/api/pattern-reliability?symbol=${encodeURIComponent(symbol)}&horizon_days=${horizonDays}`),
  getSignalHealth: () => fetchJSON<SignalHealth>("/api/signal-health"),
  getNews: (limit = 10) => fetchJSON<Headline[]>(`/api/news?limit=${limit}`),
  getModelInfo: () => fetchJSON<ModelInfo>("/api/model-info"),
}

export function formatUSD(value: number): string {
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(value)
}
