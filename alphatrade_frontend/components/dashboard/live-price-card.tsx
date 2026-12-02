"use client"

import { useEffect, useRef, useState } from "react"
import { GlassCard, GlassCardHeader, GlassCardTitle } from "@/components/layout/glass-card"
import { api } from "@/lib/api"
import { cn } from "@/lib/utils"
import { Activity, TrendingUp, TrendingDown } from "lucide-react"
import { motion, AnimatePresence, useReducedMotion } from "framer-motion"

// Real-time tick display, backed by Binance's public PAXG/USDT ticker
// (no API key, no rate-limit budget - see live_price_feed.py). Polls
// every 3s, same pattern as SentimentCard's polling but much faster
// since there's no per-day call quota to protect here.
export function LivePriceCard() {
  const prefersReducedMotion = useReducedMotion()
  const [price, setPrice] = useState<number | null>(null)
  const [source, setSource] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [tickDirection, setTickDirection] = useState<"up" | "down" | null>(null)
  const prevPriceRef = useRef<number | null>(null)

  useEffect(() => {
    const fetchPrice = () => {
      api
        .getLivePrice()
        .then((res) => {
          if (prevPriceRef.current !== null) {
            if (res.price > prevPriceRef.current) setTickDirection("up")
            else if (res.price < prevPriceRef.current) setTickDirection("down")
          }
          prevPriceRef.current = res.price
          setPrice(res.price)
          setSource(res.source)
          setError(null)
        })
        .catch((e) => setError(String(e)))
    }
    fetchPrice()
    const interval = setInterval(fetchPrice, 3_000)
    return () => clearInterval(interval)
  }, [])

  return (
    <GlassCard delay={0.5} className="font-mono">
      <GlassCardHeader>
        <div className="flex items-center gap-3">
          <motion.div
            animate={prefersReducedMotion ? {} : { opacity: [1, 0.4, 1] }}
            transition={{ duration: 1.6, repeat: Infinity }}
            className="flex size-10 items-center justify-center rounded-xl bg-[rgba(16,185,129,0.2)] border border-[rgba(16,185,129,0.3)]"
          >
            <Activity className="size-5 text-[#10B981]" />
          </motion.div>
          <div>
            <GlassCardTitle>Live Gold Price</GlassCardTitle>
            <p className="text-sm text-muted-foreground">XAU/USD (via PAXG/USDT)</p>
          </div>
        </div>
      </GlassCardHeader>

      {error ? (
        <p className="text-sm text-[#F43F5E]">Could not reach the backend: {error}</p>
      ) : price === null ? (
        <p className="text-sm text-muted-foreground">Connecting to live feed...</p>
      ) : (
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <AnimatePresence mode="wait">
              <motion.span
                key={price}
                initial={{ opacity: 0, y: tickDirection === "up" ? 6 : -6 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0 }}
                transition={{ duration: 0.2 }}
                className={cn(
                  "text-3xl font-bold",
                  tickDirection === "up" ? "text-[#10B981]" : tickDirection === "down" ? "text-[#F43F5E]" : "text-white"
                )}
              >
                ${price.toFixed(2)}
              </motion.span>
            </AnimatePresence>
            {tickDirection === "up" && <TrendingUp className="size-4 text-[#10B981]" />}
            {tickDirection === "down" && <TrendingDown className="size-4 text-[#F43F5E]" />}
          </div>
          <div className="flex items-center gap-1.5 text-[11px] text-muted-foreground">
            <span className="size-1.5 rounded-full bg-[#10B981] animate-pulse motion-reduce:animate-none" />
            LIVE &middot; {source}
          </div>
        </div>
      )}
    </GlassCard>
  )
}
