"use client"

import { useEffect, useState } from "react"
import dynamic from "next/dynamic"
import { useConnection, useWallet } from "@solana/wallet-adapter-react"
import { Button } from "@/components/ui/button"
import { api, formatUSD, type ManualPortfolio } from "@/lib/api"
import { useWalletAuth } from "@/lib/use-wallet-auth"
import { useSignalReport } from "@/lib/use-signal-report"
import {
  buildRecordTradeInstruction,
  buildSwapInstruction,
  computeTradeSwapAmount,
  getPoolReserves,
  getTraderGoldBalance,
  quoteSwapAmountOut,
  type SwapDirection,
} from "@/lib/alphatrade-program"
import { Transaction } from "@solana/web3.js"
import { motion, AnimatePresence } from "framer-motion"
import { cn } from "@/lib/utils"
import { Loader2, Check, X, TrendingUp, TrendingDown, Wallet, Link2, Link2Off, ExternalLink, Lock } from "lucide-react"

// Solana's public devnet RPC is shared/rate-limited and known to
// intermittently throw generic transient errors under any real usage
// (confirmed from this project's own browser console logs). Most such
// failures succeed on a prompt retry, so wrap any single RPC call in one
// short retry instead of failing the whole trade on one bad request -
// this is the real, account-free fix for that class of error.
async function withRetry<T>(fn: () => Promise<T>, retries = 2, delayMs = 800): Promise<T> {
  let lastErr: unknown
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      return await fn()
    } catch (e) {
      lastErr = e
      if (attempt < retries) await new Promise((r) => setTimeout(r, delayMs))
    }
  }
  throw lastErr
}

const WalletMultiButton = dynamic(
  () => import("@solana/wallet-adapter-react-ui").then((m) => m.WalletMultiButton),
  { ssr: false }
)

type Side = "BUY" | "SELL"
type PanelStatus = "idle" | "loading" | "submitting" | "signing" | "success" | "error"
type OnChainStatus = "recorded" | "declined" | "failed" | null
// Whether the real on-chain swap was actually included alongside the
// record_trade receipt this time - "skipped" covers the one legitimate
// case (a brand-new wallet's first-ever SELL with still no xGOLD on
// hand, even after the starter grant attempt).
type SwapInclusion = "included" | "skipped" | null

export function ManualTradePanel() {
  const { publicKey, sendTransaction } = useWallet()
  const { connection } = useConnection()
  const [portfolio, setPortfolio] = useState<ManualPortfolio | null>(null)
  const { report: signal } = useSignalReport()
  const [side, setSide] = useState<Side>("BUY")
  const [percent, setPercent] = useState(25)
  const [status, setStatus] = useState<PanelStatus>("loading")
  const [errorMsg, setErrorMsg] = useState("")
  const [lastTrade, setLastTrade] = useState<{ side: Side; usdAmount: number; price: number } | null>(null)
  const [onChainStatus, setOnChainStatus] = useState<OnChainStatus>(null)
  const [txSignature, setTxSignature] = useState<string | null>(null)
  const [txDetails, setTxDetails] = useState<{ blockTime: number | null; slot: number; feeSol: number } | null>(null)
  const [swapInclusion, setSwapInclusion] = useState<SwapInclusion>(null)
  const [tier, setTier] = useState<"NONE" | "BASIC" | "PRO" | null>(null)

  const wallet = publicKey?.toBase58() ?? null
  const { ensureAuthenticated } = useWalletAuth()

  useEffect(() => {
    if (!wallet) return
    api
      .getManualPortfolio(wallet)
      .then((p) => {
        setPortfolio(p)
        setStatus("idle")
      })
      .catch((e) => {
        setErrorMsg(String(e))
        setStatus("error")
      })
    api.getSubscription(wallet).then((s) => setTier(s.tier)).catch(() => {})
  }, [wallet])

  if (!publicKey) {
    return (
      <div className="py-12 text-center space-y-4">
        <div className="flex justify-center">
          <div className="flex size-14 items-center justify-center rounded-full border-2 border-[#FF6B00]">
            <Wallet className="size-6 text-[#FF6B00]" />
          </div>
        </div>
        <div>
          <p className="font-medium text-white mb-1">Connect your wallet to trade</p>
          <p className="text-sm text-muted-foreground">Your wallet is your AlphaTrade account - no separate login needed.</p>
        </div>
        <div className="flex justify-center pt-2">
          <WalletMultiButton />
        </div>
      </div>
    )
  }

  if (tier === "NONE") {
    return (
      <div className="py-12 text-center space-y-4">
        <div className="flex justify-center">
          <div className="flex size-14 items-center justify-center rounded-full border-2 border-[#FF6B00]">
            <Lock className="size-6 text-[#FF6B00]" />
          </div>
        </div>
        <div>
          <p className="font-medium text-white mb-1">Basic plan required</p>
          <p className="text-sm text-muted-foreground">Manual trading needs a Basic or Pro subscription - there&apos;s no free plan.</p>
        </div>
        <div className="flex justify-center pt-2">
          <Button asChild className="bg-[#FF6B00] hover:bg-[#FF6B00]/80">
            <a href="/pricing">View Plans</a>
          </Button>
        </div>
      </div>
    )
  }

  if (status === "loading" || !portfolio) {
    return (
      <div className="py-12 text-center text-sm text-muted-foreground">
        {status === "error" ? (
          <span className="text-[#F43F5E]">Could not reach backend: {errorMsg}</span>
        ) : (
          "Loading manual portfolio..."
        )}
      </div>
    )
  }

  // Available base for the slider: cash when buying, current gold value when selling.
  const available = side === "BUY" ? portfolio.cash : portfolio.gold_value
  const usdAmount = (available * percent) / 100
  // Standard gold lot size: 1 lot = 100 troy oz (same convention used by
  // COMEX futures and most retail gold CFD brokers). Trading itself still
  // runs in USD/oz under the hood (the API, the on-chain swap) - this is
  // purely how the size is displayed/entered, converted back to USD via
  // the live price for the actual trade.
  const GOLD_LOT_SIZE_OZ = 100
  const goldOunces = portfolio.current_price > 0 ? usdAmount / portfolio.current_price : 0
  const lots = goldOunces / GOLD_LOT_SIZE_OZ

  const handleSubmit = () => {
    if (usdAmount <= 0 || !wallet || !publicKey) return
    setStatus("submitting")
    setOnChainStatus(null)
    setTxSignature(null)
    setTxDetails(null)
    setSwapInclusion(null)
    const submittedSide = side
    const submittedAmount = usdAmount
    let authedToken: string | null = null
    const placeOrder = (token: string) => {
      authedToken = token
      return submittedSide === "BUY" ? api.manualBuy(submittedAmount, token) : api.manualSell(submittedAmount, token)
    }

    ensureAuthenticated()
      .then(placeOrder)
      .catch((e) => {
        // A cached session token can go stale if the backend restarted
        // since it was issued (its session store is in-memory) - retry
        // once with a fresh sign-in instead of failing on a dead token.
        if (!String(e).includes("401")) throw e
        return ensureAuthenticated(true).then(placeOrder)
      })
      .then(async (p) => {
        setPortfolio(p)
        const filled = p.trades[p.trades.length - 1]
        setLastTrade({ side: submittedSide, usdAmount: filled?.usd_amount ?? submittedAmount, price: filled?.price ?? p.current_price })

        // The paper trade already happened and is the source of truth -
        // this on-chain record is a best-effort, tamper-proof receipt of
        // it. If the wallet rejects or the transaction fails, the trade
        // itself still stands; we just tell the user honestly that it
        // wasn't recorded on-chain rather than failing the whole order.
        if (!filled) {
          setStatus("success")
          return
        }
        setStatus("signing")
        try {
          const direction: SwapDirection = submittedSide === "BUY" ? "SOL_TO_GOLD" : "GOLD_TO_SOL"

          // A brand-new wallet's first-ever SELL has no xGOLD to give yet -
          // ask for the one-time starter grant before deciding whether the
          // swap leg can actually run this time.
          if (direction === "GOLD_TO_SOL") {
            try {
              await fetch("/api/grant-starter-gold", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ wallet: publicKey.toBase58() }),
              })
            } catch (e) {
              console.error("starter gold grant failed:", e)
            }
          }

          const [reserves, goldBalance] = await Promise.all([
            getPoolReserves(connection),
            direction === "GOLD_TO_SOL" ? getTraderGoldBalance(connection, publicKey) : Promise.resolve(null),
          ])
          const poolPrice = Number(reserves.solReserveLamports) / 1e9 / (Number(reserves.goldReserveRaw) / 1e6)

          const swapAmountIn = computeTradeSwapAmount(filled.usd_amount, direction, poolPrice)
          const canSwap = direction === "SOL_TO_GOLD" ? true : goldBalance !== null && goldBalance >= swapAmountIn

          const recordIx = await buildRecordTradeInstruction(
            connection,
            publicKey,
            submittedSide,
            BigInt(Math.round(filled.usd_amount * 100)),
            BigInt(Math.round(filled.price * 100)),
            BigInt(Math.round(filled.gold_units * 1_000_000))
          )

          const tx = new Transaction()
          if (canSwap && swapAmountIn > 0n) {
            const [reserveIn, reserveOut] =
              direction === "SOL_TO_GOLD"
                ? [reserves.solReserveLamports, reserves.goldReserveRaw]
                : [reserves.goldReserveRaw, reserves.solReserveLamports]
            const quotedOut = quoteSwapAmountOut(swapAmountIn, reserveIn, reserveOut)
            const minAmountOut = (quotedOut * 990n) / 1000n // 1% slippage tolerance
            tx.add(buildSwapInstruction(publicKey, direction, swapAmountIn, minAmountOut))
            setSwapInclusion("included")
          } else {
            setSwapInclusion("skipped")
          }
          tx.add(recordIx)
          tx.feePayer = publicKey

          // Re-fetches a FRESH blockhash on every retry attempt (a stale
          // one would just fail again) - the public devnet RPC's transient
          // "Unexpected error" failures mostly succeed on a prompt retry.
          const { signature, blockhash, lastValidBlockHeight } = await withRetry(async () => {
            const bh = await connection.getLatestBlockhash()
            tx.recentBlockhash = bh.blockhash
            const sig = await sendTransaction(tx, connection)
            return { signature: sig, blockhash: bh.blockhash, lastValidBlockHeight: bh.lastValidBlockHeight }
          })
          setTxSignature(signature)

          // sendTransaction only returns once the signature is BROADCAST,
          // not once Solana has actually confirmed it - without this wait,
          // the UI was marking trades "recorded" (or showing an explorer link)
          // before the network had processed the transaction at all, which
          // is exactly why the explorer link sometimes showed nothing yet
          // or the record was later reported as failed with no real reason.
          const confirmation = await withRetry(() =>
            connection.confirmTransaction({ signature, blockhash, lastValidBlockHeight }, "confirmed")
          )
          if (confirmation.value.err) {
            console.error("record_trade confirmed but failed on-chain:", confirmation.value.err)
            setOnChainStatus("failed")
          } else {
            // Pull the real, network-confirmed details (actual block time,
            // slot, fee paid) instead of only linking out to an explorer -
            // the user can see exactly when/how this settled without
            // leaving the app. This also doubles as a short propagation
            // buffer: RPC confirmation lands before devnet explorers finish
            // indexing the tx, so retrying this fetch for a couple seconds
            // before showing the explorer link is what keeps that link from
            // 404ing right after confirmation.
            try {
              const parsed = await withRetry(
                () => connection.getParsedTransaction(signature, { maxSupportedTransactionVersion: 0 }),
                4,
                1200
              )
              if (parsed) {
                setTxDetails({
                  blockTime: parsed.blockTime ?? null,
                  slot: parsed.slot,
                  feeSol: (parsed.meta?.fee ?? 0) / 1e9,
                })
              }
            } catch (e) {
              console.error("Could not fetch confirmed transaction details:", e)
            }
            setOnChainStatus("recorded")
            // Persist the signature server-side against this exact trade,
            // so Trade History can always show a working explorer link for
            // past trades - not just the one in this success popup, which
            // is lost on refresh/navigation since it only ever lived in
            // this component's state.
            if (authedToken) {
              try {
                await api.attachTradeSignature(filled.timestamp, signature, authedToken)
              } catch (e) {
                console.error("Could not persist tx signature to trade history:", e)
              }
            }
          }
        } catch (e) {
          // Log the raw error (including Solana's own simulation logs, when
          // present) so a failure is actually diagnosable from the browser
          // console instead of vanishing into a generic status flag.
          console.error("record_trade failed:", e)
          const err = e as { logs?: string[] }
          if (err?.logs) console.error("Simulation logs:", err.logs)
          const message = String(e)
          setOnChainStatus(message.includes("reject") || message.includes("User rejected") ? "declined" : "failed")
        }
        setStatus("success")
      })
      .catch((e) => {
        setErrorMsg(String(e))
        setStatus("error")
      })
  }

  if (status === "submitting") {
    return (
      <div className="py-16 text-center">
        <motion.div animate={{ rotate: 360 }} transition={{ duration: 1.2, repeat: Infinity, ease: "linear" }} className="mx-auto mb-6">
          <div className="size-16 rounded-full bg-[rgba(255,107,0,0.2)] flex items-center justify-center glow-accent">
            <Loader2 className="size-8 text-[#FF6B00]" />
          </div>
        </motion.div>
        <p className="font-medium text-lg mb-2">Placing order...</p>
        <p className="text-sm text-[#94A3B8]">Executing at the live price</p>
      </div>
    )
  }

  if (status === "signing") {
    return (
      <div className="py-16 text-center">
        <motion.div animate={{ rotate: 360 }} transition={{ duration: 1.2, repeat: Infinity, ease: "linear" }} className="mx-auto mb-6">
          <div className="size-16 rounded-full bg-[rgba(255,107,0,0.2)] flex items-center justify-center glow-accent">
            <Link2 className="size-8 text-[#FF6B00]" />
          </div>
        </motion.div>
        <p className="font-medium text-lg mb-2">Order filled - confirm in your wallet</p>
        <p className="text-sm text-[#94A3B8]">Signing a real swap plus a permanent on-chain record of this trade</p>
      </div>
    )
  }

  if (status === "success") {
    return (
      <div className="py-16 text-center">
        <motion.div
          initial={{ scale: 0 }}
          animate={{ scale: 1 }}
          transition={{ type: "spring", stiffness: 200, damping: 12 }}
          className="size-20 rounded-full bg-[rgba(16,185,129,0.2)] flex items-center justify-center mx-auto mb-6"
          style={{ boxShadow: "0 0 40px rgba(16,185,129,0.4)" }}
        >
          <Check className="size-10 text-[#10B981]" />
        </motion.div>
        <p className="font-bold text-xl text-[#10B981] mb-2">Order filled</p>
        <p className="text-sm text-[#94A3B8] mb-3">
          {lastTrade?.side === "BUY" ? "Bought" : "Sold"} {formatUSD(lastTrade?.usdAmount ?? 0)} of gold at {formatUSD(lastTrade?.price ?? portfolio.current_price)}
        </p>
        {onChainStatus === "recorded" && txSignature && (
          <div className="mb-6 glass-subtle rounded-xl p-3.5 text-left max-w-xs mx-auto">
            <p className="text-xs text-[#10B981] flex items-center gap-1.5 mb-2.5">
              <Link2 className="size-3.5" /> Recorded on-chain (devnet)
            </p>
            <div className="space-y-1.5 text-xs">
              <div className="flex justify-between">
                <span className="text-muted-foreground">Status</span>
                <span className="text-[#10B981] font-medium">Confirmed</span>
              </div>
              <div className="flex justify-between">
                <span className="text-muted-foreground">Instruction</span>
                <span className="text-white font-mono">
                  {swapInclusion === "included" ? "Swap + RecordTrade" : "RecordTrade"}
                </span>
              </div>
              {txDetails?.blockTime != null && (
                <div className="flex justify-between gap-2">
                  <span className="text-muted-foreground shrink-0">Settled</span>
                  <span className="text-white font-mono text-right">
                    {new Date(txDetails.blockTime * 1000).toLocaleString()}
                  </span>
                </div>
              )}
              {txDetails && (
                <>
                  <div className="flex justify-between">
                    <span className="text-muted-foreground">Slot</span>
                    <span className="text-white font-mono">{txDetails.slot.toLocaleString()}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-muted-foreground">Network fee</span>
                    <span className="text-white font-mono">{txDetails.feeSol.toFixed(6)} SOL</span>
                  </div>
                </>
              )}
              <div className="flex justify-between gap-2">
                <span className="text-muted-foreground shrink-0">Signature</span>
                <span className="text-white font-mono truncate" title={txSignature}>
                  {txSignature.slice(0, 6)}...{txSignature.slice(-6)}
                </span>
              </div>
            </div>
            <div className="flex items-center gap-3 mt-2.5">
              <a
                href={`https://explorer.solana.com/tx/${txSignature}?cluster=devnet`}
                target="_blank"
                rel="noopener noreferrer"
                className="text-xs text-[#FF6B00] hover:underline inline-flex items-center gap-1"
              >
                View on Solana Explorer <ExternalLink className="size-3" />
              </a>
              <a
                href={`https://solscan.io/tx/${txSignature}?cluster=devnet`}
                target="_blank"
                rel="noopener noreferrer"
                className="text-xs text-muted-foreground hover:text-white hover:underline inline-flex items-center gap-1"
              >
                or Solscan <ExternalLink className="size-3" />
              </a>
            </div>
          </div>
        )}
        {onChainStatus === "recorded" && swapInclusion === "skipped" && (
          <p className="text-xs text-muted-foreground flex items-center justify-center gap-1.5 mb-6">
            <Link2Off className="size-3.5" /> Swap leg skipped - no xGOLD on hand yet to sell
          </p>
        )}
        {onChainStatus === "declined" && (
          <p className="text-xs text-muted-foreground flex items-center justify-center gap-1.5 mb-6">
            <Link2Off className="size-3.5" /> On-chain record skipped - signature declined
          </p>
        )}
        {onChainStatus === "failed" && (
          <p className="text-xs text-[#F43F5E] flex items-center justify-center gap-1.5 mb-6">
            <Link2Off className="size-3.5" /> Trade filled, but the on-chain record failed to confirm
          </p>
        )}
        <Button
          variant="outline"
          className="glass-subtle border-[rgba(255,255,255,0.1)]"
          onClick={() => {
            setStatus("idle")
            setPercent(25)
          }}
        >
          Place another order
        </Button>
      </div>
    )
  }

  if (status === "error") {
    return (
      <div className="py-16 text-center">
        <div className="size-20 rounded-full bg-[rgba(244,63,94,0.2)] flex items-center justify-center mx-auto mb-6">
          <X className="size-10 text-[#F43F5E]" />
        </div>
        <p className="font-bold text-xl text-[#F43F5E] mb-2">Order failed</p>
        <p className="text-sm text-[#94A3B8] mb-6">{errorMsg}</p>
        <Button variant="outline" className="glass-subtle border-[rgba(255,255,255,0.1)]" onClick={() => setStatus("idle")}>
          Try again
        </Button>
      </div>
    )
  }

  return (
    <div className="space-y-4 py-2">
      {/* Live model signal - reference only, not forced */}
      {signal && (
        <div className="flex items-center justify-between p-3 glass-subtle rounded-xl text-sm">
          <span className="text-[#94A3B8]">Model currently suggests</span>
          <span className={cn("font-bold flex items-center gap-1", signal.action === "BUY" ? "text-[#10B981]" : "text-[#F43F5E]")}>
            {signal.action === "BUY" ? <TrendingUp className="size-3.5" /> : <TrendingDown className="size-3.5" />}
            {signal.action} ({(signal.price.confidence * 100).toFixed(0)}%)
          </span>
        </div>
      )}

      {/* Buy / Sell toggle */}
      <div className="grid grid-cols-2 gap-2 p-1 glass-subtle rounded-xl">
        <button
          onClick={() => { setSide("BUY"); setPercent(25) }}
          className={cn(
            "py-2.5 rounded-lg text-sm font-bold transition-colors",
            side === "BUY" ? "bg-[#10B981] text-[#0A0A0A]" : "text-muted-foreground hover:text-white"
          )}
        >
          Buy Gold
        </button>
        <button
          onClick={() => { setSide("SELL"); setPercent(25) }}
          className={cn(
            "py-2.5 rounded-lg text-sm font-bold transition-colors",
            side === "SELL" ? "bg-[#F43F5E] text-[#0A0A0A]" : "text-muted-foreground hover:text-white"
          )}
        >
          Sell Gold
        </button>
      </div>

      {/* Available balance */}
      <div className="flex items-center justify-between text-xs text-muted-foreground px-1">
        <span>Available ({side === "BUY" ? "cash" : "gold held"})</span>
        <span className="font-mono text-white">{formatUSD(available)}</span>
      </div>

      {/* Amount */}
      <div className="glass-subtle rounded-xl p-4">
        <div className="flex items-baseline justify-between mb-1">
          <span className="text-2xl font-bold font-mono">{lots.toFixed(2)} lots</span>
          <span className="text-xs text-muted-foreground">{percent}%</span>
        </div>
        <p className="text-xs text-muted-foreground mb-3">
          {goldOunces.toFixed(2)} oz &middot; {formatUSD(usdAmount)}
        </p>
        <input
          type="range"
          min={0}
          max={100}
          step={5}
          value={percent}
          onChange={(e) => setPercent(Number(e.target.value))}
          className="w-full accent-[#FF6B00]"
        />
        <div className="flex gap-2 mt-3">
          {[25, 50, 75, 100].map((p) => (
            <button
              key={p}
              onClick={() => setPercent(p)}
              className={cn(
                "flex-1 py-1.5 rounded-md text-xs font-medium transition-colors",
                percent === p ? "bg-[#FF6B00] text-white" : "glass-subtle text-muted-foreground hover:text-white"
              )}
            >
              {p === 100 ? "Max" : `${p}%`}
            </button>
          ))}
        </div>
      </div>

      <Button
        onClick={handleSubmit}
        disabled={usdAmount <= 0}
        className={cn(
          "w-full py-6 text-base font-bold disabled:opacity-50",
          side === "BUY" ? "bg-[#10B981] hover:bg-[#10B981]/80" : "bg-[#F43F5E] hover:bg-[#F43F5E]/80"
        )}
      >
        {side === "BUY" ? "Place Buy Order" : "Place Sell Order"}
      </Button>

      <p className="text-xs text-muted-foreground text-center">
        Separate paper account - your own trades, your own timing. Starting balance $100,000, real live gold price.
      </p>
    </div>
  )
}
