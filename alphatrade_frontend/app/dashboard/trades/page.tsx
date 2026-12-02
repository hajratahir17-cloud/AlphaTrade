"use client"

import { useEffect, useMemo, useState } from "react"
import { useWallet } from "@solana/wallet-adapter-react"
import { GlassCard } from "@/components/layout/glass-card"
import { motion, AnimatePresence } from "framer-motion"
import {
  History,
  ArrowUpRight,
  ArrowDownRight,
  ExternalLink,
} from "lucide-react"
import { cn } from "@/lib/utils"
import { api, formatUSD, type ManualTrade } from "@/lib/api"

const STARTING_EQUITY = 100000

const containerVariants = {
  hidden: { opacity: 0 },
  visible: { opacity: 1, transition: { staggerChildren: 0.1, delayChildren: 0.2 } },
}
const itemVariants = {
  hidden: { opacity: 0, y: 20 },
  visible: { opacity: 1, y: 0, transition: { type: "spring" as const, stiffness: 100, damping: 12 } },
}

interface Row {
  key: string
  sortTime: number
  timeLabel: string
  action: "BUY" | "SELL"
  price: number
  detail: string
  pl: number | null
  txSignature: string | null
}

// Realized P/L per manual trade, using average-cost accounting (standard
// method, computed purely from this trade list's own price/gold_units -
// the backend doesn't return a per-trade P/L, so this derives it rather
// than leaving the column blank). BUY trades build/raise the average
// cost basis; SELL trades realize P/L against that basis.
function manualRowsWithPL(trades: ManualTrade[]): Row[] {
  const chronological = [...trades].sort(
    (a, b) => new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime()
  )
  let avgCost = 0
  let heldUnits = 0
  return chronological.map((t) => {
    let pl: number | null = null
    if (t.action === "BUY") {
      const newUnits = heldUnits + t.gold_units
      avgCost = newUnits > 0 ? (avgCost * heldUnits + t.price * t.gold_units) / newUnits : t.price
      heldUnits = newUnits
    } else {
      pl = (t.price - avgCost) * t.gold_units
      heldUnits = Math.max(0, heldUnits - t.gold_units)
    }
    return {
      key: `manual-${t.timestamp}`,
      sortTime: new Date(t.timestamp).getTime(),
      timeLabel: new Date(t.timestamp).toLocaleString(),
      action: t.action,
      price: t.price,
      detail: `${formatUSD(t.usd_amount)} · ${t.gold_units.toFixed(4)} oz`,
      pl,
      txSignature: t.tx_signature ?? null,
    }
  })
}

export default function TradePage() {
  const { publicKey } = useWallet()
  const wallet = publicKey?.toBase58() ?? null

  const [manualTrades, setManualTrades] = useState<ManualTrade[]>([])
  const [manualStats, setManualStats] = useState<{ cash: number; gold_value: number; equity: number } | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (!wallet) return
    api.getManualPortfolio(wallet)
      .then((p) => { setManualTrades(p.trades); setManualStats(p) })
      .catch((e) => setError(String(e)))
  }, [wallet])

  const rows = useMemo(() => manualRowsWithPL(manualTrades).sort((a, b) => b.sortTime - a.sortTime), [manualTrades])

  const realizedPL = manualStats ? manualStats.equity - STARTING_EQUITY : 0
  const returnPct = manualStats ? (realizedPL / STARTING_EQUITY) * 100 : 0

  return (
    <motion.div variants={containerVariants} initial="hidden" animate="visible" className="space-y-6">
      <motion.div variants={itemVariants} className="flex items-center gap-4">
        <div className="flex size-12 items-center justify-center rounded-2xl bg-[rgba(255,107,0,0.2)] border border-[rgba(255,107,0,0.3)]">
          <History className="size-6 text-[#FF6B00]" />
        </div>
        <div>
          <h1 className="text-2xl font-bold">Trade</h1>
          <p className="text-[#94A3B8]">Your own manual trades - buy/sell gold from the Dashboard&apos;s &quot;New Trade&quot; button</p>
        </div>
      </motion.div>

      {error && (
        <motion.div variants={itemVariants}>
          <GlassCard className="p-4"><p className="text-sm text-[#F43F5E]">Could not reach the backend: {error}</p></GlassCard>
        </motion.div>
      )}

      <motion.div variants={itemVariants} className="grid grid-cols-2 md:grid-cols-5 gap-4">
        <GlassCard className="p-4">
          <p className="text-[10px] text-muted-foreground font-mono mb-1">TOTAL TRADES</p>
          <p className="text-xl font-bold font-mono text-white">{rows.length}</p>
        </GlassCard>
        <GlassCard className="p-4">
          <p className="text-[10px] text-muted-foreground font-mono mb-1">CASH</p>
          <p className="text-xl font-bold font-mono text-white">{manualStats ? formatUSD(manualStats.cash) : "-"}</p>
        </GlassCard>
        <GlassCard className="p-4">
          <p className="text-[10px] text-muted-foreground font-mono mb-1">GOLD HELD</p>
          <p className="text-xl font-bold font-mono text-white">{manualStats ? formatUSD(manualStats.gold_value) : "-"}</p>
        </GlassCard>
        <GlassCard className="p-4">
          <p className="text-[10px] text-muted-foreground font-mono mb-1">REALIZED P/L</p>
          <p className={cn("text-xl font-bold font-mono", realizedPL >= 0 ? "text-[#10B981]" : "text-[#F43F5E]")}>
            {realizedPL >= 0 ? "+" : ""}{formatUSD(realizedPL)}
          </p>
        </GlassCard>
        <GlassCard className="p-4">
          <p className="text-[10px] text-muted-foreground font-mono mb-1">RETURN</p>
          <p className={cn("text-xl font-bold font-mono", returnPct >= 0 ? "text-[#10B981]" : "text-[#F43F5E]")}>
            {returnPct >= 0 ? "+" : ""}{returnPct.toFixed(2)}%
          </p>
        </GlassCard>
      </motion.div>

      <motion.div variants={itemVariants}>
        <GlassCard className="overflow-hidden">
          <div className="grid grid-cols-12 gap-4 px-4 py-3 border-b border-[#2A2A2A] text-[10px] font-mono text-muted-foreground uppercase">
            <div className="col-span-2">Time</div>
            <div className="col-span-2">Type</div>
            <div className="col-span-2">Price</div>
            <div className="col-span-3">Detail</div>
            <div className="col-span-1 text-right">P/L</div>
            <div className="col-span-2 text-right">On-chain</div>
          </div>

          <div className="divide-y divide-[#2A2A2A]">
            <AnimatePresence mode="popLayout">
              {rows.map((row, index) => (
                <motion.div
                  key={row.key}
                  initial={{ opacity: 0, y: 10 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -10 }}
                  transition={{ delay: Math.min(index, 20) * 0.02 }}
                  className="grid grid-cols-12 gap-4 px-4 py-4 hover:bg-[#1F1F1F]/50 transition-colors"
                >
                  <div className="col-span-2 font-mono text-sm text-white">{row.timeLabel}</div>
                  <div className="col-span-2">
                    <span className={cn(
                      "inline-flex items-center gap-1 text-xs font-mono font-bold px-2 py-0.5 rounded",
                      row.action === "BUY" ? "bg-[#10B981]/20 text-[#10B981]" : "bg-[#F43F5E]/20 text-[#F43F5E]"
                    )}>
                      {row.action === "BUY" ? <ArrowUpRight className="size-3" /> : <ArrowDownRight className="size-3" />}
                      {row.action}
                    </span>
                  </div>
                  <div className="col-span-2 font-mono text-sm text-muted-foreground">{formatUSD(row.price)}</div>
                  <div className="col-span-3 font-mono text-xs text-muted-foreground">{row.detail}</div>
                  <div className={cn(
                    "col-span-1 font-mono text-sm text-right font-bold",
                    row.pl === null ? "text-muted-foreground" : row.pl >= 0 ? "text-[#10B981]" : "text-[#F43F5E]"
                  )}>
                    {row.pl === null ? "-" : `${row.pl >= 0 ? "+" : ""}${formatUSD(row.pl)}`}
                  </div>
                  <div className="col-span-2 flex justify-end">
                    {row.txSignature ? (
                      <a
                        href={`https://explorer.solana.com/tx/${row.txSignature}?cluster=devnet`}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="text-xs text-[#FF6B00] hover:underline inline-flex items-center gap-1"
                      >
                        View <ExternalLink className="size-3" />
                      </a>
                    ) : (
                      <span className="text-xs text-muted-foreground">-</span>
                    )}
                  </div>
                </motion.div>
              ))}
            </AnimatePresence>
          </div>

          {rows.length === 0 && (
            <div className="px-4 py-12 text-center">
              <p className="text-muted-foreground text-sm">
                No manual trades yet - place one from the &quot;New Trade&quot; button on the Dashboard.
              </p>
            </div>
          )}

          <div className="px-4 py-3 border-t border-[#2A2A2A] flex items-center justify-between">
            <span className="text-xs text-muted-foreground font-mono">{rows.length} trades</span>
            <span className="text-xs text-[#FF6B00] font-mono">USER-INITIATED, REAL DATA</span>
          </div>
        </GlassCard>
      </motion.div>
    </motion.div>
  )
}
