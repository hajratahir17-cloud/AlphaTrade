import { cn } from "@/lib/utils"
import type { LucideIcon } from "lucide-react"

const SIZES = {
  sm: { box: "size-8", icon: "size-4" },
  md: { box: "size-10", icon: "size-5" },
  lg: { box: "size-14", icon: "size-6" },
  xl: { box: "size-20", icon: "size-8" },
}

interface IconBadgeProps {
  icon: LucideIcon
  size?: keyof typeof SIZES
  className?: string
}

/**
 * The one icon treatment used everywhere - flat, restrained, consistent
 * sizing and a thin single-tone border, instead of the mismatched mix of
 * oversized glowing circles and generic icons this had before. Real
 * fintech apps (Mercury, Stripe dashboards) use small, mostly-monochrome
 * icon badges, not a different glow/size/shape per section.
 */
export function IconBadge({ icon: Icon, size = "md", className }: IconBadgeProps) {
  const s = SIZES[size]
  return (
    <div
      className={cn(
        "flex items-center justify-center rounded-lg border border-[rgba(255,107,0,0.25)] bg-[rgba(255,107,0,0.06)]",
        s.box,
        className
      )}
    >
      <Icon className={cn(s.icon, "text-[#FF6B00]")} strokeWidth={1.75} />
    </div>
  )
}
