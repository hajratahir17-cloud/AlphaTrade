"use client"

import { useEffect, useState } from "react"
import { useRouter } from "next/navigation"
import { useWallet } from "@solana/wallet-adapter-react"
import { Navbar } from "@/components/layout/navbar"
import { AnimatedBackground } from "@/components/layout/glass-card"
import { api } from "@/lib/api"

export default function DashboardLayout({
  children,
}: {
  children: React.ReactNode
}) {
  const { publicKey, connected, connecting } = useWallet()
  const router = useRouter()

  // Some real Solflare sessions populate `publicKey` correctly but never
  // flip the separate `connected` boolean true (a known wallet-adapter
  // quirk, not something fixable from this app's side) - treat having a
  // real public key as sufficient proof of being connected everywhere
  // below, instead of trusting `connected` alone.
  const isConnected = connected || !!publicKey

  // No subscription = no entry, even with a connected wallet. Checked
  // once per wallet, right here in the shared layout, so every page
  // under /dashboard is covered by a single gate instead of relying on
  // each page to remember to check for itself.
  const [tier, setTier] = useState<"NONE" | "BASIC" | "PRO" | "PREMIUM" | null>(null)
  useEffect(() => {
    if (!publicKey) {
      // Only clear a resolved tier on a genuine disconnect, not a momentary
      // publicKey flicker while `connected` is still true - otherwise a
      // brief flicker drops the user back to the loading screen mid-session.
      if (!isConnected) setTier(null)
      return
    }
    api.getSubscription(publicKey.toBase58()).then((s) => setTier(s.tier)).catch(() => {})
  }, [publicKey, isConnected])

  useEffect(() => {
    if (tier === "NONE") router.replace("/pricing")
  }, [tier, router])

  // Trap the browser Back button once genuinely inside the app (same
  // pattern used by banking/trading apps) - a logged-in session should
  // only ever be exited via the explicit Disconnect action, never by
  // accidentally navigating backward out of it. Every "back" press just
  // re-pushes the current URL, so the user stays put.
  const trapped = isConnected && tier !== null && tier !== "NONE"
  useEffect(() => {
    if (!trapped) return
    window.history.pushState(null, "", window.location.href)
    const onPopState = () => {
      window.history.pushState(null, "", window.location.href)
    }
    window.addEventListener("popstate", onPopState)
    return () => window.removeEventListener("popstate", onPopState)
  }, [trapped])

  // The wallet provider has autoConnect enabled, so a returning user's
  // wallet reconnects silently a moment after mount - give that a brief
  // grace period before deciding "not connected" and bouncing them back
  // to the landing page, otherwise every refresh would flash-redirect a
  // genuinely-connected user before autoConnect has a chance to resolve.
  const [graceOver, setGraceOver] = useState(false)
  useEffect(() => {
    const t = setTimeout(() => setGraceOver(true), 400)
    return () => clearTimeout(t)
  }, [])

  // Hard upper bound on top of the grace period above: on a cold, direct
  // page load (not client-side Link navigation), the wallet-adapter's
  // autoConnect can occasionally leave `connecting` stuck true and never
  // settle to either true or false connected - which otherwise left users
  // stuck on "Connect your wallet to continue..." forever, with no escape
  // except manually editing the URL back to "/". After this timeout we
  // stop waiting on `connecting` entirely and decide from `connected` alone.
  const [forceTimedOut, setForceTimedOut] = useState(false)
  useEffect(() => {
    const t = setTimeout(() => setForceTimedOut(true), 6000)
    return () => clearTimeout(t)
  }, [])

  // Same effect covers both cases: no wallet connected on arrival, AND a
  // wallet that was connected but got disconnected while inside the app
  // (locked extension, manual disconnect, revoked session) - either way
  // `connected` goes false and this sends them back to connect again.
  useEffect(() => {
    if (!isConnected && graceOver && (forceTimedOut || !connecting)) {
      router.replace("/")
    }
  }, [graceOver, forceTimedOut, connecting, isConnected, router])

  if (!isConnected) {
    return (
      <div className="min-h-screen flex items-center justify-center relative">
        <AnimatedBackground static />
        <p className="text-sm text-muted-foreground relative z-10">Connect your wallet to continue...</p>
      </div>
    )
  }

  if (tier === null || tier === "NONE") {
    return (
      <div className="min-h-screen flex items-center justify-center relative">
        <AnimatedBackground static />
        <p className="text-sm text-muted-foreground relative z-10">
          {tier === "NONE" ? "A subscription is required - redirecting to pricing..." : "Checking subscription..."}
        </p>
      </div>
    )
  }

  return (
    <div className="min-h-screen flex flex-col relative">
      <AnimatedBackground static />
      <Navbar />
      <main className="flex-1 p-6 pt-24">
        <div className="mx-auto max-w-[1800px] relative z-10">
          {children}
        </div>
      </main>
    </div>
  )
}
