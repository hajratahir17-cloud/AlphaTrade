// Mock data for AlphaTrade dashboard

export interface PriceDataPoint {
  timestamp: string
  price: number
  prediction?: number
  sentiment?: number // -1 to 1 scale, normalized for chart display
}

export interface NewsItem {
  id: string
  headline: string
  source: string
  timestamp: string
  sentiment: "positive" | "negative" | "neutral"
  sentimentScore: number
  summary: string
}

export interface TradeHistoryItem {
  id: string
  type: "BUY" | "SELL"
  asset: string
  amount: number
  price: number
  total: number
  timestamp: string
  status: "completed" | "pending" | "failed"
  txHash?: string
}

export interface PortfolioAsset {
  symbol: string
  name: string
  amount: number
  valueInPKR: number
  change24h: number
}

// Static price data to avoid hydration mismatches (no Math.random)
const STATIC_PRICE_CHANGES = [
  1200, -800, 1500, -1200, 2000, -500, 1800, -1500, 900, 2500,
  -2000, 1100, -700, 1600, 800, -900, 2200, -1800, 1400, -600,
  1900, -1300, 700, 2100, -1000, 1300, -400, 1700, -1100, 2300,
  -1600
]

const STATIC_PREDICTION_OFFSETS = [1200, 2800, 3500, 4200, 5100, 5800, 6500]

// Static sentiment scores (range -1 to 1)
const STATIC_SENTIMENT_SCORES = [
  0.2, 0.35, 0.15, -0.1, 0.4, 0.55, 0.3, -0.2, 0.45, 0.6,
  0.25, -0.15, 0.5, 0.7, 0.35, 0.1, 0.65, 0.4, -0.05, 0.55,
  0.3, 0.45, 0.2, 0.6, 0.35, 0.5, 0.25, 0.7, 0.4, 0.55, 0.45
]

// Generate realistic PAXG/PKR price data with stable values
export function generatePriceData(days: number = 30): PriceDataPoint[] {
  const data: PriceDataPoint[] = []
  const baseDate = new Date("2026-05-10T00:00:00Z") // Fixed reference date
  const basePrice = 725000 // Base PAXG/PKR price
  let currentPrice = basePrice
  
  for (let i = days; i >= 0; i--) {
    const date = new Date(baseDate)
    date.setDate(date.getDate() - i)
    
    // Use deterministic changes instead of random
    const changeIndex = (days - i) % STATIC_PRICE_CHANGES.length
    const change = STATIC_PRICE_CHANGES[changeIndex]
    currentPrice = Math.max(700000, Math.min(760000, currentPrice + change))
    
    // Get sentiment score for this day
    const sentimentIndex = (days - i) % STATIC_SENTIMENT_SCORES.length
    const sentiment = STATIC_SENTIMENT_SCORES[sentimentIndex]
    
    data.push({
      timestamp: date.toISOString(),
      price: Math.round(currentPrice),
      sentiment: sentiment,
    })
  }
  
  // Add predictions for next 7 days
  const lastPrice = data[data.length - 1].price
  for (let i = 1; i <= 7; i++) {
    const date = new Date(baseDate)
    date.setDate(date.getDate() + i)
    
    const trend = 1.002 // Slight upward trend
    const predictionOffset = STATIC_PREDICTION_OFFSETS[i - 1]
    const prediction = lastPrice * Math.pow(trend, i) + predictionOffset
    
    // Future sentiment trends positive
    const futureSentiment = 0.5 + (i * 0.05)
    
    data.push({
      timestamp: date.toISOString(),
      price: data[data.length - 1].price,
      prediction: Math.round(prediction),
      sentiment: futureSentiment,
    })
  }
  
  return data
}

export const mockNews: NewsItem[] = [
  {
    id: "1",
    headline: "State Bank announces new monetary policy measures",
    source: "Dawn News",
    timestamp: "2026-05-10T11:30:00Z",
    sentiment: "negative",
    sentimentScore: -0.65,
    summary: "SBP signals potential rate adjustments amid inflation concerns"
  },
  {
    id: "2",
    headline: "Gold prices surge on global uncertainty",
    source: "Bloomberg",
    timestamp: "2026-05-10T10:30:00Z",
    sentiment: "positive",
    sentimentScore: 0.82,
    summary: "Safe-haven demand drives precious metals higher"
  },
  {
    id: "3",
    headline: "PKR stabilizes against major currencies",
    source: "Reuters",
    timestamp: "2026-05-10T09:30:00Z",
    sentiment: "neutral",
    sentimentScore: 0.1,
    summary: "Currency markets show reduced volatility in Asian session"
  },
  {
    id: "4",
    headline: "IMF review meeting scheduled for next week",
    source: "Express Tribune",
    timestamp: "2026-05-10T08:00:00Z",
    sentiment: "neutral",
    sentimentScore: -0.15,
    summary: "Delegation to discuss economic reform progress"
  },
  {
    id: "5",
    headline: "Foreign reserves show marginal increase",
    source: "Business Recorder",
    timestamp: "2026-05-10T06:00:00Z",
    sentiment: "positive",
    sentimentScore: 0.45,
    summary: "Central bank reports $50M increase in reserves"
  }
]

export const mockTradeHistory: TradeHistoryItem[] = [
  {
    id: "tx1",
    type: "BUY",
    asset: "PAXG",
    amount: 0.5,
    price: 722500,
    total: 361250,
    timestamp: "2026-05-10T10:00:00Z",
    status: "completed",
    txHash: "0x7f9fade1c0d57a7af66ab4ead79fade1c0d57a7af66ab4ead7c2c2eb7b11a91385"
  },
  {
    id: "tx2",
    type: "SELL",
    asset: "PAXG",
    amount: 0.25,
    price: 728000,
    total: 182000,
    timestamp: "2026-05-09T12:00:00Z",
    status: "completed",
    txHash: "0x4e9f2a8b1c7d3e5f6a9b0c1d2e3f4a5b6c7d8e9f0a1b2c3d4e5f6a7b8c9d0e1f"
  },
  {
    id: "tx3",
    type: "BUY",
    asset: "PAXG",
    amount: 0.1,
    price: 725000,
    total: 72500,
    timestamp: "2026-05-08T12:00:00Z",
    status: "pending"
  }
]

export const mockPortfolio: PortfolioAsset[] = [
  {
    symbol: "PAXG",
    name: "PAX Gold",
    amount: 2.35,
    valueInPKR: 1703875,
    change24h: 2.4
  },
  {
    symbol: "PKR",
    name: "Pakistani Rupee",
    amount: 500000,
    valueInPKR: 500000,
    change24h: 0
  }
]

export const mockSentimentData = {
  signal: "BUY" as const,
  confidence: 0.78,
  marketStress: 42,
  reasoning: "Multiple positive indicators detected: Gold prices trending upward globally, PKR showing signs of stability. AI models suggest favorable entry point for wealth preservation.",
  factors: [
    { name: "Global Gold Trend", score: 0.85, impact: "positive" as const },
    { name: "PKR Stability", score: 0.65, impact: "positive" as const },
    { name: "Inflation Outlook", score: -0.45, impact: "negative" as const },
    { name: "Market Sentiment", score: 0.72, impact: "positive" as const }
  ]
}

export const mockDataSyncStatus = {
  lastSync: "2026-05-10T11:58:00Z",
  sources: [
    { name: "Tiingo", status: "connected" as const, latency: 45 },
    { name: "Polygon.io", status: "connected" as const, latency: 62 },
    { name: "Dawn News", status: "connected" as const, latency: 120 },
    { name: "Reuters", status: "degraded" as const, latency: 340 }
  ],
  totalRecordsProcessed: 15847,
  sentimentModelsActive: 3
}

// Helper to format currency
export function formatPKR(value: number): string {
  return new Intl.NumberFormat("en-PK", {
    style: "currency",
    currency: "PKR",
    minimumFractionDigits: 0,
    maximumFractionDigits: 0
  }).format(value)
}

// Helper to format relative time
export function formatRelativeTime(timestamp: string): string {
  const now = new Date()
  const date = new Date(timestamp)
  const diffMs = now.getTime() - date.getTime()
  const diffMins = Math.floor(diffMs / 1000 / 60)
  
  if (diffMins < 1) return "Just now"
  if (diffMins < 60) return `${diffMins}m ago`
  
  const diffHours = Math.floor(diffMins / 60)
  if (diffHours < 24) return `${diffHours}h ago`
  
  const diffDays = Math.floor(diffHours / 24)
  return `${diffDays}d ago`
}
