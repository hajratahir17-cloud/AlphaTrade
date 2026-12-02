"use client"

import { cn } from "@/lib/utils"
import { motion } from "framer-motion"
import { TrendingUp, TrendingDown, Minus } from "lucide-react"

type SignalType = "BUY" | "SELL" | "HOLD"

interface SignalBadgeProps {
  signal: SignalType
  size?: "sm" | "md" | "lg"
  showIcon?: boolean
  animated?: boolean
  className?: string
}

const signalConfig = {
  BUY: {
    icon: TrendingUp,
    bgClass: "bg-[rgba(16,185,129,0.2)]",
    textClass: "text-[#10B981]",
    borderClass: "border-[rgba(16,185,129,0.4)]",
    glowClass: "shadow-[0_0_20px_rgba(16,185,129,0.35)]"
  },
  SELL: {
    icon: TrendingDown,
    bgClass: "bg-[rgba(244,63,94,0.2)]",
    textClass: "text-[#F43F5E]",
    borderClass: "border-[rgba(244,63,94,0.4)]",
    glowClass: "shadow-[0_0_20px_rgba(244,63,94,0.35)]"
  },
  HOLD: {
    icon: Minus,
    bgClass: "bg-[rgba(234,179,8,0.2)]",
    textClass: "text-[#EAB308]",
    borderClass: "border-[rgba(234,179,8,0.4)]",
    glowClass: "shadow-[0_0_20px_rgba(234,179,8,0.35)]"
  }
}

const sizeConfig = {
  sm: "px-2.5 py-1 text-xs gap-1.5",
  md: "px-3.5 py-1.5 text-sm gap-2",
  lg: "px-5 py-2.5 text-base gap-2.5"
}

const iconSizeConfig = {
  sm: "size-3.5",
  md: "size-4",
  lg: "size-5"
}

export function SignalBadge({ 
  signal, 
  size = "md", 
  showIcon = true,
  animated = true,
  className 
}: SignalBadgeProps) {
  const config = signalConfig[signal]
  const Icon = config.icon
  
  return (
    <motion.div
      initial={animated ? { scale: 0.8, opacity: 0 } : false}
      animate={animated ? { scale: 1, opacity: 1 } : false}
      whileHover={{ scale: 1.05 }}
      whileTap={{ scale: 0.95 }}
      transition={{ type: "spring", stiffness: 400, damping: 25 }}
      className={cn(
        "inline-flex items-center justify-center rounded-full font-bold border",
        config.bgClass,
        config.textClass,
        config.borderClass,
        config.glowClass,
        sizeConfig[size],
        className
      )}
    >
      {showIcon && (
        <motion.div
          animate={animated ? { 
            y: signal === "BUY" ? [0, -2, 0] : signal === "SELL" ? [0, 2, 0] : [0, 0, 0]
          } : {}}
          transition={{ duration: 1.5, repeat: Infinity, ease: "easeInOut" }}
        >
          <Icon className={iconSizeConfig[size]} />
        </motion.div>
      )}
      {signal}
    </motion.div>
  )
}
