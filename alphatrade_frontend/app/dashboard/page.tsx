"use client"

import { CandlestickChart } from "@/components/dashboard/candlestick-chart"
import { SentimentCard } from "@/components/dashboard/sentiment-card"
import { LivePriceCard } from "@/components/dashboard/live-price-card"
import { Button } from "@/components/ui/button"
import { motion, useReducedMotion } from "framer-motion"
import { Plus, RefreshCw, Sparkles, Activity } from "lucide-react"
import { useState } from "react"
import { TradeModal } from "@/components/trading/trade-modal"

const containerVariants = {
  hidden: { opacity: 0 },
  visible: {
    opacity: 1,
    transition: {
      staggerChildren: 0.1,
      delayChildren: 0.2
    }
  }
}

const itemVariants = {
  hidden: { opacity: 0, y: 20 },
  visible: {
    opacity: 1,
    y: 0,
    transition: {
      type: "spring",
      stiffness: 100,
      damping: 12
    }
  }
}

export default function DashboardPage() {
  const [tradeModalOpen, setTradeModalOpen] = useState(false)
  const [isRefreshing, setIsRefreshing] = useState(false)
  const prefersReducedMotion = useReducedMotion()
  
  const handleRefresh = () => {
    setIsRefreshing(true)
    setTimeout(() => setIsRefreshing(false), 1500)
  }
  
  return (
    <motion.div 
      variants={containerVariants}
      initial="hidden"
      animate="visible"
      className="space-y-6"
    >
      {/* Header */}
      <motion.div
        variants={itemVariants}
        className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4"
      >
        <div className="flex items-center gap-4">
          <motion.div
            animate={
              prefersReducedMotion
                ? {}
                : { scale: [1, 1.05, 1], rotate: [0, 2, -2, 0] }
            }
            transition={{ duration: 3, repeat: Infinity, ease: "easeInOut" }}
            className="flex size-12 items-center justify-center rounded-2xl bg-[rgba(255,107,0,0.2)] border border-[rgba(255,107,0,0.3)] glow-accent-sm"
          >
            <Activity className="size-6 text-[#FF6B00]" />
          </motion.div>
          <div>
            <h1 className="text-2xl font-bold">Dashboard</h1>
            <p className="text-[#94A3B8]">
              Real-time market analysis and portfolio management
            </p>
          </div>
        </div>
        <div className="flex items-center gap-3">
          <motion.div whileHover={{ scale: 1.05 }} whileTap={{ scale: 0.95 }}>
            <Button 
              variant="outline" 
              size="sm"
              onClick={handleRefresh}
              disabled={isRefreshing}
              className="glass border-[rgba(255,255,255,0.1)]"
            >
              <motion.div
                animate={isRefreshing ? { rotate: 360 } : {}}
                transition={{ duration: 1, repeat: isRefreshing ? Infinity : 0, ease: "linear" }}
              >
                <RefreshCw className="size-4" />
              </motion.div>
              <span className="ml-2">Refresh</span>
            </Button>
          </motion.div>
          <motion.div whileHover={{ scale: 1.05 }} whileTap={{ scale: 0.95 }}>
            <Button 
              size="sm"
              onClick={() => setTradeModalOpen(true)}
              className="bg-[#FF6B00] hover:bg-[#FF6B00]/80 glow-accent-sm"
            >
              <Sparkles className="size-4" />
              <span className="ml-2">New Trade</span>
            </Button>
          </motion.div>
        </div>
      </motion.div>
      
      {/* Main Grid - chart and market intelligence only. News moved to
          the Market page; Risk (crisis mode/volatility/signal health)
          moved to its own Risk page; Portfolio/Trade history moved to
          their own pages - this page is pure market read/signal now. */}
      <motion.div variants={itemVariants} className="grid gap-6 lg:grid-cols-3">
        <CandlestickChart />
        <div className="col-span-full lg:col-span-1 space-y-6">
          <LivePriceCard />
          <SentimentCard />
        </div>
      </motion.div>
      
      {/* Trade Modal */}
      <TradeModal 
        open={tradeModalOpen} 
        onOpenChange={setTradeModalOpen}
      />
    </motion.div>
  )
}
