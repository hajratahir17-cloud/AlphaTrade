"use client"

import { useEffect, useState } from "react"
import { Button } from "@/components/ui/button"
import { GlassCard, AnimatedBackground } from "@/components/layout/glass-card"
import { Logo } from "@/components/layout/logo"
import { BrandLockup } from "@/components/layout/brand-lockup"
import { OrbitScene } from "@/components/layout/orbit-scene"
import { motion, useScroll, useTransform, AnimatePresence } from "framer-motion"
import Link from "next/link"
import { useRef } from "react"
import { api, formatUSD, type PricePoint } from "@/lib/api"
import { LineChart, Newspaper, Activity, ArrowRight, TrendingUp, TrendingDown, PieChart, Landmark, Blocks, Mail } from "lucide-react"
import { IconBadge } from "@/components/layout/icon-badge"
import { MaskRevealText } from "@/components/layout/mask-reveal-text"
import { cn } from "@/lib/utils"
import dynamic from "next/dynamic"
import { useWallet } from "@solana/wallet-adapter-react"
import { useRouter } from "next/navigation"

// Wallet state can't be known during SSR, so this must be client-only -
// otherwise the server markup ("Select Wallet") mismatches whatever the
// client renders once a wallet session is detected, causing a hydration error.
const WalletMultiButton = dynamic(
  () => import("@solana/wallet-adapter-react-ui").then((m) => m.WalletMultiButton),
  { ssr: false }
)

const features = [
  { icon: LineChart, title: "Price Direction Model", description: "An AI model reads gold's price action and calls the next move, every single day." },
  { icon: Newspaper, title: "News Sentiment Engine", description: "A language model reads live gold headlines and scores market sentiment in real time." },
  { icon: Activity, title: "Live Trading Portfolio", description: "A running portfolio tracks every call against real price moves - equity, accuracy, all of it." },
  { icon: Blocks, title: "Built on Solana", description: "Wallet-connected and decentralized, powered by Solana." },
]

const goldReasons = [
  { icon: Landmark, statement: "Helped preserve purchasing power across both high and low inflation environments" },
  { icon: TrendingUp, statement: "Reduced overall portfolio volatility when combined with stocks and bonds" },
  { icon: PieChart, statement: "Moved differently to stocks and property, providing genuine diversification" },
]

const containerVariants = {
  hidden: { opacity: 0 },
  visible: { opacity: 1, transition: { staggerChildren: 0.1, delayChildren: 0.2 } },
}

const itemVariants = {
  hidden: { opacity: 0, y: 30 },
  visible: { opacity: 1, y: 0, transition: { type: "spring", stiffness: 100, damping: 12 } },
}

export default function LandingPage() {
  const targetRef = useRef<HTMLDivElement>(null)
  const { scrollYProgress } = useScroll({ target: targetRef, offset: ["start start", "end start"] })
  const heroOpacity = useTransform(scrollYProgress, [0, 0.3], [1, 0])
  const heroScale = useTransform(scrollYProgress, [0, 0.3], [1, 0.95])
  const heroY = useTransform(scrollYProgress, [0, 0.3], [0, -50])

  const [price, setPrice] = useState<PricePoint[] | null>(null)
  const [livePrice, setLivePrice] = useState<number | null>(null)
  const [contactStatus, setContactStatus] = useState<"idle" | "sending" | "sent" | "error">("idle")
  const [navCondensed, setNavCondensed] = useState(false)
  const { publicKey, connected } = useWallet()
  const router = useRouter()

  useEffect(() => {
    const onScroll = () => setNavCondensed(window.scrollY > 80)
    onScroll()
    window.addEventListener("scroll", onScroll, { passive: true })
    return () => window.removeEventListener("scroll", onScroll)
  }, [])

  useEffect(() => {
    api.getPriceHistory(30).then(setPrice).catch(() => {})
    api.getLivePrice().then((r) => setLivePrice(r.price)).catch(() => {})
  }, [])

  // As soon as a wallet connects - whether the user just clicked through
  // the modal, or autoConnect silently restored a prior session - send
  // them straight into the app. No separate "Launch App" click needed;
  // connecting IS entering.
  useEffect(() => {
    if (connected) router.replace("/dashboard")
  }, [connected, router])

  // Live price feed gives the real current tick; history's last close is
  // the %-change reference point, not what's shown as "current."
  const latestPrice = livePrice ?? (price && price.length > 0 ? price[price.length - 1].close : null)
  const prevPrice = price && price.length > 0 ? price[price.length - 1].close : null
  const priceChangePct = latestPrice && prevPrice ? ((latestPrice - prevPrice) / prevPrice) * 100 : null

  return (
    <div ref={targetRef} className="relative min-h-screen overflow-x-hidden">
      <AnimatedBackground static />

      <motion.nav
        initial={{ y: -100, opacity: 0 }}
        animate={{ y: 0, opacity: 1 }}
        transition={{ type: "spring", stiffness: 100, damping: 20, delay: 0.3 }}
        className={cn(
          "fixed top-0 left-0 right-0 z-50 border-b transition-[background-color,border-color] duration-300",
          navCondensed ? "glass-heavy border-[rgba(255,255,255,0.1)]" : "glass-heavy border-[rgba(255,255,255,0.06)]"
        )}
      >
        <motion.div
          className="mx-auto max-w-7xl px-6"
          animate={{ paddingTop: navCondensed ? 10 : 16, paddingBottom: navCondensed ? 10 : 16 }}
          transition={{ duration: 0.3, ease: "easeOut" }}
        >
          <div className="flex items-center justify-between">
            <motion.div
              whileHover={{ scale: 1.02 }}
              whileTap={{ scale: 0.97 }}
              animate={{ scale: navCondensed ? 0.92 : 1 }}
              transition={{ duration: 0.3, ease: "easeOut" }}
              style={{ transformOrigin: "left center" }}
            >
              <BrandLockup />
            </motion.div>

            <div className="flex items-center gap-4">
              <Link href="/pricing" className="hidden sm:block text-sm font-medium text-[#94A3B8] hover:text-white transition-colors">
                Pricing
              </Link>
              <WalletMultiButton />
              <motion.div whileHover={{ scale: 1.05 }} whileTap={{ scale: 0.95 }}>
                <Button asChild className="bg-[#FF6B00] hover:bg-[#FF6B00]/80 glow-accent-sm">
                  <Link href="/dashboard">
                    Launch App
                    <ArrowRight className="ml-1 size-4" />
                  </Link>
                </Button>
              </motion.div>
            </div>
          </div>
        </motion.div>
      </motion.nav>

      {/* Hero */}
      <section className="relative min-h-screen flex items-center justify-center pt-20 pb-10 px-6 overflow-hidden">
        <OrbitScene />

        <motion.div style={{ opacity: heroOpacity, scale: heroScale, y: heroY }} className="relative z-10 mx-auto max-w-4xl text-center">
          <motion.div variants={containerVariants} initial="hidden" animate="visible" className="space-y-8">
            <motion.div variants={itemVariants}>
              <span className="inline-flex items-center gap-2 rounded-full border border-[rgba(255,255,255,0.1)] bg-[rgba(0,0,0,0.3)] px-4 py-1.5 text-sm">
                <span className="text-[#FF6B00] font-medium">Validated Signals</span>
                <span className="text-[rgba(255,255,255,0.2)]">|</span>
                <span className="text-[#94A3B8]">Across Every Session</span>
              </span>
            </motion.div>

            <motion.div variants={itemVariants}>
              <h1 className="text-6xl sm:text-7xl lg:text-8xl font-bold tracking-tight text-balance leading-[1.05]">
                <MaskRevealText as="span" className="text-[#94A3B8]" delay={0.1}>
                  Gold trading,
                </MaskRevealText>
                <br />
                <MaskRevealText as="span" className="text-foreground" delay={0.25}>
                  backed by signals
                </MaskRevealText>
              </h1>
            </motion.div>

            <motion.p variants={itemVariants} className="mx-auto max-w-xl text-lg sm:text-xl text-[#94A3B8] text-pretty leading-relaxed">
              <MaskRevealText as="span" delay={0.45}>
                Price direction, news sentiment, and a live track record - all in one place.
              </MaskRevealText>
            </motion.p>
          </motion.div>
        </motion.div>
      </section>

      {/* Why Invest in Gold */}
      <section id="why-gold" className="py-24 px-6">
        <motion.div
          initial={{ opacity: 0, y: 20 }}
          whileInView={{ opacity: 1, y: 0 }}
          viewport={{ once: true, margin: "-50px" }}
          transition={{ type: "spring", stiffness: 100, damping: 15 }}
          className="text-center mb-12"
        >
          <h2 className="text-4xl sm:text-5xl font-bold mb-5 tracking-tight">
            Why Invest in <span className="text-[#FF6B00]">Gold</span>?
          </h2>
          <p className="text-lg sm:text-xl text-[#94A3B8] max-w-2xl mx-auto mb-8 leading-relaxed">
            Gold plays a unique role in long-term investing. It does not move in lockstep with
            stocks, property, or bonds - that difference is exactly what makes it valuable.
          </p>
          <p className="text-sm font-semibold text-[#FF6B00] uppercase tracking-widest">Historically, gold has:</p>
        </motion.div>
        <div className="mx-auto max-w-5xl grid gap-6 md:grid-cols-3" style={{ perspective: 1200 }}>
          {goldReasons.map((reason, i) => (
            <motion.div
              key={reason.statement}
              initial={{ opacity: 0, y: 40, rotateX: -35, transformPerspective: 1200 }}
              whileInView={{ opacity: 1, y: 0, rotateX: 0 }}
              viewport={{ once: true, margin: "-80px" }}
              transition={{ type: "spring", stiffness: 90, damping: 14, delay: i * 0.12 }}
              style={{ transformOrigin: "bottom center" }}
            >
              <GlassCard className="h-full text-center py-10 flex flex-col justify-between" glowOnHover glowColor="purple" noAnimation>
                <p className="text-lg font-semibold text-white leading-snug">{reason.statement}</p>
                <motion.div
                  className="flex justify-center mt-8"
                  initial={{ scale: 0, rotate: -15 }}
                  whileInView={{ scale: 1, rotate: 0 }}
                  viewport={{ once: true, margin: "-80px" }}
                  transition={{ type: "spring", stiffness: 260, damping: 16, delay: i * 0.12 + 0.3 }}
                >
                  <IconBadge icon={reason.icon} size="xl" />
                </motion.div>
              </GlassCard>
            </motion.div>
          ))}
        </div>
      </section>

      {/* How AlphaTrade Helps */}
      <section
        id="how-it-helps"
        className="relative py-24 px-6 border-y border-[rgba(255,107,0,0.08)]"
        style={{ background: "linear-gradient(180deg, rgba(255,107,0,0.05) 0%, rgba(13,13,13,0.9) 12%, rgba(13,13,13,0.9) 88%, rgba(255,107,0,0.05) 100%)" }}
      >
        <motion.div
          initial={{ opacity: 0, y: 20 }}
          whileInView={{ opacity: 1, y: 0 }}
          viewport={{ once: true, margin: "-50px" }}
          transition={{ type: "spring", stiffness: 100, damping: 15 }}
          className="text-center mb-16"
        >
          <h2 className="text-4xl sm:text-5xl font-bold mb-5 tracking-tight">
            How <span className="text-[#FF6B00]">AlphaTrade</span> Helps
          </h2>
          <p className="text-lg sm:text-xl text-[#94A3B8] max-w-2xl mx-auto leading-relaxed">
            Validated models, honest reporting, and real decentralized identity - working together.
          </p>
        </motion.div>

        <div className="mx-auto max-w-6xl grid grid-cols-4 gap-x-4 sm:gap-x-8">
          {features.map((feature, i) => (
            <motion.div
              key={feature.title}
              initial={{ opacity: 0, y: 24 }}
              whileInView={{ opacity: 1, y: 0 }}
              viewport={{ once: true, margin: "-50px" }}
              transition={{ duration: 0.5, ease: [0.16, 1, 0.3, 1], delay: i * 0.08 }}
              className="text-center px-1 sm:px-2"
            >
              <motion.div
                className="flex justify-center mb-3 sm:mb-5"
                initial={{ opacity: 0, scale: 0.4 }}
                whileInView={{ opacity: 1, scale: 1 }}
                viewport={{ once: true, margin: "-50px" }}
                transition={{ type: "spring", stiffness: 300, damping: 18, delay: i * 0.08 + 0.1 }}
              >
                <div className="flex size-12 sm:size-16 md:size-20 items-center justify-center rounded-xl border border-[rgba(255,107,0,0.25)] bg-[rgba(255,107,0,0.06)]">
                  <feature.icon className="size-5 sm:size-7 md:size-9 text-[#FF6B00]" strokeWidth={1.75} />
                </div>
              </motion.div>
              <h3 className="text-xs sm:text-sm md:text-lg font-bold text-white mb-1 sm:mb-2 leading-tight">{feature.title}</h3>
              <motion.div
                className="hidden md:block h-px bg-[rgba(255,107,0,0.3)] mb-3 mx-auto"
                style={{ transformOrigin: "left" }}
                initial={{ scaleX: 0 }}
                whileInView={{ scaleX: 1 }}
                viewport={{ once: true, margin: "-50px" }}
                transition={{ duration: 0.5, ease: [0.16, 1, 0.3, 1], delay: i * 0.08 + 0.35 }}
              />
              <p className="hidden md:block text-sm text-[#94A3B8] leading-relaxed">{feature.description}</p>
            </motion.div>
          ))}
        </div>

        <motion.div
          initial={{ opacity: 0, y: 10 }}
          whileInView={{ opacity: 1, y: 0 }}
          viewport={{ once: true }}
          transition={{ delay: 0.3, duration: 0.5 }}
          className="flex justify-center mt-16"
        >
          <Button asChild size="lg" className="bg-[#FF6B00] hover:bg-[#FF6B00]/80 glow-accent-sm px-8 py-6 text-base">
            <Link href="/dashboard">
              Launch App
              <ArrowRight className="ml-2 size-5" />
            </Link>
          </Button>
        </motion.div>
      </section>

      {/* Contact */}
      <section className="py-24 px-6">
        <motion.div
          initial={{ opacity: 0, y: 30, scale: 0.96 }}
          whileInView={{ opacity: 1, y: 0, scale: 1 }}
          viewport={{ once: true, margin: "-50px" }}
          transition={{ type: "spring", stiffness: 110, damping: 16 }}
          className="mx-auto max-w-xl"
        >
          <GlassCard className="text-center py-12 px-8 sm:px-12" noAnimation>
            <div className="flex justify-center mb-5">
              <div className="flex size-14 items-center justify-center rounded-full border-2 border-[#FF6B00]">
                <Mail className="size-6 text-[#FF6B00]" strokeWidth={1.5} />
              </div>
            </div>
            <h2 className="text-3xl sm:text-4xl font-bold mb-3 tracking-tight">
              Have a <span className="text-[#FF6B00]">question</span>?
            </h2>
            <p className="text-[#94A3B8] mb-8 leading-relaxed">
              Reach out directly and we'll get back to you.
            </p>
            <form
              onSubmit={async (e) => {
                e.preventDefault()
                setContactStatus("sending")
                const form = e.currentTarget
                const email = (form.elements.namedItem("email") as HTMLInputElement).value
                const question = (form.elements.namedItem("question") as HTMLInputElement).value
                try {
                  const res = await fetch("https://formspree.io/f/mjyyblye", {
                    method: "POST",
                    headers: { Accept: "application/json", "Content-Type": "application/json" },
                    body: JSON.stringify({
                      email,
                      message: question,
                      wallet: publicKey ? publicKey.toBase58() : "Not connected",
                    }),
                  })
                  if (!res.ok) throw new Error("Request failed")
                  setContactStatus("sent")
                  form.reset()
                } catch {
                  setContactStatus("error")
                }
              }}
              className="flex flex-col gap-3 text-left"
            >
              <input
                name="email"
                type="email"
                required
                placeholder="Your email"
                className="rounded-lg border border-[#2A2A2A] bg-[rgba(0,0,0,0.3)] px-4 py-3 text-sm text-white placeholder:text-[#94A3B8] outline-none focus:border-[#FF6B00] focus:shadow-[0_0_0_3px_rgba(255,107,0,0.15)] transition-all duration-200"
              />
              <textarea
                name="question"
                required
                rows={3}
                placeholder="Ask us anything..."
                className="resize-none rounded-lg border border-[#2A2A2A] bg-[rgba(0,0,0,0.3)] px-4 py-3 text-sm text-white placeholder:text-[#94A3B8] outline-none focus:border-[#FF6B00] focus:shadow-[0_0_0_3px_rgba(255,107,0,0.15)] transition-all duration-200"
              />
              <Button
                type="submit"
                disabled={contactStatus === "sending"}
                className="w-full bg-[#FF6B00] hover:bg-[#FF6B00]/80 glow-accent-sm px-6 py-5 h-auto disabled:opacity-60"
              >
                {contactStatus === "sending" ? "Sending..." : contactStatus === "sent" ? "Sent" : "Send message"}
                <ArrowRight className="ml-1 size-4" />
              </Button>
            </form>
            <AnimatePresence mode="wait">
              {contactStatus === "sent" && (
                <motion.p
                  key="sent"
                  initial={{ opacity: 0, y: -8 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -8 }}
                  transition={{ duration: 0.3 }}
                  className="mt-4 text-sm text-[#10B981]"
                >
                  Thanks - your message is on its way.
                </motion.p>
              )}
              {contactStatus === "error" && (
                <motion.p
                  key="error"
                  initial={{ opacity: 0, y: -8 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -8 }}
                  transition={{ duration: 0.3 }}
                  className="mt-4 text-sm text-[#F43F5E]"
                >
                  Something went wrong. Please try again.
                </motion.p>
              )}
            </AnimatePresence>
          </GlassCard>
        </motion.div>
      </section>

      <motion.div
        initial={{ opacity: 0 }}
        whileInView={{ opacity: 1 }}
        viewport={{ once: true, margin: "-20px" }}
        transition={{ duration: 0.6 }}
        className="px-6 pb-8"
      >
        <div className="mx-auto max-w-7xl pt-6 border-t border-[rgba(148,163,184,0.1)] flex flex-col sm:flex-row items-center justify-between gap-3 text-xs text-[#94A3B8]">
          <motion.div
            className="flex items-center gap-2"
            initial={{ opacity: 0, x: -10 }}
            whileInView={{ opacity: 1, x: 0 }}
            viewport={{ once: true, margin: "-20px" }}
            transition={{ duration: 0.4, delay: 0.1 }}
          >
            <Logo size={20} />
            <span>AlphaTrade © {new Date().getFullYear()}</span>
          </motion.div>
          <motion.span
            initial={{ opacity: 0, x: 10 }}
            whileInView={{ opacity: 1, x: 0 }}
            viewport={{ once: true, margin: "-20px" }}
            transition={{ duration: 0.4, delay: 0.2 }}
          >
            Built on Solana
          </motion.span>
        </div>
      </motion.div>
    </div>
  )
}
