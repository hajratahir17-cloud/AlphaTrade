"use client"

import { useEffect, useState } from "react"
import { GlassCard } from "@/components/layout/glass-card"
import { api } from "@/lib/api"
import { cn } from "@/lib/utils"
import { TrendingUp, TrendingDown } from "lucide-react"
import { motion } from "framer-motion"
import { BinanceBadge, YahooBadge, TwelveDataBadge } from "@/components/dashboard/source-badges"

interface TickerData {
  label: string
  subtitle: string
  Badge: typeof BinanceBadge
  price: number | null
  changePct: number | null
  isLive: boolean
}

// Three REAL gold instruments this project actually has data for - not
// fabricated. "Live" ones poll frequently; "daily" ones reflect the
// latest real close from each source's own data feed.
export function MarketTickers() {
  const [tickers, setTickers] = useState<TickerData[]>([
    { label: "XAU/USD Spot", subtitle: "Binance PAXG/USDT, live", Badge: BinanceBadge, price: null, changePct: null, isLive: true },
    { label: "GC=F COMEX Futures", subtitle: "Yahoo Finance, daily close", Badge: YahooBadge, price: null, changePct: null, isLive: false },
    { label: "XAU/USD Reference", subtitle: "Twelve Data, daily close", Badge: TwelveDataBadge, price: null, changePct: null, isLive: false },
  ])
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    const fetchAll = () => {
      Promise.all([
        api.getLivePrice(),
        api.getPriceHistory(2, "XAU/USD"),
        api.getPriceHistory(2, "GC=F"),
      ])
        .then(([live, xauHistory, gcHistory]) => {
          const xauPrev = xauHistory.length > 1 ? xauHistory[xauHistory.length - 2].close : live.price
          const xauLast = xauHistory.length > 0 ? xauHistory[xauHistory.length - 1].close : live.price
          const gcPrev = gcHistory.length > 1 ? gcHistory[gcHistory.length - 2].close : null
          const gcLast = gcHistory.length > 0 ? gcHistory[gcHistory.length - 1].close : null

          setTickers([
            {
              label: "XAU/USD Spot", subtitle: "Binance PAXG/USDT, live", Badge: BinanceBadge, isLive: true,
              price: live.price,
              changePct: ((live.price - xauPrev) / xauPrev) * 100,
            },
            {
              label: "GC=F COMEX Futures", subtitle: "Yahoo Finance, daily close", Badge: YahooBadge, isLive: false,
              price: gcLast,
              changePct: gcLast !== null && gcPrev !== null ? ((gcLast - gcPrev) / gcPrev) * 100 : null,
            },
            {
              label: "XAU/USD Reference", subtitle: "Twelve Data, daily close", Badge: TwelveDataBadge, isLive: false,
              price: xauLast,
              changePct: xauHistory.length > 1 ? ((xauLast - xauPrev) / xauPrev) * 100 : null,
            },
          ])
        })
        .catch((e) => setError(String(e)))
    }
    fetchAll()
    const interval = setInterval(fetchAll, 5_000)
    return () => clearInterval(interval)
  }, [])

  if (error) {
    return (
      <GlassCard className="p-4">
        <p className="text-sm text-[#F43F5E]">Could not reach the backend: {error}</p>
      </GlassCard>
    )
  }

  return (
    <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
      {tickers.map((t) => {
        const Badge = t.Badge
        const isUp = t.changePct !== null && t.changePct >= 0
        return (
          <GlassCard key={t.label} className="p-4">
            <div className="flex items-center gap-3 mb-3">
              <Badge className="size-9 rounded-xl shrink-0" />
              <div className="flex-1 min-w-0">
                <p className="text-sm font-medium text-white truncate">{t.label}</p>
                <p className="text-[10px] text-muted-foreground truncate">{t.subtitle}</p>
              </div>
              {t.isLive && (
                <motion.span
                  animate={{ opacity: [1, 0.3, 1] }}
                  transition={{ duration: 1.5, repeat: Infinity }}
                  className="size-1.5 rounded-full bg-[#10B981] shrink-0"
                />
              )}
            </div>
            {t.price === null ? (
              <p className="text-sm text-muted-foreground">Loading...</p>
            ) : (
              <div className="flex items-baseline justify-between">
                <span className="text-xl font-bold font-mono text-white">${t.price.toFixed(2)}</span>
                {t.changePct !== null && (
                  <span className={cn(
                    "flex items-center gap-1 text-xs font-mono font-medium",
                    isUp ? "text-[#10B981]" : "text-[#F43F5E]"
                  )}>
                    {isUp ? <TrendingUp className="size-3" /> : <TrendingDown className="size-3" />}
                    {isUp ? "+" : ""}{t.changePct.toFixed(2)}%
                  </span>
                )}
              </div>
            )}
          </GlassCard>
        )
      })}
    </div>
  )
}
