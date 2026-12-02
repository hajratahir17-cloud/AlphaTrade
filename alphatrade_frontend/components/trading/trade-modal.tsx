"use client"

import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { ManualTradePanel } from "@/components/trading/manual-trade-panel"
import { motion, useReducedMotion } from "framer-motion"
import { Sparkles } from "lucide-react"

interface TradeModalProps {
  open: boolean
  onOpenChange: (open: boolean) => void
}

export function TradeModal({ open, onOpenChange }: TradeModalProps) {
  const prefersReducedMotion = useReducedMotion()

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="glass-heavy sm:max-w-lg border-[rgba(255,255,255,0.1)]">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-3">
            <motion.div
              initial={{ scale: 0.6, rotate: -10, opacity: 0 }}
              animate={
                prefersReducedMotion
                  ? { scale: 1, rotate: 0, opacity: 1 }
                  : { scale: [0.6, 1.15, 1], rotate: [-10, 5, 0], opacity: 1 }
              }
              transition={{ duration: 0.5, ease: "easeOut" }}
              className="flex size-10 items-center justify-center rounded-xl bg-[rgba(255,107,0,0.2)] border border-[rgba(255,107,0,0.3)] glow-accent-sm"
            >
              <Sparkles className="size-5 text-[#FF6B00]" />
            </motion.div>
            <div>
              <span className="text-lg">New Trade</span>
              <p className="text-sm text-[#94A3B8] font-normal mt-0.5">
                Trade gold yourself, using the live model signal as a reference
              </p>
            </div>
          </DialogTitle>
        </DialogHeader>

        <ManualTradePanel />
      </DialogContent>
    </Dialog>
  )
}
