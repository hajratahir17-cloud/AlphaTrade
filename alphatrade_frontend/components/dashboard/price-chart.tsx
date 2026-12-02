"use client"

import { useState, useMemo, useEffect } from "react"
import { GlassCard, GlassCardHeader, GlassCardTitle } from "@/components/layout/glass-card"
import { ChartContainer, ChartTooltip, ChartTooltipContent } from "@/components/ui/chart"
import { Area, XAxis, YAxis, ResponsiveContainer, ComposedChart } from "recharts"
import { api, formatUSD, type PricePoint } from "@/lib/api"
import { useSignalReport } from "@/lib/use-signal-report"
import { motion } from "framer-motion"
import { cn } from "@/lib/utils"
import { TrendingUp, TrendingDown, Activity } from "lucide-react"

type TimeRange = "1W" | "1M" | "3M"

const timeRangeConfig: Record<TimeRange, number> = {
  "1W": 7,
  "1M": 30,
  "3M": 90,
}

const chartConfig = {
  price: { label: "Price", color: "#FFFFFF" },
}

export function PriceChart() {
  const [timeRange, setTimeRange] = useState<TimeRange>("1M")
  const [priceHistory, setPriceHistory] = useState<PricePoint[]>([])
  const [historyError, setHistoryError] = useState<string | null>(null)
  const { report, error: signalError } = useSignalReport()
  const error = historyError ?? signalError

  useEffect(() => {
    api.getPriceHistory(90).then(setPriceHistory).catch((e) => setHistoryError(String(e)))
  }, [])

  const chartData = useMemo(() => {
    const days = timeRangeConfig[timeRange]
    return priceHistory.slice(-days).map((point) => ({
      date: new Date(point.date).toLocaleDateString("en-US", { month: "short", day: "numeric" }),
      displayPrice: point.close,
    }))
  }, [priceHistory, timeRange])

  const currentPrice = priceHistory.length > 0 ? priceHistory[priceHistory.length - 1].close : 0
  const previousPrice = priceHistory.length > 7 ? priceHistory[priceHistory.length - 8].close : currentPrice
  const priceChange = previousPrice ? ((currentPrice - previousPrice) / previousPrice) * 100 : 0
  const isPositive = priceChange >= 0

  if (error) {
    return (
      <GlassCard className="col-span-full lg:col-span-2" delay={0}>
        <p className="text-sm text-[#F43F5E]">Could not reach the backend: {error}</p>
      </GlassCard>
    )
  }

  return (
    <GlassCard className="col-span-full lg:col-span-2" delay={0}>
      <GlassCardHeader>
        <div className="flex flex-col gap-2">
          <div className="flex items-center gap-3">
            <motion.div
              animate={{ scale: [1, 1.1, 1], opacity: [1, 0.8, 1] }}
              transition={{ duration: 2, repeat: Infinity }}
              className="flex size-10 items-center justify-center rounded-xl bg-[rgba(255,107,0,0.2)] border border-[rgba(255,107,0,0.3)]"
            >
              <Activity className="size-5 text-[#FF6B00]" />
            </motion.div>
            <div>
              <GlassCardTitle>XAU / USD</GlassCardTitle>
              <p className="text-sm text-muted-foreground">Gold Spot Price (real daily closes)</p>
            </div>
          </div>
          <div className="flex items-baseline gap-4 mt-2 flex-wrap">
            <motion.span
              key={currentPrice}
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              className="text-3xl font-bold font-mono"
            >
              {formatUSD(currentPrice)}
            </motion.span>
            <motion.div
              initial={{ opacity: 0, scale: 0.8 }}
              animate={{ opacity: 1, scale: 1 }}
              className={cn(
                "flex items-center gap-1 px-2.5 py-1 rounded-full text-sm font-medium",
                isPositive
                  ? "bg-[rgba(16,185,129,0.2)] text-[#10B981]"
                  : "bg-[rgba(244,63,94,0.2)] text-[#F43F5E]"
              )}
            >
              {isPositive ? <TrendingUp className="size-4" /> : <TrendingDown className="size-4" />}
              {isPositive ? "+" : ""}{priceChange.toFixed(2)}%
            </motion.div>
            {report && (
              <div className="flex items-center gap-2 text-xs">
                <span className="text-muted-foreground">Next-day signal:</span>
                <span className={cn(
                  "font-bold",
                  report.price.direction === "UP" ? "text-[#10B981]" : "text-[#F43F5E]"
                )}>
                  {report.price.direction} ({(report.price.confidence * 100).toFixed(0)}%)
                </span>
              </div>
            )}
          </div>
        </div>

        <div className="relative flex items-center glass-subtle rounded-full p-1">
          {(["1W", "1M", "3M"] as TimeRange[]).map((range) => (
            <button
              key={range}
              onClick={() => setTimeRange(range)}
              className={cn(
                "relative px-4 py-1.5 text-sm font-medium rounded-full transition-colors z-10",
                timeRange === range ? "text-[#1A1A1A]" : "text-muted-foreground hover:text-foreground"
              )}
            >
              {timeRange === range && (
                <motion.div
                  layoutId="timeRangePill"
                  className="absolute inset-0 bg-[#FF6B00] rounded-full -z-10 glow-accent-sm"
                  transition={{ type: "spring", stiffness: 500, damping: 35 }}
                />
              )}
              {range}
            </button>
          ))}
        </div>
      </GlassCardHeader>

      <motion.div
        initial={{ opacity: 0, y: 20 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ delay: 0.3, duration: 0.5 }}
      >
        <ChartContainer config={chartConfig} className="h-[320px] w-full">
          <ResponsiveContainer width="100%" height="100%">
            <ComposedChart data={chartData} margin={{ top: 10, right: 10, left: 0, bottom: 0 }}>
              <defs>
                <linearGradient id="priceGradient" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="#FFFFFF" stopOpacity={0.35} />
                  <stop offset="50%" stopColor="#FFFFFF" stopOpacity={0.12} />
                  <stop offset="100%" stopColor="#FFFFFF" stopOpacity={0} />
                </linearGradient>
                <filter id="glow" x="-50%" y="-50%" width="200%" height="200%">
                  <feGaussianBlur stdDeviation="2" result="coloredBlur" />
                  <feMerge>
                    <feMergeNode in="coloredBlur" />
                    <feMergeNode in="SourceGraphic" />
                  </feMerge>
                </filter>
              </defs>

              <XAxis
                dataKey="date"
                axisLine={false}
                tickLine={false}
                tick={{ fill: "#A3A3A3", fontSize: 12 }}
                tickMargin={12}
              />
              <YAxis
                domain={["auto", "auto"]}
                axisLine={false}
                tickLine={false}
                tick={{ fill: "#A3A3A3", fontSize: 12 }}
                tickFormatter={(value) => `$${(value / 1000).toFixed(1)}K`}
                width={55}
              />

              <ChartTooltip
                content={
                  <ChartTooltipContent
                    className="glass-heavy border-[rgba(0,0,0,0.1)]"
                    formatter={(value) => (
                      <div className="flex items-center gap-2">
                        <div className="size-2.5 rounded-full" style={{ backgroundColor: "#FFFFFF" }} />
                        <span className="text-muted-foreground">Price:</span>
                        <span className="font-mono font-semibold text-foreground">
                          {formatUSD(value as number)}
                        </span>
                      </div>
                    )}
                  />
                }
              />

              <Area
                type="monotone"
                dataKey="displayPrice"
                stroke="#FFFFFF"
                strokeWidth={3}
                fill="url(#priceGradient)"
                dot={false}
                activeDot={{
                  r: 6, fill: "#FFFFFF", stroke: "#0A0A0A", strokeWidth: 2,
                  style: { filter: "drop-shadow(0 0 6px rgba(255,255,255,0.6))" },
                }}
                style={{ filter: "url(#glow)" }}
              />
            </ComposedChart>
          </ResponsiveContainer>
        </ChartContainer>
      </motion.div>

      {report && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          transition={{ delay: 0.5 }}
          className="flex items-center justify-center gap-6 mt-4 pt-4 border-t border-[#2A2A2A] flex-wrap text-xs text-muted-foreground"
        >
          <span>Next-day: <b className={report.price.direction === "UP" ? "text-[#10B981]" : "text-[#F43F5E]"}>{report.price.direction}</b></span>
          <span>5-min: <b className={report.five_min.direction === "UP" ? "text-[#10B981]" : "text-[#F43F5E]"}>{report.five_min.direction}</b></span>
          <span>Sentiment: <b>{report.sentiment?.collective_sentiment ?? "N/A"}</b></span>
        </motion.div>
      )}
    </GlassCard>
  )
}
