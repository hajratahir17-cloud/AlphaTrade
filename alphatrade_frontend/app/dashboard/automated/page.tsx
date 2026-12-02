"use client"

import { useCallback, useEffect, useState } from "react"
import dynamic from "next/dynamic"
import { useWallet } from "@solana/wallet-adapter-react"
import { GlassCard, GlassCardHeader, GlassCardTitle } from "@/components/layout/glass-card"
import { Button } from "@/components/ui/button"
import { motion } from "framer-motion"
import { Bot, Lock, TrendingUp, TrendingDown, Minus, Info, ChevronDown, Calendar, CalendarDays, Repeat, Clock } from "lucide-react"
import { cn } from "@/lib/utils"
import { api, formatUSD, type AutomatedPortfolio, type AutomatedProfile } from "@/lib/api"
import { useWalletAuth } from "@/lib/use-wallet-auth"

// Real backtested numbers only - win_rate/max_drawdown for swing and
// long_term come straight from real_dollar_backtest_stdout.txt (t5/t21
// rows). pullback/hourly don't have a measured max drawdown on record
// from their own backtests, so that field is left honestly blank rather
// than invented - shown as "not measured" in the UI below.
// Descriptions kept to one short, functional sentence (what it actually
// does, not marketing copy) - per the "operational copy, not marketing
// copy" pattern real fintech apps (Betterment/Wealthfront/Pionex) use.
const PROFILE_INFO: Record<AutomatedProfile, {
  label: string; icon: typeof Calendar; cadence: string; description: string
  winRatePct: number | null; maxDrawdownPct: number | null; sharpeOrPf: string
}> = {
  swing: {
    label: "Weekly Swing",
    icon: Calendar,
    cadence: "Checked once a day",
    description: "Trades weekly when confident.",
    winRatePct: 55.88, maxDrawdownPct: -2.73, sharpeOrPf: "Sharpe 2.94",
  },
  long_term: {
    label: "Monthly Macro",
    icon: CalendarDays,
    cadence: "Checked once a day",
    description: "Trades monthly - strongest track record.",
    winRatePct: 64.59, maxDrawdownPct: -3.09, sharpeOrPf: "Sharpe 6.35",
  },
  pullback: {
    label: "Pullback",
    icon: Repeat,
    cadence: "Checked every few minutes",
    description: "Buys confirmed dips, no confidence gate.",
    winRatePct: null, maxDrawdownPct: null, sharpeOrPf: "Sharpe 0.89 / PF 1.64",
  },
  hourly: {
    label: "1-Hour Trend",
    icon: Clock,
    cadence: "Checked once an hour",
    description: "Rides hourly trends, exits on reversal.",
    winRatePct: 25.0, maxDrawdownPct: null, sharpeOrPf: "PF 1.32-1.63",
  },
}

const WalletMultiButton = dynamic(
  () => import("@solana/wallet-adapter-react-ui").then((m) => m.WalletMultiButton),
  { ssr: false }
)

const containerVariants = {
  hidden: { opacity: 0 },
  visible: { opacity: 1, transition: { staggerChildren: 0.1, delayChildren: 0.2 } },
}
const itemVariants = {
  hidden: { opacity: 0, y: 20 },
  visible: { opacity: 1, y: 0, transition: { type: "spring" as const, stiffness: 100, damping: 12 } },
}

export default function AutomatedTradingPage() {
  const { publicKey } = useWallet()
  const wallet = publicKey?.toBase58() ?? null
  const { ensureAuthenticated } = useWalletAuth()

  const [tier, setTier] = useState<"NONE" | "BASIC" | "PRO" | "PREMIUM" | null>(null)
  const [portfolio, setPortfolio] = useState<AutomatedPortfolio | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [selectedProfile, setSelectedProfile] = useState<AutomatedProfile>("swing")
  const [killSwitchInput, setKillSwitchInput] = useState("10")
  const [killSwitchBusy, setKillSwitchBusy] = useState(false)
  const [showAdvanced, setShowAdvanced] = useState(false)
  const [showInfo, setShowInfo] = useState(false)

  const refresh = useCallback(() => {
    if (!wallet) return
    api.getSubscription(wallet).then((s) => setTier(s.tier)).catch(() => {})
    api.getAutomatedPortfolio(wallet).then(setPortfolio).catch((e) => setError(String(e)))
  }, [wallet])

  useEffect(() => {
    refresh()
  }, [refresh])

  useEffect(() => {
    if (portfolio?.profile) setSelectedProfile(portfolio.profile)
  }, [portfolio?.profile])

  useEffect(() => {
    if (portfolio?.kill_switch_pct != null) setKillSwitchInput(String(portfolio.kill_switch_pct))
  }, [portfolio?.kill_switch_pct])

  const applyKillSwitch = (pct: number | null) => {
    setKillSwitchBusy(true)
    setError(null)
    ensureAuthenticated()
      .then((token) => api.setAutomatedKillSwitch(token, pct))
      .catch((e) => {
        if (!String(e).includes("401")) throw e
        return ensureAuthenticated(true).then((token) => api.setAutomatedKillSwitch(token, pct))
      })
      .then(setPortfolio)
      .catch((e) => setError(String(e)))
      .finally(() => setKillSwitchBusy(false))
  }

  const toggle = () => {
    if (!portfolio) return
    setBusy(true)
    setError(null)
    ensureAuthenticated()
      .then((token) =>
        portfolio.enabled ? api.disableAutomatedPortfolio(token) : api.enableAutomatedPortfolio(token, selectedProfile)
      )
      .catch((e) => {
        if (!String(e).includes("401")) throw e
        return ensureAuthenticated(true).then((token) =>
          portfolio.enabled ? api.disableAutomatedPortfolio(token) : api.enableAutomatedPortfolio(token, selectedProfile)
        )
      })
      .then(setPortfolio)
      .catch((e) => setError(String(e)))
      .finally(() => setBusy(false))
  }

  if (!wallet) {
    return (
      <div className="max-w-md mx-auto py-24 text-center space-y-4">
        <Bot className="size-10 text-[#FF6B00] mx-auto" />
        <p className="font-medium text-white">Connect your wallet to continue</p>
        <div className="flex justify-center pt-2">
          <WalletMultiButton />
        </div>
      </div>
    )
  }

  if (tier !== null && tier !== "PREMIUM") {
    return (
      <div className="max-w-md mx-auto py-24 text-center space-y-4">
        <Lock className="size-10 text-[#FF6B00] mx-auto" />
        <p className="font-semibold text-white">Automated Trading is a Premium feature</p>
        <p className="text-sm text-muted-foreground">Upgrade to let a bot trade a simulated account for you.</p>
        <div className="flex justify-center pt-2">
          <Button asChild className="bg-[#FF6B00] hover:bg-[#FF6B00]/80">
            <a href="/pricing">Upgrade to Premium</a>
          </Button>
        </div>
      </div>
    )
  }

  const totalPL = portfolio ? portfolio.equity - 100000 : 0
  const returnPct = portfolio?.total_return_pct ? portfolio.total_return_pct * 100 : 0

  return (
    <motion.div variants={containerVariants} initial="hidden" animate="visible" className="space-y-6">
      <motion.div variants={itemVariants} className="flex items-center gap-4">
        <div className="flex size-12 items-center justify-center rounded-2xl bg-[rgba(255,107,0,0.2)] border border-[rgba(255,107,0,0.3)]">
          <Bot className="size-6 text-[#FF6B00]" />
        </div>
        <div>
          <h1 className="text-2xl font-bold">Automated Trading</h1>
          <p className="text-[#94A3B8]">A bot trades a simulated account for you - fully hands-off.</p>
        </div>
      </motion.div>

      {error && (
        <motion.div variants={itemVariants}>
          <GlassCard className="p-4"><p className="text-sm text-[#F43F5E]">{error}</p></GlassCard>
        </motion.div>
      )}

      {portfolio && (
        <>
          <motion.div variants={itemVariants} className="space-y-6">
              <GlassCard>
                <div className="flex items-start justify-between gap-4 mb-5">
                  <div>
                    <div className="flex items-center gap-1.5 mb-1">
                      <p className="text-xs text-muted-foreground">Account Value</p>
                      <span className="text-[9px] font-semibold px-1.5 py-0.5 rounded bg-[#FBBF24]/15 text-[#FBBF24] border border-[#FBBF24]/30">
                        PAPER
                      </span>
                      <button
                        type="button"
                        onClick={() => setShowInfo((v) => !v)}
                        className="text-muted-foreground hover:text-white transition-colors"
                      >
                        <Info className="size-3.5" />
                      </button>
                    </div>
                    <span className="text-4xl font-bold font-mono text-white">{formatUSD(portfolio.equity)}</span>
                    {showInfo && (
                      <p className="text-[11px] text-muted-foreground mt-1.5 max-w-xs">
                        Simulated money, not real funds. Only manual trading moves real on-chain assets.
                      </p>
                    )}
                  </div>
                  <Button
                    onClick={toggle}
                    disabled={busy}
                    className={cn(
                      "shrink-0",
                      portfolio.enabled ? "bg-[#F43F5E] hover:bg-[#F43F5E]/80" : "bg-[#10B981] hover:bg-[#10B981]/80"
                    )}
                  >
                    {portfolio.enabled ? "Turn Off" : "Turn On"}
                  </Button>
                </div>

                <div className="mb-5">
                  <p className="text-xs text-muted-foreground mb-2">Strategy</p>
                  <div className="grid grid-cols-2 gap-2">
                    {(Object.keys(PROFILE_INFO) as AutomatedProfile[]).map((p) => {
                      const Icon = PROFILE_INFO[p].icon
                      return (
                        <button
                          key={p}
                          type="button"
                          disabled={portfolio.enabled}
                          onClick={() => setSelectedProfile(p)}
                          className={cn(
                            "text-left rounded-lg border p-3 transition-colors",
                            selectedProfile === p
                              ? "border-[#FF6B00] bg-[rgba(255,107,0,0.08)]"
                              : "border-[rgba(255,255,255,0.08)] hover:border-[rgba(255,255,255,0.2)]",
                            portfolio.enabled && "opacity-60 cursor-not-allowed"
                          )}
                        >
                          <div className="flex items-center gap-1.5 mb-1">
                            <Icon className={cn("size-3.5", selectedProfile === p ? "text-[#FF6B00]" : "text-muted-foreground")} />
                            <p className="text-xs font-semibold text-white">{PROFILE_INFO[p].label}</p>
                          </div>
                          <p className="text-[10px] text-muted-foreground">{PROFILE_INFO[p].description}</p>
                        </button>
                      )
                    })}
                  </div>

                  <div className="flex items-center gap-2 mt-3 flex-wrap">
                    <span className="text-[10px] px-2 py-1 rounded-md bg-[#1A1A1A] border border-[rgba(255,255,255,0.08)]">
                      <span className="text-muted-foreground">WIN RATE </span>
                      <span className="text-[#10B981] font-mono font-semibold">
                        {PROFILE_INFO[selectedProfile].winRatePct !== null ? `${PROFILE_INFO[selectedProfile].winRatePct}%` : "—"}
                      </span>
                    </span>
                    <span className="text-[10px] px-2 py-1 rounded-md bg-[#1A1A1A] border border-[rgba(255,255,255,0.08)]">
                      <span className="text-muted-foreground">MAX DD </span>
                      <span className="text-[#F43F5E] font-mono font-semibold">
                        {PROFILE_INFO[selectedProfile].maxDrawdownPct !== null ? `${PROFILE_INFO[selectedProfile].maxDrawdownPct}%` : "—"}
                      </span>
                    </span>
                    <span className="text-[10px] px-2 py-1 rounded-md bg-[#1A1A1A] border border-[rgba(255,255,255,0.08)]">
                      <span className="text-white font-mono font-semibold">{PROFILE_INFO[selectedProfile].sharpeOrPf}</span>
                    </span>
                    <span className="text-[10px] px-2 py-1 rounded-md bg-[#1A1A1A] border border-[rgba(255,255,255,0.08)] text-muted-foreground">
                      {PROFILE_INFO[selectedProfile].cadence}
                    </span>
                  </div>
                  {portfolio.enabled && (
                    <p className="text-[11px] text-[#FBBF24] mt-2">Turn off to change strategy.</p>
                  )}
                </div>

                <button
                  type="button"
                  onClick={() => setShowAdvanced((v) => !v)}
                  className="w-full flex items-center justify-between py-2 mb-2 text-xs text-muted-foreground hover:text-white transition-colors"
                >
                  <span>Advanced: kill switch{portfolio.kill_switch_pct != null ? ` (${portfolio.kill_switch_pct}% set)` : ""}</span>
                  <ChevronDown className={cn("size-3.5 transition-transform", showAdvanced && "rotate-180")} />
                </button>

                {showAdvanced && (
                <div className="mb-5 pb-5 border-b border-[#2A2A2A]">
                  <div className="flex items-center gap-2">
                    <div className="relative w-24">
                      <input
                        type="number"
                        min={1}
                        max={100}
                        value={killSwitchInput}
                        onChange={(e) => setKillSwitchInput(e.target.value)}
                        className="w-full bg-[#1A1A1A] border border-[rgba(255,255,255,0.1)] rounded-lg px-3 py-1.5 text-sm text-white font-mono"
                      />
                      <span className="absolute right-3 top-1/2 -translate-y-1/2 text-xs text-muted-foreground">%</span>
                    </div>
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={killSwitchBusy || !Number(killSwitchInput)}
                      onClick={() => applyKillSwitch(Number(killSwitchInput))}
                    >
                      {portfolio.kill_switch_pct != null ? "Update" : "Enable"}
                    </Button>
                    {portfolio.kill_switch_pct != null && (
                      <Button size="sm" variant="ghost" disabled={killSwitchBusy} onClick={() => applyKillSwitch(null)}>
                        Clear
                      </Button>
                    )}
                  </div>
                  <p className="text-[11px] text-muted-foreground mt-2">
                    Auto-stops the bot if the account drops this much.
                  </p>
                </div>
                )}

                <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
                  <div className="glass-subtle rounded-xl p-3">
                    <p className="text-[10px] text-muted-foreground mb-1">STATUS</p>
                    <p className={cn("text-lg font-bold font-mono", portfolio.enabled ? "text-[#10B981]" : "text-muted-foreground")}>
                      {portfolio.enabled ? "ACTIVE" : "OFF"}
                    </p>
                  </div>
                  <div className="glass-subtle rounded-xl p-3">
                    <p className="text-[10px] text-muted-foreground mb-1">ALL-TIME P/L</p>
                    <p className={cn("text-lg font-bold font-mono", totalPL >= 0 ? "text-[#10B981]" : "text-[#F43F5E]")}>
                      {totalPL >= 0 ? "+" : ""}{formatUSD(totalPL)}
                    </p>
                    <p className="text-[10px] text-muted-foreground mt-1">{returnPct >= 0 ? "+" : ""}{returnPct.toFixed(1)}%</p>
                  </div>
                  <div className="glass-subtle rounded-xl p-3">
                    <p className="text-[10px] text-muted-foreground mb-1">GOLD HELD</p>
                    <p className="text-lg font-bold font-mono text-white">{portfolio.gold_units.toFixed(4)} oz</p>
                    <p className="text-[10px] text-muted-foreground mt-1">{formatUSD(portfolio.gold_value)}</p>
                  </div>
                  <div className="glass-subtle rounded-xl p-3">
                    <p className="text-[10px] text-muted-foreground mb-1">TRADES MADE</p>
                    <p className="text-lg font-bold font-mono text-white">{portfolio.trades.length}</p>
                    <p className="text-[10px] text-muted-foreground mt-1">by the AI</p>
                  </div>
                </div>
              </GlassCard>

              <GlassCard noPadding className="overflow-hidden">
                <GlassCardHeader className="px-5 pt-5">
                  <GlassCardTitle className="text-sm">
                    {PROFILE_INFO[portfolio.profile ?? selectedProfile].cadence}
                  </GlassCardTitle>
                </GlassCardHeader>
                <div className="grid grid-cols-4 gap-4 px-5 py-2 border-y border-[#2A2A2A] text-[10px] font-mono text-muted-foreground uppercase">
                  <div>Date</div>
                  <div>Signal</div>
                  <div>Confidence</div>
                  <div>Action</div>
                </div>
                <div className="divide-y divide-[#2A2A2A]">
                  {[...portfolio.log].reverse().map((entry) => (
                    <div key={entry.date} className="grid grid-cols-4 gap-4 px-5 py-3 items-center text-sm">
                      <div className="font-mono text-white">{entry.date}</div>
                      <div className={cn("flex items-center gap-1.5 font-mono", entry.candidate_decision === "BUY" ? "text-[#10B981]" : "text-[#F43F5E]")}>
                        {entry.candidate_decision === "BUY" ? <TrendingUp className="size-3.5" /> : <TrendingDown className="size-3.5" />}
                        {entry.candidate_decision}
                      </div>
                      <div className="font-mono text-muted-foreground">
                        {(entry.confidence * 100).toFixed(0)}% <span className="text-[10px]">(need {(entry.confidence_threshold * 100).toFixed(0)}%)</span>
                      </div>
                      <div className={cn(
                        "flex items-center gap-1.5 font-mono font-bold",
                        entry.action_taken === "BUY" ? "text-[#10B981]" : entry.action_taken === "SELL" ? "text-[#F43F5E]" : "text-muted-foreground"
                      )}>
                        {entry.action_taken === "NONE" ? <Minus className="size-3.5" /> : null}
                        {entry.action_taken === "NONE" ? "Held" : entry.action_taken}
                      </div>
                    </div>
                  ))}
                  {portfolio.log.length === 0 && (
                    <p className="text-sm text-muted-foreground py-10 text-center">No checks yet.</p>
                  )}
                </div>
              </GlassCard>
          </motion.div>
        </>
      )}
    </motion.div>
  )
}
