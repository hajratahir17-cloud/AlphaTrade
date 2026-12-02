"use client"

import { formatUSD, type Candle, type SignalReport } from "@/lib/api"
import { cn } from "@/lib/utils"
import { TrendingUp, TrendingDown, Activity } from "lucide-react"

interface DashboardPreviewProps {
  candles: Candle[] | null
  signal: SignalReport | null
}

/**
 * A single, realistic dashboard preview inside a laptop-screen frame -
 * replaces the three separate floating cards. Shows the real candlestick
 * chart (genuine OHLC from /api/candlestick-history) and today's real
 * signal (from /api/signal) in a condensed layout matching the actual
 * dashboard's look. No fabricated prices or stats - if the data hasn't
 * loaded yet, sections render empty rather than inventing numbers.
 */
export function DashboardPreview({ candles, signal }: DashboardPreviewProps) {
  const latest = candles && candles.length > 0 ? candles[candles.length - 1] : null
  const prev = candles && candles.length > 1 ? candles[candles.length - 2] : null
  const changePct = latest && prev ? ((latest.close - prev.close) / prev.close) * 100 : null

  return (
    <div className="w-full max-w-5xl mx-auto px-4">
      {/* Laptop bezel */}
      <div className="rounded-t-2xl border border-[#2A2A2A] border-b-0 bg-[#0D0D0D] p-2 sm:p-3 shadow-[0_-20px_80px_rgba(255,107,0,0.08)]">
        <div className="flex justify-center mb-2">
          <div className="size-1.5 rounded-full bg-[#2A2A2A]" />
        </div>

        {/* Screen content - the actual dashboard preview */}
        <div className="rounded-lg overflow-hidden border border-[#1F1F1F] bg-[#0A0A0A]">
          {/* Compact header bar */}
          <div className="flex items-center justify-between px-4 py-2.5 border-b border-[#1F1F1F]">
            <div className="flex items-center gap-3">
              <span className="text-xs font-semibold text-white">XAU / USD</span>
              {latest && (
                <span className="text-xs font-mono font-bold text-white">{formatUSD(latest.close)}</span>
              )}
              {changePct !== null && (
                <span className={cn(
                  "text-[11px] font-mono flex items-center gap-0.5",
                  changePct >= 0 ? "text-[#10B981]" : "text-[#F43F5E]"
                )}>
                  {changePct >= 0 ? <TrendingUp className="size-3" /> : <TrendingDown className="size-3" />}
                  {changePct >= 0 ? "+" : ""}{changePct.toFixed(2)}%
                </span>
              )}
            </div>
            <div className="hidden sm:flex items-center gap-1">
              {["1M", "3M", "6M", "1Y"].map((label) => (
                <span
                  key={label}
                  className={cn(
                    "text-[10px] px-2 py-1 rounded-full",
                    label === "3M" ? "bg-[#FF6B00] text-[#1A1A1A] font-semibold" : "text-muted-foreground"
                  )}
                >
                  {label}
                </span>
              ))}
            </div>
          </div>

          {/* Main area: real candlestick chart + compact signal panel */}
          <div className="grid grid-cols-1 sm:grid-cols-[1fr_200px]">
            <div className="p-3 sm:p-4">
              {candles && candles.length > 1 ? (
                <MiniCandles candles={candles} />
              ) : (
                <div className="h-48 sm:h-64" />
              )}
            </div>

            <div className="border-t sm:border-t-0 sm:border-l border-[#1F1F1F] p-3 sm:p-4 space-y-3">
              <div className="flex items-center gap-1.5 text-[10px] text-muted-foreground uppercase font-mono">
                <Activity className="size-3 text-[#FF6B00]" />
                Market Intelligence
              </div>
              {signal ? (
                <>
                  <div>
                    <p className="text-[10px] text-muted-foreground mb-0.5">Signal</p>
                    <p className={cn("text-lg font-bold", signal.action === "BUY" ? "text-[#10B981]" : "text-[#F43F5E]")}>
                      {signal.action}
                    </p>
                  </div>
                  <div>
                    <p className="text-[10px] text-muted-foreground mb-0.5">Confidence</p>
                    <p className="text-sm font-mono font-semibold text-white">
                      {Math.round((signal.driven_by === "sentiment" ? (signal.sentiment?.confidence ?? 0) : signal.price.confidence) * 100)}%
                    </p>
                  </div>
                  <div className="pt-2 border-t border-[#1F1F1F]">
                    <p className="text-[10px] text-muted-foreground">
                      Driven by <span className="text-white capitalize">{signal.driven_by}</span>
                    </p>
                  </div>
                </>
              ) : (
                <div className="h-24" />
              )}
            </div>
          </div>
        </div>
      </div>

      {/* Laptop base */}
      <div className="h-3 sm:h-4 rounded-b-xl bg-gradient-to-b from-[#1A1A1A] to-[#0D0D0D] border border-[#2A2A2A] border-t-0" />
      <div className="mx-auto h-1.5 w-24 sm:w-32 rounded-b-xl bg-[#1A1A1A]" />
    </div>
  )
}

function MiniCandles({ candles }: { candles: Candle[] }) {
  const visible = candles.slice(-40)
  const highs = visible.map((c) => c.high)
  const lows = visible.map((c) => c.low)
  const max = Math.max(...highs)
  const min = Math.min(...lows)
  const range = max - min || 1

  const w = 500
  const h = 220
  const slot = w / visible.length
  const bodyWidth = Math.max(slot * 0.55, 1.5)

  const y = (v: number) => h - ((v - min) / range) * h

  return (
    <svg viewBox={`0 0 ${w} ${h}`} className="w-full h-48 sm:h-64" preserveAspectRatio="none">
      {visible.map((c, i) => {
        const x = i * slot + slot / 2
        const up = c.close >= c.open
        const color = up ? "#10B981" : "#F43F5E"
        const bodyTop = y(Math.max(c.open, c.close))
        const bodyBottom = y(Math.min(c.open, c.close))
        return (
          <g key={i}>
            <line x1={x} x2={x} y1={y(c.high)} y2={y(c.low)} stroke={color} strokeWidth={1} />
            <rect
              x={x - bodyWidth / 2}
              y={bodyTop}
              width={bodyWidth}
              height={Math.max(bodyBottom - bodyTop, 1)}
              fill={color}
            />
          </g>
        )
      })}
    </svg>
  )
}
