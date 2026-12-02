"use client"

import Link from "next/link"
import dynamic from "next/dynamic"
import { useEffect, useRef, useState } from "react"
import { usePathname, useRouter } from "next/navigation"
import { useWallet } from "@solana/wallet-adapter-react"
import { api, type AppNotification } from "@/lib/api"
import { useWalletAuth } from "@/lib/use-wallet-auth"
import { useSignalReport } from "@/lib/use-signal-report"
import { cn } from "@/lib/utils"
import { BrandLockup } from "@/components/layout/brand-lockup"
import { motion, AnimatePresence, useReducedMotion } from "framer-motion"
import {
  LayoutDashboard,
  History,
  Wifi,
  Wallet,
  TrendingUp,
  Search,
  Bell,
  X,
  Bot,
} from "lucide-react"

// Solana wallet connect/account button, themed via .wallet-adapter-button
// overrides in globals.css - dynamically imported with ssr:false since
// the wallet adapter reads browser-only APIs (window.solana, etc.) that
// don't exist during server-side rendering.
const WalletMultiButton = dynamic(
  () => import("@solana/wallet-adapter-react-ui").then((m) => m.WalletMultiButton),
  { ssr: false }
)

const navItems = [
  { href: "/dashboard", label: "Dashboard", icon: LayoutDashboard },
  { href: "/dashboard/portfolio", label: "Portfolio", icon: Wallet },
  { href: "/dashboard/trades", label: "Trade", icon: History },
  { href: "/dashboard/automated", label: "Automated", icon: Bot },
  { href: "/dashboard/market", label: "Market", icon: TrendingUp },
]

interface Alert {
  id: string
  severity: "warning" | "critical"
  message: string
}

export function Navbar() {
  const pathname = usePathname()
  const router = useRouter()
  const { publicKey } = useWallet()
  const wallet = publicKey?.toBase58() ?? null
  const { ensureAuthenticated } = useWalletAuth()
  const [ticker, setTicker] = useState<{ price: number; changePct: number } | null>(null)
  const prefersReducedMotion = useReducedMotion()
  const [isLive, setIsLive] = useState(false)
  const [alerts, setAlerts] = useState<Alert[]>([])
  const [userNotifications, setUserNotifications] = useState<AppNotification[]>([])
  const [showSearch, setShowSearch] = useState(false)
  const [showNotifications, setShowNotifications] = useState(false)
  const [searchQuery, setSearchQuery] = useState("")
  const searchRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    const fetchPrice = () => {
      // The live price feed gives today's real current price; the history
      // endpoint gives yesterday's close for a real %-change reference -
      // previously this ticker quietly only showed the historical close,
      // not an actual live tick.
      Promise.all([api.getLivePrice(), api.getPriceHistory(2)])
        .then(([live, history]) => {
          const prevClose = history.length > 0 ? history[history.length - 1].close : live.price
          setTicker({ price: live.price, changePct: ((live.price - prevClose) / prevClose) * 100 })
          setIsLive(true)
        })
        .catch(() => setIsLive(false))
    }
    fetchPrice()
    // Backend now serves this from Binance's public PAXG/USDT ticker
    // (no API-key quota to protect, 5s server-side cache), so the nav
    // ticker can poll far more often than the old 60s Twelve Data
    // interval and still show a genuinely live-moving price.
    const interval = setInterval(fetchPrice, 5_000)
    return () => clearInterval(interval)
  }, [])

  // Real alerts derived from the live signal report - crisis mode and
  // signal health are both always present regardless of wallet
  // connection, so these are genuine system-state warnings, not
  // fabricated notification content. Shared fetch/poll via
  // useSignalReport instead of this component hitting /api/signal on
  // its own.
  const { report: signalReport } = useSignalReport()
  useEffect(() => {
    if (!signalReport) return
    const next: Alert[] = []
    if (signalReport.crisis_mode.status !== "NORMAL") {
      next.push({
        id: "crisis",
        severity: signalReport.crisis_mode.status === "CRISIS" ? "critical" : "warning",
        message: `Crisis mode: ${signalReport.crisis_mode.status} - ${signalReport.crisis_mode.message}`,
      })
    }
    if (signalReport.signal_health.status === "DEGRADED" || signalReport.signal_health.status === "CRITICAL") {
      next.push({
        id: "health",
        severity: signalReport.signal_health.status === "CRITICAL" ? "critical" : "warning",
        message: `Signal health: ${signalReport.signal_health.status} - ${signalReport.signal_health.message}`,
      })
    }
    setAlerts(next)
  }, [signalReport])

  // Per-wallet notifications - automated-trade confirmations and
  // triggered custom alerts. Separate from the system alerts above
  // (those are global; these are only for the connected wallet).
  useEffect(() => {
    if (!wallet) {
      setUserNotifications([])
      return
    }
    const fetchNotifications = () => {
      api.getNotifications(wallet).then(setUserNotifications).catch(() => {})
    }
    fetchNotifications()
    const interval = setInterval(fetchNotifications, 60_000)
    return () => clearInterval(interval)
  }, [wallet])

  const markAllRead = () => {
    if (!wallet || userNotifications.every((n) => n.read)) return
    ensureAuthenticated()
      .then((token) => api.markAllNotificationsRead(token))
      .then(setUserNotifications)
      .catch(() => {})
  }

  useEffect(() => {
    if (showSearch) searchRef.current?.focus()
  }, [showSearch])

  const filteredPages = navItems.filter((item) =>
    item.label.toLowerCase().includes(searchQuery.toLowerCase())
  )

  const goToPage = (href: string) => {
    router.push(href)
    setShowSearch(false)
    setSearchQuery("")
  }

  return (
    <motion.header
      initial={{ y: -100, opacity: 0 }}
      animate={{ y: 0, opacity: 1 }}
      transition={{ type: "spring", stiffness: 100, damping: 20 }}
      className="fixed top-0 left-0 right-0 z-50 border-b border-[#2A2A2A]"
      style={{ background: "rgba(10,10,10,0.97)", backdropFilter: "blur(24px)" }}
    >
      <div className="flex h-14 items-center justify-between px-6 max-w-7xl mx-auto">

        {/* Logo */}
        <motion.div whileHover={{ scale: 1.02 }} whileTap={{ scale: 0.97 }}>
          <BrandLockup />
        </motion.div>

        {/* Nav Links */}
        <nav className="flex items-center">
          {navItems.map((item) => {
            const isActive = pathname === item.href ||
              (item.href !== "/dashboard" && pathname.startsWith(item.href))

            return (
              <Link key={item.href} href={item.href}>
                <motion.div
                  whileHover={{ scale: 1.02 }}
                  whileTap={{ scale: 0.97 }}
                  className={cn(
                    "relative flex items-center gap-2 px-4 py-2 text-xs font-medium tracking-wider uppercase transition-colors",
                    isActive
                      ? "text-[#FF6B00]"
                      : "text-muted-foreground hover:text-white"
                  )}
                >
                  <item.icon className="size-3.5" />
                  <span className="hidden md:inline">{item.label}</span>
                  {isActive && (
                    <motion.div
                      layoutId="navUnderline"
                      className="absolute bottom-0 left-0 right-0 h-[2px] bg-[#FF6B00]"
                      style={{ boxShadow: "0 0 8px rgba(255,107,0,0.7)" }}
                      transition={{ type: "spring", stiffness: 500, damping: 35 }}
                    />
                  )}
                </motion.div>
              </Link>
            )
          })}
        </nav>

        {/* Right side */}
        <div className="flex items-center gap-2">

          {/* Live feed indicator - reflects the last real poll, not decorative */}
          <div className={cn(
            "hidden sm:flex items-center gap-2 border rounded px-3 py-1.5",
            isLive ? "border-[#2A2A2A]" : "border-[#2A2A2A] opacity-60"
          )}>
            <motion.div
              animate={isLive && !prefersReducedMotion ? { opacity: [1, 0.3, 1] } : { opacity: 1 }}
              transition={{ duration: 1.5, repeat: isLive && !prefersReducedMotion ? Infinity : 0 }}
            >
              <Wifi className={cn("size-3", isLive ? "text-[#10B981]" : "text-muted-foreground")} />
            </motion.div>
            <span className={cn(
              "text-[10px] font-mono tracking-wider uppercase",
              isLive ? "text-[#10B981]" : "text-muted-foreground"
            )}>
              {isLive ? "Live" : "Offline"}
            </span>
          </div>

          {/* Real XAU/USD ticker */}
          {ticker && (
            <div className="hidden lg:flex items-center gap-2 border border-[#2A2A2A] rounded px-3 py-1.5">
              <span className="text-[10px] font-mono text-muted-foreground">XAU/USD</span>
              <span className="text-[10px] font-mono font-bold text-white">
                {ticker.price.toFixed(2)}
              </span>
              <span className={cn(
                "text-[10px] font-mono",
                ticker.changePct >= 0 ? "text-[#10B981]" : "text-[#F43F5E]"
              )}>
                {ticker.changePct >= 0 ? "+" : ""}{ticker.changePct.toFixed(2)}%
              </span>
            </div>
          )}

          {/* Wallet connect/account - your wallet is your AlphaTrade account,
              no separate login. Persistent here like any real fintech/web3
              app header, instead of only surfacing inside the trade modal. */}
          <WalletMultiButton />

          {/* Search */}
          <div className="relative">
            <button
              type="button"
              onClick={() => { setShowSearch((v) => !v); setShowNotifications(false) }}
              className="flex items-center justify-center size-8 rounded-full text-muted-foreground hover:text-white hover:bg-[rgba(255,255,255,0.06)] transition-colors"
            >
              <Search className="size-4" />
            </button>
            <AnimatePresence>
              {showSearch && (
                <motion.div
                  initial={{ opacity: 0, y: -8, scale: 0.97 }}
                  animate={{ opacity: 1, y: 0, scale: 1 }}
                  exit={{ opacity: 0, y: -8, scale: 0.97 }}
                  transition={{ duration: 0.15 }}
                  className="absolute right-0 mt-2 w-64 rounded-xl border border-[#2A2A2A] bg-[#141414] p-2 shadow-xl"
                  style={{ backdropFilter: "blur(24px)" }}
                >
                  <input
                    ref={searchRef}
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" && filteredPages.length > 0) goToPage(filteredPages[0].href)
                      if (e.key === "Escape") setShowSearch(false)
                    }}
                    placeholder="Jump to a page..."
                    className="w-full h-8 px-2 mb-1 rounded-md bg-[#1A1A1A] border border-[#2A2A2A] text-white text-sm focus:border-[#FF6B00]/50 focus:outline-none"
                  />
                  {filteredPages.map((item) => (
                    <button
                      key={item.href}
                      type="button"
                      onClick={() => goToPage(item.href)}
                      className="flex w-full items-center gap-2 px-2 py-1.5 rounded-md text-sm text-white/80 hover:text-white hover:bg-[rgba(255,255,255,0.06)]"
                    >
                      <item.icon className="size-3.5 text-muted-foreground" />
                      {item.label}
                    </button>
                  ))}
                  {filteredPages.length === 0 && (
                    <p className="px-2 py-1.5 text-xs text-muted-foreground">No pages match.</p>
                  )}
                </motion.div>
              )}
            </AnimatePresence>
          </div>

          {/* Notifications - system alerts (crisis mode/signal health, global)
              plus this wallet's own inbox (automated-trade confirmations
              and triggered custom alerts) */}
          <div className="relative">
            <button
              type="button"
              onClick={() => { setShowNotifications((v) => !v); setShowSearch(false) }}
              className="relative flex items-center justify-center size-8 rounded-full text-muted-foreground hover:text-white hover:bg-[rgba(255,255,255,0.06)] transition-colors"
            >
              <Bell className="size-4" />
              {(alerts.length > 0 || userNotifications.some((n) => !n.read)) && (
                <span className="absolute top-1 right-1 size-2 rounded-full bg-[#F43F5E]" />
              )}
            </button>
            <AnimatePresence>
              {showNotifications && (
                <motion.div
                  initial={{ opacity: 0, y: -8, scale: 0.97 }}
                  animate={{ opacity: 1, y: 0, scale: 1 }}
                  exit={{ opacity: 0, y: -8, scale: 0.97 }}
                  transition={{ duration: 0.15 }}
                  className="absolute right-0 mt-2 w-80 rounded-xl border border-[#2A2A2A] bg-[#141414] p-2 shadow-xl max-h-[28rem] overflow-y-auto"
                  style={{ backdropFilter: "blur(24px)" }}
                >
                  <div className="flex items-center justify-between px-2 py-1.5">
                    <p className="text-xs font-semibold text-muted-foreground uppercase">System alerts</p>
                    <button type="button" onClick={() => setShowNotifications(false)} className="text-muted-foreground hover:text-white">
                      <X className="size-3.5" />
                    </button>
                  </div>
                  {alerts.length === 0 ? (
                    <p className="px-2 py-3 text-xs text-muted-foreground">
                      No active alerts - crisis mode and signal health are both normal.
                    </p>
                  ) : (
                    <div className="space-y-1 mb-2">
                      {alerts.map((a) => (
                        <div
                          key={a.id}
                          className={cn(
                            "px-2 py-2 rounded-md text-xs leading-relaxed",
                            a.severity === "critical" ? "bg-[rgba(244,63,94,0.1)] text-[#F43F5E]" : "bg-[rgba(234,179,8,0.1)] text-[#EAB308]"
                          )}
                        >
                          {a.message}
                        </div>
                      ))}
                    </div>
                  )}

                  {wallet && (
                    <>
                      <div className="flex items-center justify-between px-2 py-1.5 mt-1 border-t border-[#2A2A2A] pt-2">
                        <p className="text-xs font-semibold text-muted-foreground uppercase">Your notifications</p>
                        {userNotifications.some((n) => !n.read) && (
                          <button type="button" onClick={markAllRead} className="text-[10px] text-[#FF6B00] hover:underline">
                            Mark all read
                          </button>
                        )}
                      </div>
                      {userNotifications.length === 0 ? (
                        <p className="px-2 py-3 text-xs text-muted-foreground">
                          Nothing yet - automated trades and triggered alerts will show up here.
                        </p>
                      ) : (
                        <div className="space-y-1">
                          {userNotifications.map((n) => (
                            <div
                              key={n.id}
                              className={cn(
                                "px-2 py-2 rounded-md text-xs leading-relaxed",
                                n.read ? "text-muted-foreground" : "bg-[rgba(255,107,0,0.08)] text-white"
                              )}
                            >
                              <span className="font-mono text-[9px] uppercase tracking-wider text-[#FF6B00] block mb-0.5">
                                {n.kind === "automated_trade" ? "Automated trade" : "Alert"}
                              </span>
                              {n.message}
                            </div>
                          ))}
                        </div>
                      )}
                    </>
                  )}
                </motion.div>
              )}
            </AnimatePresence>
          </div>
        </div>
      </div>
    </motion.header>
  )
}
