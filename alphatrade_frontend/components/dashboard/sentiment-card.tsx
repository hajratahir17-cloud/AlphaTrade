"use client"

import { useEffect, useState } from "react"
import { useWallet } from "@solana/wallet-adapter-react"
import { GlassCard, GlassCardHeader, GlassCardTitle } from "@/components/layout/glass-card"
import { useSignalReport } from "@/lib/use-signal-report"
import { api } from "@/lib/api"
import { cn } from "@/lib/utils"
import { TrendingUp, TrendingDown, Zap, ChevronDown } from "lucide-react"
import { motion } from "framer-motion"

type ViewTimeframe = "5min" | "15min" | "30min" | "nextday"

const TIMEFRAME_OPTIONS: { key: ViewTimeframe; label: string }[] = [
  { key: "5min", label: "5 Min" },
  { key: "15min", label: "15 Min" },
  { key: "30min", label: "30 Min" },
  { key: "nextday", label: "Next Day" },
]

export function SentimentCard() {
  const { report, error } = useSignalReport()
  const { publicKey, connected } = useWallet()
  const isConnected = connected || !!publicKey

  // /api/signal has no tier gating of its own (it serves several
  // BASIC-tier consumers too - the chart, the risk gauge, etc.), so the
  // sentiment section specifically is gated here on the client instead -
  // sentiment analysis is a PRO+ feature per the pricing tiers.
  const [tier, setTier] = useState<"NONE" | "BASIC" | "PRO" | "PREMIUM" | null>(null)
  useEffect(() => {
    if (!publicKey) {
      // Only clear a resolved tier on a genuine disconnect, not a momentary
      // publicKey flicker while `connected` is still true.
      if (!isConnected) setTier(null)
      return
    }
    api.getSubscription(publicKey.toBase58()).then((s) => setTier(s.tier)).catch(() => {})
  }, [publicKey, isConnected])
  const hasSentimentAccess = tier === "PRO" || tier === "PREMIUM"

  return (
    <GlassCard delay={1} className="font-mono">
      <GlassCardHeader>
        <div className="flex items-center gap-3">
          <motion.div
            whileHover={{ scale: 1.1, rotate: 5 }}
            className="flex size-10 items-center justify-center rounded-xl bg-[rgba(255,107,0,0.2)] border border-[rgba(255,107,0,0.3)]"
          >
            <Zap className="size-5 text-[#FF6B00]" />
          </motion.div>
          <div>
            <GlassCardTitle>Market Intelligence</GlassCardTitle>
            <p className="text-sm text-muted-foreground">Real Model Signals</p>
          </div>
        </div>
      </GlassCardHeader>

      <div className="flex items-center justify-between border-b border-[#2A2A2A] pb-3 mb-4">
        <span className="text-xs text-muted-foreground">MKTINT</span>
        <span className="text-xs text-muted-foreground">XAU/USD</span>
      </div>

      {error ? (
        <p className="text-sm text-[#F43F5E]">Could not reach the backend: {error}</p>
      ) : !report ? (
        <p className="text-sm text-muted-foreground">Loading real signal...</p>
      ) : (
        <SentimentCardBody report={report} hasSentimentAccess={hasSentimentAccess} />
      )}
    </GlassCard>
  )
}

function SentimentCardBody({
  report,
  hasSentimentAccess,
}: {
  report: NonNullable<ReturnType<typeof useSignalReport>["report"]>
  hasSentimentAccess: boolean
}) {
  const [viewTimeframe, setViewTimeframe] = useState<ViewTimeframe>("nextday")
  const [showDetails, setShowDetails] = useState(false)

  // Each timeframe is its own separate model (see the Dashboard chat
  // history: 5/15/30-min and next-day never feed into each other) - this
  // just lets the user pick WHICH one's own call to look at. It does not
  // change what actually drives the backend's real BUY/SELL decision or
  // position sizing below (that stays next-day-only, per driven_by) -
  // this is a view into each model's own signal, not a control over the
  // system's real trading logic.
  const fifteenMinOk = "direction" in report.fifteen_min ? report.fifteen_min : null
  const thirtyMinOk = "direction" in report.thirty_min ? report.thirty_min : null
  const selected = {
    "5min": report.five_min,
    "15min": fifteenMinOk,
    "30min": thirtyMinOk,
    "nextday": report.price,
  }[viewTimeframe]

  const signal = selected ? (selected.direction === "UP" ? "BUY" : "SELL") : report.action
  const signalColor = signal === "BUY" ? "#10B981" : "#F43F5E"
  const confidence = selected ? selected.confidence : report.price.confidence
  const isNextDayView = viewTimeframe === "nextday"
  // "Stress" reuses the real VIX-based crisis reading, scaled 0-100
  const stress = report.crisis_mode.vix !== null ? Math.min(100, Math.round(report.crisis_mode.vix * 1.5)) : 0

  const todayStr = new Date().toISOString().slice(0, 10)
  // Note: sentiment is deliberately excluded from this list - it does not
  // drive the decision (see SentimentAnalysisCard below for its own display).
  const factors = [
    {
      name: "Price Model (next-day)",
      score: report.price.direction === "UP" ? report.price.confidence : -report.price.confidence,
      label: report.price.direction,
      asOf: report.price.as_of?.slice(0, 10),
    },
    {
      name: "Price Model (5-min)",
      score: report.five_min.direction === "UP" ? report.five_min.confidence : -report.five_min.confidence,
      label: report.five_min.direction,
      asOf: report.five_min.as_of?.slice(0, 10),
    },
    ...("direction" in report.fifteen_min
      ? [
          {
            name: "Price Model (15-min)",
            score: report.fifteen_min.direction === "UP" ? report.fifteen_min.confidence : -report.fifteen_min.confidence,
            label: report.fifteen_min.direction,
            asOf: report.fifteen_min.as_of?.slice(0, 10),
          },
        ]
      : []),
    ...("direction" in report.thirty_min
      ? [
          {
            name: "Price Model (30-min)",
            score: report.thirty_min.direction === "UP" ? report.thirty_min.confidence : -report.thirty_min.confidence,
            label: report.thirty_min.direction,
            asOf: report.thirty_min.as_of?.slice(0, 10),
          },
        ]
      : []),
  ]

  return (
    <>
      {/* Pick which timeframe's own signal to view - each one is a
          separate model with its own call; switching here doesn't change
          the system's real decision, just which model's view you're
          looking at. */}
      <div className="grid grid-cols-4 gap-1 p-1 mb-4 rounded-lg glass-subtle">
        {TIMEFRAME_OPTIONS.map((opt) => (
          <button
            key={opt.key}
            onClick={() => setViewTimeframe(opt.key)}
            className={cn(
              "py-1.5 rounded-md text-[11px] font-bold transition-colors",
              viewTimeframe === opt.key
                ? "bg-[#FF6B00] text-white"
                : "text-muted-foreground hover:text-white"
            )}
          >
            {opt.label}
          </button>
        ))}
      </div>

      {!selected && !isNextDayView ? (
        <div className="py-6 text-center">
          <p className="text-sm text-muted-foreground">This timeframe&apos;s signal is temporarily unavailable.</p>
        </div>
      ) : (
      <div className="grid grid-cols-3 gap-4 mb-4">
        <div className="text-center">
          <p className="text-[11px] text-muted-foreground mb-1">SIGNAL</p>
          <p className="text-2xl font-bold" style={{ color: signalColor }}>
            {signal}
          </p>
        </div>

        <div className="text-center border-x border-[#2A2A2A]">
          <p className="text-[11px] text-muted-foreground mb-1">CONF</p>
          <p className="text-2xl font-bold text-white">
            {(confidence * 100).toFixed(0)}
            <span className="text-sm text-muted-foreground">%</span>
          </p>
        </div>

        <div className="text-center">
          <p className="text-[11px] text-muted-foreground mb-1">STRESS</p>
          <p className={cn(
            "text-2xl font-bold",
            stress > 70 ? "text-[#F43F5E]" : stress > 40 ? "text-[#EAB308]" : "text-[#10B981]"
          )}>
            {stress}
          </p>
        </div>
      </div>
      )}

      <div className="border-t border-[#2A2A2A] mt-4 pt-3">
        <div className="flex items-center justify-between text-[11px]">
          <span className="text-muted-foreground">DRIVEN BY</span>
          <span className="text-[#FF6B00] font-bold uppercase">{report.driven_by}</span>
        </div>
      </div>

      <button
        onClick={() => setShowDetails((v) => !v)}
        className="w-full flex items-center justify-center gap-1.5 mt-3 py-2 rounded-lg glass-subtle text-[11px] text-muted-foreground hover:text-white transition-colors"
      >
        {showDetails ? "Hide details" : "Show details (factors, track record, sentiment)"}
        <ChevronDown className={cn("size-3 transition-transform", showDetails && "rotate-180")} />
      </button>

      {showDetails && (
      <>
      <div className="border-t border-[#2A2A2A] mt-3 mb-4" />

      <div>
        <div className="flex items-center justify-between text-[11px] text-muted-foreground border-b border-[#2A2A2A] pb-2 mb-2">
          <span>FACTOR</span>
          <span>SIGNAL</span>
        </div>

        <div className="space-y-2">
          {factors.map((factor) => (
            <div key={factor.name} className="flex items-center justify-between py-1">
              <div className="flex items-center gap-2">
                {factor.score >= 0 ? (
                  <TrendingUp className="size-3 text-[#10B981]" />
                ) : (
                  <TrendingDown className="size-3 text-[#F43F5E]" />
                )}
                <span className="text-xs text-white">{factor.name}</span>
                {factor.asOf && (
                  <span className={cn(
                    "text-[11px]",
                    factor.asOf === todayStr ? "text-muted-foreground" : "text-[#EAB308]"
                  )}>
                    (as of {factor.asOf}{factor.asOf !== todayStr ? " - stale" : ""})
                  </span>
                )}
              </div>
              <span className={cn(
                "text-xs font-bold",
                factor.score >= 0 ? "text-[#10B981]" : "text-[#F43F5E]"
              )}>
                {factor.label}
              </span>
            </div>
          ))}
        </div>
      </div>

      {/* 5-min signal's own live track record - each real prediction,
          checked against what actually happened 5 real minutes later.
          Answers "has it actually been right lately" instead of just
          showing a backtest number nobody can verify in real time. */}
      <div className="border-t border-[#2A2A2A] mt-4 pt-3">
        <div className="flex items-center justify-between text-[11px] text-muted-foreground mb-2">
          <span>5-MIN SIGNAL LIVE TRACK RECORD</span>
          <span className={cn(
            "font-bold uppercase",
            report.five_min_health.status === "HEALTHY" ? "text-[#10B981]"
              : report.five_min_health.status === "DEGRADED" ? "text-[#EAB308]"
              : report.five_min_health.status === "CRITICAL" ? "text-[#F43F5E]"
              : "text-muted-foreground"
          )}>
            {report.five_min_health.live_accuracy !== null
              ? `${(report.five_min_health.live_accuracy * 100).toFixed(0)}% live`
              : report.five_min_health.status.replace("_", " ")}
          </span>
        </div>

        {report.five_min_recent.length > 0 && (
          <div className="flex items-center gap-1.5 flex-wrap mb-2">
            {[...report.five_min_recent].reverse().map((p) => (
              <div
                key={p.predicted_at}
                title={`${p.predicted_at} - predicted ${p.predicted_direction}${p.actual_direction ? `, actual ${p.actual_direction}` : " (waiting for next bar...)"}`}
                className={cn(
                  "flex items-center justify-center size-5 rounded-full text-[10px] font-bold",
                  p.status === "correct" ? "bg-[#10B981]/20 text-[#10B981]"
                    : p.status === "wrong" ? "bg-[#F43F5E]/20 text-[#F43F5E]"
                    : "bg-[#EAB308]/15 text-[#EAB308] animate-pulse"
                )}
              >
                {p.status === "correct" ? "✓" : p.status === "wrong" ? "✗" : "⋯"}
              </div>
            ))}
          </div>
        )}

      </div>

      {/* Sentiment Analysis - informational only, does not drive the decision above.
          An honest re-test found news sentiment has no real directional edge, so
          it's shown here purely as what the news is saying, not as a trade signal. */}
      {report.sentiment && hasSentimentAccess && (
        <div className="border-t border-[#2A2A2A] mt-4 pt-3">
          <div className="flex items-center justify-between text-[11px] text-muted-foreground mb-2">
            <span>SENTIMENT ANALYSIS (informational, not a trade signal)</span>
            <span>{report.sentiment.n_headlines} headlines</span>
          </div>

          <div className="flex items-center justify-between mb-3">
            <span className="text-xs text-white">Collective sentiment</span>
            <span className={cn(
              "text-xs font-bold uppercase",
              report.sentiment.collective_sentiment === "POSITIVE" ? "text-[#10B981]"
                : report.sentiment.collective_sentiment === "NEGATIVE" ? "text-[#F43F5E]"
                : "text-muted-foreground"
            )}>
              {report.sentiment.collective_sentiment}
            </span>
          </div>

          {/* What sentiment ALONE would say, if you used it as a signal -
              POSITIVE->BUY, NEGATIVE->SELL, NEUTRAL->HOLD. Shown purely to
              answer "what's the sentiment-only call", NOT as something to
              act on: an honest walk-forward re-test (2018-2020 headlines,
              n=605 days) found sentiment has a NEGATIVE edge as a trading
              signal, which is exactly why it's excluded from the real
              decision above. */}
          <div className="flex items-center justify-between mb-3 pb-3 border-b border-[#2A2A2A]">
            <span className="text-xs text-white">Sentiment-only decision</span>
            <span className={cn(
              "text-xs font-bold uppercase",
              report.sentiment.collective_sentiment === "POSITIVE" ? "text-[#10B981]"
                : report.sentiment.collective_sentiment === "NEGATIVE" ? "text-[#F43F5E]"
                : "text-[#EAB308]"
            )}>
              {report.sentiment.collective_sentiment === "POSITIVE" ? "BUY"
                : report.sentiment.collective_sentiment === "NEGATIVE" ? "SELL"
                : "HOLD"}
            </span>
          </div>
          <p className="text-[11px] text-muted-foreground -mt-2 mb-3">
            Not reliable - tested honestly and found to have a negative edge, which is why it does not drive the real decision above.
          </p>

          <div className="grid grid-cols-3 gap-2 text-center mb-3">
            <div>
              <p className="text-[11px] text-muted-foreground">POSITIVE</p>
              <p className="text-sm font-bold text-[#10B981]">{report.sentiment.collective_breakdown.POSITIVE}</p>
            </div>
            <div>
              <p className="text-[11px] text-muted-foreground">NEGATIVE</p>
              <p className="text-sm font-bold text-[#F43F5E]">{report.sentiment.collective_breakdown.NEGATIVE}</p>
            </div>
            <div>
              <p className="text-[11px] text-muted-foreground">NEUTRAL</p>
              <p className="text-sm font-bold text-muted-foreground">{report.sentiment.collective_breakdown.NEUTRAL}</p>
            </div>
          </div>

          <div className="space-y-2.5 max-h-48 overflow-y-auto">
            {report.sentiment.individual_headlines.map((h, i) => (
              <div key={i} className="flex items-start gap-2 text-[13px] leading-snug">
                <span className={cn(
                  "shrink-0 font-bold uppercase",
                  h.sentiment === "POSITIVE" ? "text-[#10B981]"
                    : h.sentiment === "NEGATIVE" ? "text-[#F43F5E]"
                    : "text-muted-foreground"
                )}>
                  [{h.sentiment[0]}]
                </span>
                <span className="text-white/90">{h.headline}</span>
              </div>
            ))}
          </div>
        </div>
      )}
      </>
      )}
    </>
  )
}
