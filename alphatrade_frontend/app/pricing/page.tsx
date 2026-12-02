"use client"

import { useEffect, useState } from "react"
import { useRouter } from "next/navigation"
import { useConnection, useWallet } from "@solana/wallet-adapter-react"
import { useWalletModal } from "@solana/wallet-adapter-react-ui"
import dynamic from "next/dynamic"
import Link from "next/link"
import { GlassCard, AnimatedBackground } from "@/components/layout/glass-card"
import { BrandLockup } from "@/components/layout/brand-lockup"
import { Button } from "@/components/ui/button"
import { api } from "@/lib/api"
import { buildUpgradeSubscriptionTransaction, type SubscriptionTier } from "@/lib/alphatrade-program"
import { motion } from "framer-motion"
import { cn } from "@/lib/utils"
import { Check, X, Zap, ArrowRight, ExternalLink } from "lucide-react"

const WalletMultiButton = dynamic(
  () => import("@solana/wallet-adapter-react-ui").then((m) => m.WalletMultiButton),
  { ssr: false }
)

type CurrentTier = "NONE" | SubscriptionTier

const plans: {
  tier: SubscriptionTier
  name: string
  price: string
  tagline: string
  highlight?: boolean
  features: { label: string; included: boolean }[]
}[] = [
  {
    tier: "BASIC",
    name: "Basic",
    price: "$19",
    tagline: "Full charting and price predictions, trade it yourself",
    features: [
      { label: "Live chart + candlestick patterns", included: true },
      { label: "Price direction predictions (5m to monthly)", included: true },
      { label: "Manual trading - buy/sell gold yourself", included: true },
      { label: "News & sentiment analysis", included: false },
      { label: "Selective automatic trading", included: false },
      { label: "Custom signal alerts", included: false },
    ],
  },
  {
    tier: "PRO",
    name: "Pro",
    price: "$49",
    tagline: "Everything in Basic, plus sentiment analysis",
    highlight: true,
    features: [
      { label: "Everything in Basic", included: true },
      { label: "News & sentiment analysis", included: true },
      { label: "Custom signal alerts", included: true },
      { label: "Selective automatic trading", included: false },
    ],
  },
  {
    tier: "PREMIUM",
    name: "Premium",
    price: "$99",
    tagline: "Everything in Basic and Pro, plus automated trading",
    features: [
      { label: "Everything in Basic", included: true },
      { label: "Everything in Pro", included: true },
      { label: "Selective automatic trading (65%+ confidence)", included: true },
      { label: "Trades only on high-conviction days", included: true },
      { label: "Choose your trading style: swing, long-term, or pullback", included: true },
    ],
  },
]

const TIER_RANK: Record<CurrentTier, number> = { NONE: 0, BASIC: 1, PRO: 2, PREMIUM: 3 }

export default function PricingPage() {
  const router = useRouter()
  const { publicKey, sendTransaction } = useWallet()
  const { connection } = useConnection()
  const wallet = publicKey?.toBase58() ?? null
  const [currentTier, setCurrentTier] = useState<CurrentTier | null>(null)
  const [startedAt, setStartedAt] = useState<string | null>(null)
  const [expiresAt, setExpiresAt] = useState<string | null>(null)
  const [upgrading, setUpgrading] = useState<SubscriptionTier | null>(null)
  const [upgradeError, setUpgradeError] = useState<string | null>(null)
  const [refreshNotice, setRefreshNotice] = useState<string | null>(null)
  const [lastTxSignature, setLastTxSignature] = useState<string | null>(null)
  const { setVisible } = useWalletModal()

  const refreshSubscription = () => {
    if (!wallet) return
    api.getSubscription(wallet).then((s) => {
      setCurrentTier(s.tier)
      setStartedAt(s.started_at)
      setExpiresAt(s.expires_at)
    })
  }

  useEffect(refreshSubscription, [wallet])

  const handlePlanClick = async (tier: SubscriptionTier) => {
    if (!wallet || !publicKey) {
      setVisible(true)
      return
    }

    setUpgradeError(null)
    setRefreshNotice(null)
    setLastTxSignature(null)
    setUpgrading(tier)

    // The payment itself (this part) and checking the tier afterward (next
    // part) are two genuinely separate steps - a failure reading the
    // result back from a flaky public RPC doesn't mean the payment itself
    // failed, so they get their own try/catch and their own, differently
    // worded, error states rather than one block scaring the user with a
    // raw backend error after their money has already gone through.
    try {
      const tx = await buildUpgradeSubscriptionTransaction(connection, publicKey, tier)
      const signature = await sendTransaction(tx, connection)
      await connection.confirmTransaction(signature, "confirmed")
      setLastTxSignature(signature)
    } catch (e) {
      console.error("upgrade_subscription failed:", e)
      const err = e as { logs?: string[] }
      if (err?.logs) console.error("Simulation logs:", err.logs)
      setUpgradeError(String(e))
      setUpgrading(null)
      return
    }

    // Drop the backend's short-lived subscription cache for this wallet
    // BEFORE redirecting/refetching - without this, a tier check made
    // just before paying (e.g. this page's own mount-time refreshSubscription)
    // could still be cached when the user lands on /dashboard/automated and
    // hits "Turn On" moments later, rejecting them with "Premium required"
    // right after they genuinely just paid for it. Best-effort: if this
    // call itself fails, the cache still expires on its own within a few
    // seconds, so it's not worth blocking the redirect on.
    try {
      await api.invalidateSubscriptionCache(wallet)
    } catch (e) {
      console.error("subscription cache invalidation failed (non-fatal):", e)
    }

    // The on-chain payment is the actual source of truth and already
    // confirmed above - head to the dashboard once that's true, rather
    // than making the user sit on this page. The tier re-check below is
    // best-effort background cleanup for this page's own state, not
    // something worth blocking the redirect on.
    router.push("/dashboard")

    try {
      const s = await api.getSubscription(wallet)
      setCurrentTier(s.tier as CurrentTier)
      setStartedAt(s.started_at)
      setExpiresAt(s.expires_at)
    } catch (e) {
      console.error("Subscription refresh failed (payment already succeeded):", e)
      setRefreshNotice("Payment confirmed, but checking your new plan timed out on a busy devnet RPC - refresh the page in a moment to see it reflected.")
    } finally {
      setUpgrading(null)
    }
  }

  return (
    <div className="relative min-h-screen overflow-x-hidden">
      <AnimatedBackground static />

      <motion.nav
        initial={{ y: -100, opacity: 0 }}
        animate={{ y: 0, opacity: 1 }}
        transition={{ type: "spring", stiffness: 100, damping: 20, delay: 0.2 }}
        className="fixed top-0 left-0 right-0 z-50 glass-heavy border-b border-[rgba(255,255,255,0.06)]"
      >
        <div className="mx-auto max-w-7xl px-6 py-4">
          <div className="flex items-center justify-between">
            <BrandLockup />

            <div className="flex items-center gap-4">
              <WalletMultiButton />
              <Button asChild className="bg-[#FF6B00] hover:bg-[#FF6B00]/80 glow-accent-sm">
                <Link href="/dashboard">
                  Launch App
                  <ArrowRight className="ml-1 size-4" />
                </Link>
              </Button>
            </div>
          </div>
        </div>
      </motion.nav>

      <main className="relative z-10 pt-32 pb-20 px-6">
        <div className="max-w-5xl mx-auto space-y-10">
          <motion.div
            initial={{ opacity: 0, y: -10 }}
            animate={{ opacity: 1, y: 0 }}
            className="text-center max-w-2xl mx-auto"
          >
            <h1 className="text-4xl sm:text-5xl font-bold mb-4 tracking-tight">
              Choose your <span className="text-[#FF6B00]">plan</span>
            </h1>
            <p className="text-lg text-[#94A3B8]">
              Predictions with Basic, add sentiment analysis with Pro, or go fully hands-off with Premium.
            </p>
          </motion.div>

          <div className="grid gap-6 sm:grid-cols-3 max-w-4xl mx-auto">
            {plans.map((plan, i) => {
              const isCurrent = currentTier !== null && currentTier !== "NONE" && TIER_RANK[currentTier] > TIER_RANK[plan.tier]
              return (
                <motion.div
                  key={plan.tier}
                  initial={{ opacity: 0, y: 20 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ delay: i * 0.1 }}
                >
                  <GlassCard
                    className={cn(
                      "h-full flex flex-col relative",
                      plan.highlight && "border-[#FF6B00] border-2 glow-accent-sm"
                    )}
                    noAnimation
                  >
                    {plan.highlight && (
                      <div className="absolute -top-3 left-1/2 -translate-x-1/2 bg-[#FF6B00] text-[#0A0A0A] text-xs font-bold px-3 py-1 rounded-full flex items-center gap-1">
                        <Zap className="size-3" /> Most Popular
                      </div>
                    )}
                    <div className="mb-5">
                      <h3 className="text-lg font-bold">{plan.name}</h3>
                      <p className="text-sm text-[#94A3B8] mb-3">{plan.tagline}</p>
                      <div className="flex items-baseline gap-1">
                        <span className="text-4xl font-bold">{plan.price}</span>
                        <span className="text-sm text-[#94A3B8]">/mo</span>
                      </div>
                    </div>

                    <ul className="space-y-2.5 mb-6 flex-1">
                      {plan.features.map((f) => (
                        <li key={f.label} className="flex items-start gap-2 text-sm">
                          {f.included ? (
                            <Check className="size-4 text-[#10B981] shrink-0 mt-0.5" />
                          ) : (
                            <X className="size-4 text-muted-foreground shrink-0 mt-0.5" />
                          )}
                          <span className={f.included ? "text-white" : "text-muted-foreground"}>{f.label}</span>
                        </li>
                      ))}
                    </ul>

                    <Button
                      onClick={() => handlePlanClick(plan.tier)}
                      disabled={(!!wallet && currentTier === plan.tier) || upgrading === plan.tier}
                      className={cn(
                        "w-full",
                        currentTier === plan.tier
                          ? "bg-[#2A2A2A] text-muted-foreground cursor-default"
                          : plan.highlight
                            ? "bg-[#FF6B00] hover:bg-[#FF6B00]/80 glow-accent-sm"
                            : "glass-subtle border border-[rgba(255,255,255,0.1)] hover:border-[#FF6B00]"
                      )}
                    >
                      {currentTier === plan.tier
                        ? "Current Plan"
                        : upgrading === plan.tier
                          ? "Upgrading..."
                          : !wallet
                            ? "Connect wallet"
                            : isCurrent
                              ? `Downgrade to ${plan.name}`
                              : `Choose ${plan.name}`}
                    </Button>
                  </GlassCard>
                </motion.div>
              )
            })}
          </div>

          {wallet && currentTier && currentTier !== "NONE" && expiresAt && (
            <div className="glass-subtle rounded-xl p-4 max-w-md mx-auto text-center space-y-1">
              <p className="text-sm text-white">
                Your <span className="font-semibold text-[#FF6B00]">{currentTier}</span> plan is active until{" "}
                <span className="font-mono">{new Date(expiresAt).toLocaleDateString()}</span>
              </p>
              {startedAt && (
                <p className="text-xs text-muted-foreground">
                  Started {new Date(startedAt).toLocaleDateString()} - 30 days, same as every real-world monthly
                  subscription
                </p>
              )}
              <p className="text-xs text-muted-foreground">
                Access stops automatically once it lapses - renew here any time before or after to keep it going.
              </p>
            </div>
          )}

          {wallet && currentTier === "NONE" && expiresAt && (
            <div className="glass-subtle rounded-xl p-4 max-w-md mx-auto text-center space-y-1 border border-[#F43F5E]/30">
              <p className="text-sm text-[#F43F5E]">
                Your plan expired on <span className="font-mono">{new Date(expiresAt).toLocaleDateString()}</span>
              </p>
              <p className="text-xs text-muted-foreground">
                Manual and automated trading are both locked until you renew - choose a plan above to pick back up.
              </p>
            </div>
          )}

          {lastTxSignature && (
            <div className="glass-subtle rounded-xl p-3.5 max-w-xs mx-auto text-left">
              <p className="text-xs text-[#10B981] flex items-center gap-1.5 mb-2.5">
                <Check className="size-3.5" /> Payment confirmed (devnet)
              </p>
              <div className="space-y-1.5 text-xs">
                <div className="flex justify-between">
                  <span className="text-muted-foreground">Status</span>
                  <span className="text-[#10B981] font-medium">Confirmed</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-muted-foreground">Instruction</span>
                  <span className="text-white font-mono">UpgradeSubscription</span>
                </div>
                <div className="flex justify-between gap-2">
                  <span className="text-muted-foreground shrink-0">Signature</span>
                  <span className="text-white font-mono truncate" title={lastTxSignature}>
                    {lastTxSignature.slice(0, 6)}...{lastTxSignature.slice(-6)}
                  </span>
                </div>
              </div>
              <a
                href={`https://solscan.io/tx/${lastTxSignature}?cluster=devnet`}
                target="_blank"
                rel="noopener noreferrer"
                className="text-xs text-[#FF6B00] hover:underline inline-flex items-center gap-1 mt-2.5"
              >
                Full details on Solscan <ExternalLink className="size-3" />
              </a>
            </div>
          )}

          {refreshNotice && (
            <p className="text-center text-sm text-[#FBBF24] max-w-md mx-auto">{refreshNotice}</p>
          )}

          {upgradeError && (
            <p className="text-center text-sm text-[#F43F5E] max-w-md mx-auto">{upgradeError}</p>
          )}

          <p className="text-center text-xs text-muted-foreground">
            All three plans are real on-chain payments (0.12 SOL for Basic, 0.3 SOL for Pro, 0.6 SOL for Premium -
            devnet SOL, not real money) - your wallet will ask you to sign and pay. There is no free plan.
          </p>
        </div>
      </main>
    </div>
  )
}
