"use client"

import { cn } from "@/lib/utils"
import { motion, useReducedMotion, type HTMLMotionProps, type Variants } from "framer-motion"

interface GlassCardProps extends Omit<HTMLMotionProps<"div">, "children"> {
  children: React.ReactNode
  className?: string
  glowOnHover?: boolean
  glowColor?: "purple" | "sky" | "success" | "danger" | "mint" | "lavender"
  noPadding?: boolean
  noAnimation?: boolean
  variant?: "default" | "heavy" | "subtle"
  delay?: number
}

const cardVariants: Variants = {
  hidden: { 
    opacity: 0, 
    y: 30,
    scale: 0.95
  },
  visible: (delay: number) => ({
    opacity: 1, 
    y: 0,
    scale: 1,
    transition: {
      type: "spring",
      stiffness: 100,
      damping: 15,
      delay: delay * 0.1
    }
  })
}

// Layered with the base .glass shadow (not replacing it) so hover adds
// a glow on top of the existing depth instead of flattening it.
const glowColors = {
  purple: "hover:shadow-[0_1px_2px_rgba(0,0,0,0.3),0_8px_24px_rgba(0,0,0,0.35),0_16px_48px_rgba(0,0,0,0.25),0_0_30px_rgba(255,107,0,0.35),inset_0_1px_0_rgba(255,255,255,0.05)]",
  sky: "hover:shadow-[0_1px_2px_rgba(0,0,0,0.3),0_8px_24px_rgba(0,0,0,0.35),0_16px_48px_rgba(0,0,0,0.25),0_0_30px_rgba(255,107,0,0.35),inset_0_1px_0_rgba(255,255,255,0.05)]",
  success: "hover:shadow-[0_1px_2px_rgba(0,0,0,0.3),0_8px_24px_rgba(0,0,0,0.35),0_16px_48px_rgba(0,0,0,0.25),0_0_30px_rgba(34,197,94,0.35),inset_0_1px_0_rgba(255,255,255,0.05)]",
  danger: "hover:shadow-[0_1px_2px_rgba(0,0,0,0.3),0_8px_24px_rgba(0,0,0,0.35),0_16px_48px_rgba(0,0,0,0.25),0_0_30px_rgba(239,68,68,0.35),inset_0_1px_0_rgba(255,255,255,0.05)]",
  mint: "hover:shadow-[0_1px_2px_rgba(0,0,0,0.3),0_8px_24px_rgba(0,0,0,0.35),0_16px_48px_rgba(0,0,0,0.25),0_0_30px_rgba(255,107,0,0.35),inset_0_1px_0_rgba(255,255,255,0.05)]",
  lavender: "hover:shadow-[0_1px_2px_rgba(0,0,0,0.3),0_8px_24px_rgba(0,0,0,0.35),0_16px_48px_rgba(0,0,0,0.25),0_0_30px_rgba(255,107,0,0.35),inset_0_1px_0_rgba(255,255,255,0.05)]"
}

const glassVariants = {
  default: "glass",
  heavy: "glass-heavy",
  subtle: "glass-subtle"
}

export function GlassCard({ 
  children, 
  className, 
  glowOnHover = false,
  glowColor = "purple",
  noPadding = false,
  noAnimation = false,
  variant = "default",
  delay = 0,
  ...props
}: GlassCardProps) {
  const prefersReducedMotion = useReducedMotion()
  const sharedClassName = cn(
    glassVariants[variant],
    "rounded-xl transition-all duration-300",
    !noPadding && "p-6",
    glowOnHover && glowColors[glowColor],
    className
  )

  if (noAnimation || prefersReducedMotion) {
    return (
      <div className={sharedClassName} {...(props as React.HTMLAttributes<HTMLDivElement>)}>
        {children}
      </div>
    )
  }

  return (
    <motion.div
      variants={cardVariants}
      initial="hidden"
      animate="visible"
      custom={delay}
      whileHover={{
        scale: 1.01,
        transition: { type: "spring", stiffness: 400, damping: 25 }
      }}
      whileTap={{
        scale: 0.99,
        transition: { type: "spring", stiffness: 500, damping: 30 }
      }}
      className={sharedClassName}
      {...(props as HTMLMotionProps<"div">)}
    >
      {children}
    </motion.div>
  )
}

export function GlassCardHeader({ 
  children, 
  className 
}: { 
  children: React.ReactNode
  className?: string 
}) {
  return (
    <div className={cn("flex items-center justify-between mb-4", className)}>
      {children}
    </div>
  )
}

export function GlassCardTitle({ 
  children, 
  className 
}: { 
  children: React.ReactNode
  className?: string 
}) {
  return (
    <h3 className={cn("text-lg font-semibold text-foreground", className)}>
      {children}
    </h3>
  )
}

// Animated mesh gradient background - pure black with subtle orange hints.
// `static` forces the lightweight no-animation branch (same markup
// prefersReducedMotion already used) - four large continuously-animating
// blurred orbs are one of the most GPU-expensive effects a browser can
// run, and this component sits behind EVERY dashboard page, competing
// with scrolling/trading interactions for compositor time the whole
// time a user is on the app. Marketing pages (landing, pricing) keep the
// full animated version since it's purely decorative there and users
// aren't actively scrolling/trading; dashboard/layout.tsx now passes
// `static` since that's the actual working surface where performance
// matters most.
export function AnimatedBackground({ static: isStatic = false }: { static?: boolean } = {}) {
  const prefersReducedMotion = useReducedMotion()

  if (prefersReducedMotion || isStatic) {
    return (
      <div className="fixed inset-0 -z-10 overflow-hidden pointer-events-none">
        <div className="absolute inset-0 bg-[#0A0A0A]" />
        <div
          className="absolute inset-0"
          style={{
            background:
              "radial-gradient(circle at 15% 15%, rgba(255,107,0,0.06) 0%, transparent 45%), " +
              "radial-gradient(circle at 80% 70%, rgba(255,107,0,0.04) 0%, transparent 50%)",
          }}
        />
      </div>
    )
  }

  return (
    <div className="fixed inset-0 -z-10 overflow-hidden pointer-events-none">
      {/* Base pure black */}
      <div className="absolute inset-0 bg-[#0A0A0A]" />
      
      {/* Animated mesh gradient layer - very subtle */}
      <div className="absolute inset-0">
        {/* Subtle orange glow orb */}
        <motion.div
          animate={{ 
            x: [0, 150, 80, -50, 0],
            y: [0, -80, 100, 50, 0],
            scale: [1, 1.3, 0.9, 1.1, 1],
          }}
          transition={{ 
            duration: 15,
            repeat: Infinity,
            ease: "easeInOut",
          }}
          className="absolute top-[5%] left-[10%] w-[800px] h-[800px] rounded-full"
          style={{
            background: 'radial-gradient(circle, rgba(255,107,0,0.08) 0%, rgba(255,107,0,0.02) 40%, transparent 70%)',
            filter: 'blur(80px)',
          }}
        />
        
        {/* Secondary dark orb */}
        <motion.div
          animate={{ 
            x: [0, -100, -150, -50, 0],
            y: [0, 120, 60, -40, 0],
            scale: [1, 0.8, 1.2, 0.9, 1],
          }}
          transition={{ 
            duration: 18,
            repeat: Infinity,
            ease: "easeInOut",
            delay: 2,
          }}
          className="absolute top-[30%] right-[5%] w-[700px] h-[700px] rounded-full"
          style={{
            background: 'radial-gradient(circle, rgba(30,30,30,0.5) 0%, rgba(20,20,20,0.2) 45%, transparent 70%)',
            filter: 'blur(90px)',
          }}
        />
        
        {/* Subtle white highlight */}
        <motion.div
          animate={{ 
            x: [0, 120, -80, 60, 0],
            y: [0, -60, -120, 40, 0],
            scale: [1, 1.15, 0.85, 1.1, 1],
          }}
          transition={{ 
            duration: 20,
            repeat: Infinity,
            ease: "easeInOut",
            delay: 1,
          }}
          className="absolute bottom-[10%] left-[20%] w-[600px] h-[600px] rounded-full"
          style={{
            background: 'radial-gradient(circle, rgba(255,255,255,0.03) 0%, rgba(255,255,255,0.01) 45%, transparent 70%)',
            filter: 'blur(70px)',
          }}
        />
        
        {/* Additional orange hint */}
        <motion.div
          animate={{ 
            x: [0, 200, 100, -100, 0],
            y: [0, 50, 150, 80, 0],
            scale: [0.8, 1.1, 0.9, 1.2, 0.8],
          }}
          transition={{ 
            duration: 25,
            repeat: Infinity,
            ease: "easeInOut",
            delay: 4,
          }}
          className="absolute bottom-[30%] right-[15%] w-[550px] h-[550px] rounded-full"
          style={{
            background: 'radial-gradient(circle, rgba(255,107,0,0.05) 0%, rgba(255,107,0,0.01) 40%, transparent 65%)',
            filter: 'blur(75px)',
          }}
        />
      </div>
      
      {/* Subtle noise overlay for texture */}
      <div 
        className="absolute inset-0 opacity-[0.02]"
        style={{
          backgroundImage: `url("data:image/svg+xml,%3Csvg viewBox='0 0 256 256' xmlns='http://www.w3.org/2000/svg'%3E%3Cfilter id='noise'%3E%3CfeTurbulence type='fractalNoise' baseFrequency='0.9' numOctaves='4' stitchTiles='stitch'/%3E%3C/filter%3E%3Crect width='100%25' height='100%25' filter='url(%23noise)'/%3E%3C/svg%3E")`,
        }}
      />
    </div>
  )
}
