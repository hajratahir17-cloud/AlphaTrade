"use client"

import { MarketTickers } from "@/components/dashboard/market-tickers"
import { MultiExchangeChart } from "@/components/dashboard/multi-exchange-chart"
import { NewsFeed } from "@/components/dashboard/news-feed"
import { motion } from "framer-motion"
import { TrendingUp } from "lucide-react"

const containerVariants = {
  hidden: { opacity: 0 },
  visible: { opacity: 1, transition: { staggerChildren: 0.1, delayChildren: 0.2 } },
}
const itemVariants = {
  hidden: { opacity: 0, y: 20 },
  visible: { opacity: 1, y: 0, transition: { type: "spring" as const, stiffness: 100, damping: 12 } },
}

export default function MarketPage() {
  return (
    <motion.div variants={containerVariants} initial="hidden" animate="visible" className="space-y-6">
      <motion.div variants={itemVariants} className="flex items-center gap-4">
        <div className="flex size-12 items-center justify-center rounded-2xl bg-[rgba(255,107,0,0.2)] border border-[rgba(255,107,0,0.3)]">
          <TrendingUp className="size-6 text-[#FF6B00]" />
        </div>
        <div>
          <h1 className="text-2xl font-bold">Market</h1>
          <p className="text-[#94A3B8]">Gold across real markets - live spot, COMEX futures, and daily reference prices</p>
        </div>
      </motion.div>

      <motion.div variants={itemVariants}>
        <MarketTickers />
      </motion.div>

      <motion.div variants={itemVariants} className="grid gap-6 lg:grid-cols-3">
        <div className="lg:col-span-2">
          <MultiExchangeChart />
        </div>
        <div className="lg:col-span-1">
          <NewsFeed />
        </div>
      </motion.div>
    </motion.div>
  )
}
