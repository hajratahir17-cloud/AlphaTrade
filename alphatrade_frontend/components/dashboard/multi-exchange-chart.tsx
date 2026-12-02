"use client"

import { useEffect, useMemo, useState } from "react"
import { GlassCard, GlassCardHeader, GlassCardTitle } from "@/components/layout/glass-card"
import { ChartContainer, ChartTooltip, ChartTooltipContent } from "@/components/ui/chart"
import { CartesianGrid, Line, XAxis, YAxis, ResponsiveContainer, ComposedChart, Legend } from "recharts"
import { api } from "@/lib/api"
import { Activity } from "lucide-react"

type TimeRange = "1W" | "1M" | "3M"
const timeRangeConfig: Record<TimeRange, number> = { "1W": 7, "1M": 30, "3M": 90 }

const chartConfig = {
  xau_usd: { label: "XAU/USD (Twelve Data)", color: "#FF6B00" },
  gc_f: { label: "GC=F (Yahoo Finance)", color: "#22D3EE" },
  paxg_usdt: { label: "PAXG/USDT (Binance)", color: "#10B981" },
}

interface MergedPoint {
  date: string
  xau_usd: number | null
  gc_f: number | null
  paxg_usdt: number | null
}

export function MultiExchangeChart() {
  const [timeRange, setTimeRange] = useState<TimeRange>("1M")
  const [data, setData] = useState<{ xau_usd: { date: string; close: number }[]; gc_f: { date: string; close: number }[]; paxg_usdt: { date: string; close: number }[] } | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    api.getPriceHistoryMulti(90).then(setData).catch((e) => setError(String(e)))
  }, [])

  const chartData = useMemo<MergedPoint[]>(() => {
    if (!data) return []
    const days = timeRangeConfig[timeRange]
    const byDate = new Map<string, MergedPoint>()
    const add = (series: { date: string; close: number }[], key: keyof Omit<MergedPoint, "date">) => {
      for (const p of series) {
        if (!byDate.has(p.date)) byDate.set(p.date, { date: p.date, xau_usd: null, gc_f: null, paxg_usdt: null })
        byDate.get(p.date)![key] = p.close
      }
    }
    add(data.xau_usd, "xau_usd")
    add(data.gc_f, "gc_f")
    add(data.paxg_usdt, "paxg_usdt")
    return Array.from(byDate.values()).sort((a, b) => a.date.localeCompare(b.date)).slice(-days)
  }, [data, timeRange])

  if (error) {
    return (
      <GlassCard>
        <p className="text-sm text-[#F43F5E]">Could not reach the backend: {error}</p>
      </GlassCard>
    )
  }

  return (
    <GlassCard>
      <GlassCardHeader>
        <div className="flex items-center gap-3">
          <div className="flex size-10 items-center justify-center rounded-xl bg-[rgba(255,107,0,0.2)] border border-[rgba(255,107,0,0.3)]">
            <Activity className="size-5 text-[#FF6B00]" />
          </div>
          <div>
            <GlassCardTitle>Gold Across Exchanges</GlassCardTitle>
            <p className="text-sm text-muted-foreground">Same metal, three real sources - Twelve Data, Yahoo Finance, Binance</p>
          </div>
        </div>
        <div className="flex items-center glass-subtle rounded-full p-1">
          {(["1W", "1M", "3M"] as TimeRange[]).map((range) => (
            <button
              key={range}
              onClick={() => setTimeRange(range)}
              className={`px-3 py-1.5 text-xs font-medium rounded-full transition-colors ${timeRange === range ? "text-[#1A1A1A] bg-[#FF6B00]" : "text-muted-foreground hover:text-white"}`}
            >
              {range}
            </button>
          ))}
        </div>
      </GlassCardHeader>

      {!data ? (
        <p className="text-sm text-muted-foreground">Loading real data from all three sources...</p>
      ) : (
        <ChartContainer config={chartConfig} className="h-[320px] w-full">
          <ResponsiveContainer width="100%" height="100%">
            <ComposedChart data={chartData} margin={{ top: 10, right: 10, left: 0, bottom: 0 }}>
              <CartesianGrid stroke="rgba(255,255,255,0.05)" vertical={false} />
              <XAxis dataKey="date" tick={{ fontSize: 10, fill: "#737373" }} tickLine={false} axisLine={false} minTickGap={30} />
              <YAxis tick={{ fontSize: 10, fill: "#737373" }} tickLine={false} axisLine={false} domain={["auto", "auto"]} tickFormatter={(v) => `$${v.toFixed(0)}`} />
              <ChartTooltip content={<ChartTooltipContent />} cursor={{ stroke: "rgba(255,255,255,0.15)", strokeWidth: 1 }} />
              <Legend wrapperStyle={{ fontSize: 11, paddingTop: 8 }} iconType="circle" />
              <Line
                type="monotone" dataKey="xau_usd" name="XAU/USD (Twelve Data)" stroke="#FF6B00" strokeWidth={2.5} dot={false} connectNulls
                activeDot={{ r: 4, fill: "#FF6B00", stroke: "#0A0A0A", strokeWidth: 2 }}
              />
              <Line
                type="monotone" dataKey="gc_f" name="GC=F (Yahoo Finance)" stroke="#22D3EE" strokeWidth={2} dot={false} connectNulls
                activeDot={{ r: 4, fill: "#22D3EE", stroke: "#0A0A0A", strokeWidth: 2 }}
              />
              <Line
                type="monotone" dataKey="paxg_usdt" name="PAXG/USDT (Binance)" stroke="#10B981" strokeWidth={2} dot={false} connectNulls
                activeDot={{ r: 4, fill: "#10B981", stroke: "#0A0A0A", strokeWidth: 2 }}
              />
            </ComposedChart>
          </ResponsiveContainer>
        </ChartContainer>
      )}
    </GlassCard>
  )
}
