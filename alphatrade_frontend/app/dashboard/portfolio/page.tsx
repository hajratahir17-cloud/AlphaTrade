"use client"

import { useEffect, useMemo, useState } from "react"
import { useWallet } from "@solana/wallet-adapter-react"
import { GlassCard } from "@/components/layout/glass-card"
import { RiskScoreGauge } from "@/components/dashboard/risk-score-gauge"
import { ChartContainer, ChartTooltip, ChartTooltipContent } from "@/components/ui/chart"
import { Area, CartesianGrid, XAxis, YAxis, ResponsiveContainer, ComposedChart, PieChart, Pie, Cell } from "recharts"
import { motion } from "framer-motion"
import {
  Wallet,
  ArrowUpRight,
  ArrowDownRight,
} from "lucide-react"
import { cn } from "@/lib/utils"
import { api, formatUSD, type ManualPortfolio } from "@/lib/api"

const STARTING_EQUITY = 100000
type TimeRange = "1W" | "1M" | "3M" | "6M" | "1Y" | "ALL"
const timeRangeConfig: Record<TimeRange, number> = { "1W": 7, "1M": 30, "3M": 90, "6M": 180, "1Y": 365, ALL: 100000 }

const containerVariants = {
  hidden: { opacity: 0 },
  visible: { opacity: 1, transition: { staggerChildren: 0.1, delayChildren: 0.2 } },
}
const itemVariants = {
  hidden: { opacity: 0, y: 20 },
  visible: { opacity: 1, y: 0, transition: { type: "spring" as const, stiffness: 100, damping: 12 } },
}

const chartConfig = {
  equity: { label: "Equity", color: "#FF6B00" },
}

export default function PortfolioPage() {
  const { publicKey } = useWallet()
  const wallet = publicKey?.toBase58() ?? null

  const [manual, setManual] = useState<ManualPortfolio | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [timeRange, setTimeRange] = useState<TimeRange>("1M")

  useEffect(() => {
    if (!wallet) return
    api.getManualPortfolio(wallet).then(setManual).catch((e) => setError(String(e)))
  }, [wallet])

  // Manual portfolio has no day-by-day equity history from the backend -
  // only a trade log. Reconstruct a real equity curve by replaying trades
  // chronologically (starting cash/gold both at zero drift from the known
  // $100,000 starting balance), valuing each point at that trade's own
  // real price - not fabricated, just derived from data that's already real.
  const manualChartData = useMemo(() => {
    if (!manual || manual.trades.length === 0) return []
    const sorted = [...manual.trades].sort(
      (a, b) => new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime()
    )
    let cash = STARTING_EQUITY
    let gold = 0
    return sorted.map((t) => {
      if (t.action === "BUY") {
        cash -= t.usd_amount
        gold += t.gold_units
      } else {
        cash += t.usd_amount
        gold -= t.gold_units
      }
      return { date: new Date(t.timestamp).toLocaleDateString(), equity: cash + gold * t.price }
    })
  }, [manual])

  const peakPoint = useMemo(() => {
    if (manualChartData.length === 0) return null
    return manualChartData.reduce((max, d) => (d.equity > max.equity ? d : max), manualChartData[0])
  }, [manualChartData])
  const peakReturnPct = peakPoint ? ((peakPoint.equity - STARTING_EQUITY) / STARTING_EQUITY) * 100 : 0

  const equityDomain = useMemo((): [number, number] => {
    if (manualChartData.length === 0) return [STARTING_EQUITY * 0.99, STARTING_EQUITY * 1.01]
    const values = manualChartData.map((d) => d.equity)
    const min = Math.min(...values)
    const max = Math.max(...values)
    return [min * 0.998, max * 1.015]
  }, [manualChartData])

  const equity = manual?.equity ?? STARTING_EQUITY
  const totalPL = equity - STARTING_EQUITY
  const returnPct = manual?.total_return_pct ?? 0
  const todaysPL = manualChartData.length > 0
    ? manualChartData[manualChartData.length - 1].equity - (manualChartData.length > 1 ? manualChartData[manualChartData.length - 2].equity : STARTING_EQUITY)
    : 0
  const todaysPLPct = manualChartData.length > 1
    ? (todaysPL / manualChartData[manualChartData.length - 2].equity) * 100
    : 0

  const goldValue = manual?.gold_value ?? 0
  const cashValue = manual?.cash ?? STARTING_EQUITY
  const goldFraction = equity > 0 ? goldValue / equity : 0
  const goldUnits = manual?.gold_units ?? 0
  const currentPrice = manual?.current_price ?? null
  const allocationData = [
    { name: "Gold", value: goldValue, color: "#FF6B00" },
    { name: "Cash", value: cashValue, color: "#2A2A2A" },
  ]

  return (
    <motion.div variants={containerVariants} initial="hidden" animate="visible" className="space-y-6">
      <motion.div variants={itemVariants} className="flex items-center gap-4">
        <div className="flex size-12 items-center justify-center rounded-2xl bg-[rgba(255,107,0,0.2)] border border-[rgba(255,107,0,0.3)]">
          <Wallet className="size-6 text-[#FF6B00]" />
        </div>
        <div>
          <h1 className="text-2xl font-bold">Portfolio</h1>
          <p className="text-[#94A3B8]">Your own manual trades, your own wallet - not the AI&apos;s automated track record</p>
        </div>
      </motion.div>

      {error && (
        <motion.div variants={itemVariants}>
          <GlassCard className="p-4"><p className="text-sm text-[#F43F5E]">Could not reach the backend: {error}</p></GlassCard>
        </motion.div>
      )}

      <motion.div variants={itemVariants} className="grid gap-6 lg:grid-cols-3">
        {/* Left: wallet value, stat cards, equity chart */}
        <div className="lg:col-span-2 space-y-6">
          <GlassCard>
            <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 mb-6">
              <div>
                <p className="text-xs text-muted-foreground mb-1">Wallet Value</p>
                <div className="flex items-baseline gap-3">
                  <span className="text-4xl font-bold font-mono text-white">{formatUSD(equity)}</span>
                  <span className={cn(
                    "flex items-center gap-1 text-sm font-mono font-medium",
                    returnPct >= 0 ? "text-[#10B981]" : "text-[#F43F5E]"
                  )}>
                    {returnPct >= 0 ? <ArrowUpRight className="size-4" /> : <ArrowDownRight className="size-4" />}
                    {returnPct >= 0 ? "+" : ""}{returnPct.toFixed(1)}%
                  </span>
                </div>
              </div>
              <div className="flex items-center glass-subtle rounded-full p-1">
                {(["1W", "1M", "3M", "6M", "1Y", "ALL"] as TimeRange[]).map((range) => (
                  <button
                    key={range}
                    onClick={() => setTimeRange(range)}
                    className={cn(
                      "px-3 py-1.5 text-xs font-medium rounded-full transition-colors",
                      timeRange === range ? "text-[#1A1A1A] bg-[#FF6B00]" : "text-muted-foreground hover:text-white"
                    )}
                  >
                    {range}
                  </button>
                ))}
              </div>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 mb-6">
              <div className="glass-subtle rounded-xl p-3">
                <p className="text-[10px] text-muted-foreground mb-1">REALIZED P/L</p>
                <p className={cn("text-lg font-bold font-mono", totalPL >= 0 ? "text-[#10B981]" : "text-[#F43F5E]")}>
                  {totalPL >= 0 ? "+" : ""}{formatUSD(totalPL)}
                </p>
                <p className="text-[10px] text-muted-foreground mt-1">{returnPct >= 0 ? "+" : ""}{returnPct.toFixed(1)}% all-time</p>
              </div>
              <div className="glass-subtle rounded-xl p-3">
                <p className="text-[10px] text-muted-foreground mb-1">TODAY&apos;S P/L</p>
                <p className={cn("text-lg font-bold font-mono", todaysPL >= 0 ? "text-[#10B981]" : "text-[#F43F5E]")}>
                  {todaysPL >= 0 ? "+" : ""}{formatUSD(todaysPL)}
                </p>
                <p className="text-[10px] text-muted-foreground mt-1">{todaysPLPct >= 0 ? "+" : ""}{todaysPLPct.toFixed(1)}% today</p>
              </div>
              <div className="glass-subtle rounded-xl p-3">
                <p className="text-[10px] text-muted-foreground mb-1">GOLD HELD</p>
                <p className="text-lg font-bold font-mono text-white">{goldUnits.toFixed(4)} oz</p>
                <p className="text-[10px] text-muted-foreground mt-1">{formatUSD(goldValue)}</p>
              </div>
              <div className="glass-subtle rounded-xl p-3">
                <p className="text-[10px] text-muted-foreground mb-1">TOTAL TRADES</p>
                <p className="text-lg font-bold font-mono text-white">{manual?.trades.length ?? 0}</p>
                <p className="text-[10px] text-muted-foreground mt-1">your own trades</p>
              </div>
            </div>

            {manualChartData.length === 0 ? (
              <p className="text-sm text-muted-foreground py-12 text-center">
                No trades yet - place one from the &quot;New Trade&quot; button on the Dashboard.
              </p>
            ) : (
              <ChartContainer config={chartConfig} className="h-[320px] w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <ComposedChart data={manualChartData} margin={{ top: 28, right: 10, left: 0, bottom: 0 }}>
                    <defs>
                      <linearGradient id="equityFill" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="0%" stopColor="#FF6B00" stopOpacity={0.4} />
                        <stop offset="100%" stopColor="#FF6B00" stopOpacity={0} />
                      </linearGradient>
                    </defs>
                    <CartesianGrid stroke="rgba(255,255,255,0.06)" vertical={false} />
                    <XAxis dataKey="date" tick={{ fontSize: 10, fill: "#737373" }} tickLine={false} axisLine={false} minTickGap={40} />
                    <YAxis
                      tick={{ fontSize: 10, fill: "#737373" }} tickLine={false} axisLine={false}
                      domain={equityDomain} width={56}
                      tickFormatter={(v) => `$${(v / 1000).toFixed(1)}k`}
                    />
                    <ChartTooltip
                      cursor={{ stroke: "rgba(255,107,0,0.3)", strokeWidth: 1 }}
                      content={
                        <ChartTooltipContent
                          indicator="dot"
                          formatter={(value, name) => (
                            <div className="flex flex-1 items-center justify-between gap-3">
                              <span className="text-muted-foreground">{name}</span>
                              <span className="text-foreground font-mono font-medium tabular-nums">
                                {formatUSD(Number(value))}
                              </span>
                            </div>
                          )}
                        />
                      }
                    />
                    <Area
                      type="monotone" dataKey="equity" name="Equity"
                      stroke="#FF6B00" strokeWidth={2.5} fill="url(#equityFill)"
                      dot={(dotProps: { cx?: number; cy?: number; payload?: { date: string } }) => {
                        const { cx, cy, payload } = dotProps
                        const key = `dot-${payload?.date ?? cx}`
                        if (!peakPoint || !payload || payload.date !== peakPoint.date || cx == null || cy == null) {
                          return <g key={key} />
                        }
                        const label = `${formatUSD(peakPoint.equity - STARTING_EQUITY)}  ${peakReturnPct >= 0 ? "+" : ""}${peakReturnPct.toFixed(1)}%`
                        return (
                          <g key={key}>
                            <circle cx={cx} cy={cy} r={5} fill="#FF6B00" stroke="#0A0A0A" strokeWidth={2} />
                            <text x={cx} y={cy - 12} textAnchor="middle" fill="#FFFFFF" fontSize={11} fontWeight={600}>
                              {label}
                            </text>
                          </g>
                        )
                      }}
                      activeDot={{ r: 4, fill: "#FF6B00", stroke: "#0A0A0A", strokeWidth: 2 }}
                    />
                  </ComposedChart>
                </ResponsiveContainer>
              </ChartContainer>
            )}
          </GlassCard>
        </div>

        {/* Right: risk score + allocation */}
        <div className="space-y-6">
          <RiskScoreGauge />

          <GlassCard className="p-5">
            <p className="text-sm font-semibold text-white mb-4">Allocation</p>
            <div className="flex items-center gap-4">
              <div className="h-28 w-28 shrink-0">
                <ResponsiveContainer width="100%" height="100%">
                  <PieChart>
                    <Pie
                      data={allocationData}
                      dataKey="value"
                      nameKey="name"
                      innerRadius={34}
                      outerRadius={52}
                      paddingAngle={2}
                      stroke="none"
                    >
                      {allocationData.map((entry) => (
                        <Cell key={entry.name} fill={entry.color} />
                      ))}
                    </Pie>
                  </PieChart>
                </ResponsiveContainer>
              </div>
              <div className="space-y-2 text-xs">
                <div className="flex items-center gap-2">
                  <span className="size-2.5 rounded-full bg-[#FF6B00]" />
                  <span className="text-muted-foreground">Gold</span>
                  <span className="font-mono font-bold text-white ml-auto">{(goldFraction * 100).toFixed(0)}%</span>
                </div>
                <div className="flex items-center gap-2">
                  <span className="size-2.5 rounded-full bg-[#2A2A2A] border border-[#3A3A3A]" />
                  <span className="text-muted-foreground">Cash</span>
                  <span className="font-mono font-bold text-white ml-auto">{((1 - goldFraction) * 100).toFixed(0)}%</span>
                </div>
              </div>
            </div>
          </GlassCard>
        </div>
      </motion.div>

      <motion.div variants={itemVariants}>
        <GlassCard className="overflow-hidden" noPadding>
          <p className="text-sm font-semibold text-white px-5 pt-5 pb-3">Holdings</p>
          <div className="grid grid-cols-5 gap-4 px-5 py-2 border-y border-[#2A2A2A] text-[10px] font-mono text-muted-foreground uppercase">
            <div>Asset</div>
            <div>Quantity</div>
            <div>Price</div>
            <div>Market Value</div>
            <div>Allocation</div>
          </div>
          <div className="divide-y divide-[#2A2A2A]">
            <div className="grid grid-cols-5 gap-4 px-5 py-4 items-center">
              <div className="flex items-center gap-2">
                <span className="flex size-6 items-center justify-center rounded-full bg-[#FF6B00]/20 text-[10px] font-bold text-[#FF6B00]">Au</span>
                <span className="font-mono text-sm text-white">XAU/USD</span>
              </div>
              <div className="font-mono text-sm text-muted-foreground">{goldUnits.toFixed(4)} oz</div>
              <div className="font-mono text-sm text-muted-foreground">{currentPrice !== null ? formatUSD(currentPrice) : "-"}</div>
              <div className="font-mono text-sm text-white">{formatUSD(goldValue)}</div>
              <div className="font-mono text-sm text-white">{(goldFraction * 100).toFixed(0)}%</div>
            </div>
            <div className="grid grid-cols-5 gap-4 px-5 py-4 items-center">
              <div className="flex items-center gap-2">
                <span className="flex size-6 items-center justify-center rounded-full bg-[#2A2A2A] text-[10px] font-bold text-muted-foreground">$</span>
                <span className="font-mono text-sm text-white">Cash</span>
              </div>
              <div className="font-mono text-sm text-muted-foreground">-</div>
              <div className="font-mono text-sm text-muted-foreground">-</div>
              <div className="font-mono text-sm text-white">{formatUSD(cashValue)}</div>
              <div className="font-mono text-sm text-white">{((1 - goldFraction) * 100).toFixed(0)}%</div>
            </div>
          </div>
        </GlassCard>
      </motion.div>

    </motion.div>
  )
}
