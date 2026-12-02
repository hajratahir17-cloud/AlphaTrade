"use client"

import { GlassCard } from "@/components/layout/glass-card"
import { cn } from "@/lib/utils"
import { useSignalReport } from "@/lib/use-signal-report"

// Real risk score, not decorative: 0 = no risk reduction currently
// applied (crisis_multiplier * health_multiplier = 1.0, both NORMAL/
// HEALTHY), 100 = both multipliers maxed out toward their floor. This
// is the exact same number driving the real position-size shrinkage
// shown on the Risk page - just visualized as a gauge here.
export function RiskScoreGauge() {
  const { report, error } = useSignalReport()

  if (error) {
    return (
      <GlassCard className="p-4">
        <p className="text-sm text-[#F43F5E]">Could not reach the backend: {error}</p>
      </GlassCard>
    )
  }

  const riskScore = report ? Math.round((1 - report.final_risk_multiplier) * 100) : 0
  const clamped = Math.min(100, Math.max(0, riskScore))

  return (
    <GlassCard className="p-5">
      <p className="text-lg font-bold text-white">Portfolio</p>
      <p className="text-lg font-bold text-white mb-1">Risk Score</p>
      <p className="text-[10px] text-muted-foreground mb-4">
        {report ? `Updated just now - crisis ${report.crisis_mode.status}, signal ${report.signal_health.status}` : "Loading..."}
      </p>

      <div className="relative h-2 rounded-full bg-[#2A2A2A] overflow-hidden mb-2">
        <div
          className={cn("h-full rounded-full transition-all", clamped < 20 ? "bg-[#10B981]" : clamped < 50 ? "bg-[#EAB308]" : "bg-[#F43F5E]")}
          style={{ width: `${Math.max(4, clamped)}%` }}
        />
      </div>
      <div className="flex items-center justify-between text-[10px] text-muted-foreground mb-4">
        <span>Low Risk</span>
        <span>High Risk</span>
      </div>

      {report && (
        <div className="grid grid-cols-2 gap-3 text-xs border-t border-[#2A2A2A] pt-3">
          <div>
            <p className="text-[10px] text-muted-foreground">VIX</p>
            <p className="font-mono font-bold text-white">{report.crisis_mode.vix?.toFixed(1) ?? "N/A"}</p>
          </div>
          <div>
            <p className="text-[10px] text-muted-foreground">Live accuracy</p>
            <p className="font-mono font-bold text-white">
              {report.signal_health.live_accuracy !== null ? `${(report.signal_health.live_accuracy * 100).toFixed(0)}%` : "N/A"}
            </p>
          </div>
        </div>
      )}
    </GlassCard>
  )
}
