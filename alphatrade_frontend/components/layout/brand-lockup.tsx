import Link from "next/link"
import { Logo } from "@/components/layout/logo"

/**
 * The one logo+wordmark combination used everywhere (nav, footer) - same
 * icon, same two-line text treatment, same subtitle. Previously the
 * landing/pricing pages used a single-line plain-orange "AlphaTrade" while
 * the dashboard used this stacked, letter-spaced version with a ticker
 * subtitle - two different brand marks for the same app.
 */
export function BrandLockup({ href = "/", showSubtitle = true }: { href?: string; showSubtitle?: boolean }) {
  return (
    <Link href={href} className="flex items-center gap-3 group">
      <Logo />
      <div className="flex flex-col leading-none">
        <span className="text-[15px] font-bold tracking-widest text-white uppercase">
          Alpha<span className="text-[#FF6B00]">Trade</span>
        </span>
        {showSubtitle && (
          <span className="text-[9px] tracking-[0.25em] text-muted-foreground uppercase">XAU · USD · AI</span>
        )}
      </div>
    </Link>
  )
}
