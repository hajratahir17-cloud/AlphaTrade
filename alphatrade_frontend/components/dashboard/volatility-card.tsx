"use client"

import { GlassCard, GlassCardHeader, GlassCardTitle } from "@/components/layout/glass-card"
import { type VolatilityRegime } from "@/lib/api"
import { useSignalReport } from "@/lib/use-signal-report"
import { cn } from "@/lib/utils"
import { Activity, Expand, Shrink } from "lucide-react"

// Volatility does NOT predict direction (up/down) - only whether price
// swings are likely to get bigger (EXPANSION) or smaller (COMPRESSION)
// than recently. Shown separately from the BUY/SELL signal on purpose,
// since it answers a different question (how much) rather than (which way).
function RegimeBlock({ title, timeframe, data }: {
  title: string
  timeframe: string
  data: VolatilityRegime | { status: "ERROR"; message: string } | null
}) {
  if (!data || "status" in data) {
    return (
      <div className="flex-1">
        <p className="text-xs text-muted-foreground mb-2">{title} ({timeframe})</p>
        <p className="text-xs text-muted-foreground">
          {data && "message" in data ? data.message : "Unavailable"}
        </p>
      </div>
    )
  }

  const isExpansion = data.regime === "EXPANSION"
  const recentMove = data.recent_daily_move_pct ?? data.recent_move_pct ?? 0

  return (
    <div className="flex-1">
      <p className="text-xs text-muted-foreground mb-2">{title} ({timeframe})</p>
      <div className="flex items-center gap-2 mb-2">
        {isExpansion ? (
          <Expand className="size-4 text-[#FBBF24]" />
        ) : (
          <Shrink className="size-4 text-[#22D3EE]" />
        )}
        <span className={cn("text-lg font-bold font-mono", isExpansion ? "text-[#FBBF24]" : "text-[#22D3EE]")}>
          {data.regime}
        </span>
        <span className="text-xs text-muted-foreground">({(data.confidence * 100).toFixed(0)}%)</span>
      </div>
      <div className="text-xs text-muted-foreground space-y-0.5">
        <p>Recent: <span className="text-white font-mono">{recentMove.toFixed(2)}%</span></p>
        <p>
          Expected: <span className="text-white font-mono">
            {data.expected_range_pct.p25.toFixed(2)}%-{data.expected_range_pct.p75.toFixed(2)}%
          </span>
        </p>
      </div>
    </div>
  )
}

export function VolatilityCard() {
  const { report, error } = useSignalReport()

  if (error) {
    return (
      <GlassCard delay={1.5} className="font-mono">
        <p className="text-sm text-[#F43F5E]">Could not reach the backend: {error}</p>
      </GlassCard>
    )
  }

  return (
    <GlassCard delay={1.5} className="font-mono">
      <GlassCardHeader>
        <div className="flex items-center gap-3">
          <div className="flex size-10 items-center justify-center rounded-xl bg-[rgba(34,211,238,0.15)] border border-[rgba(34,211,238,0.3)]">
            <Activity className="size-5 text-[#22D3EE]" />
          </div>
          <div>
            <GlassCardTitle>Volatility</GlassCardTitle>
            <p className="text-sm text-muted-foreground">How big the next moves are expected to be, not direction</p>
          </div>
        </div>
      </GlassCardHeader>

      {!report ? (
        <p className="text-sm text-muted-foreground">Loading...</p>
      ) : (
        <div className="flex gap-6">
          <RegimeBlock title="Next 3 days" timeframe="daily, 69.1% validated" data={report.volatility} />
          <div className="w-px bg-[#2A2A2A]" />
          <RegimeBlock title="Next hour" timeframe="5-min, 67.3% validated" data={report.five_min_volatility} />
        </div>
      )}
    </GlassCard>
  )
}
