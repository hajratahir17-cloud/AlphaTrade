"use client"

import { motion, useReducedMotion, type Variants } from "framer-motion"
import { cn } from "@/lib/utils"
import { Fragment } from "react"

interface MaskRevealTextProps {
  children: string
  className?: string
  /** Index among sibling MaskRevealText blocks on the same screen, for a cascading start delay. */
  delay?: number
  as?: "h1" | "h2" | "h3" | "p" | "span"
}

const wordVariants: Variants = {
  hidden: { y: "100%" },
  visible: {
    y: "0%",
    transition: { duration: 0.75, ease: [0.16, 1, 0.3, 1] },
  },
}

/**
 * Word-by-word masked reveal: each word sits in an overflow-hidden clip,
 * sliding up from below it on scroll-into-view - the "editorial headline"
 * reveal, done in framer-motion rather than GSAP SplitText so it shares
 * the app's existing animation stack instead of adding a second one.
 */
export function MaskRevealText({ children, className, delay = 0, as = "span" }: MaskRevealTextProps) {
  const prefersReducedMotion = useReducedMotion()
  const words = children.split(" ")
  const Tag = as

  if (prefersReducedMotion) {
    return <Tag className={className}>{children}</Tag>
  }

  return (
    <Tag className={className}>
      {words.map((word, i) => (
        <Fragment key={i}>
          <span className="inline-block overflow-hidden align-top pb-[0.08em] -mb-[0.08em]">
            <motion.span
              className="inline-block"
              variants={wordVariants}
              initial="hidden"
              whileInView="visible"
              viewport={{ once: true, margin: "-10%" }}
              transition={{ delay: delay + i * 0.04 }}
            >
              {word}
            </motion.span>
          </span>
          {i < words.length - 1 && " "}
        </Fragment>
      ))}
    </Tag>
  )
}
