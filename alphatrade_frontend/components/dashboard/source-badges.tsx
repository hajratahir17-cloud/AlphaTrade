// Real logos for each data source, provided by the user and placed in
// public/logos/ - used for source identification on the Market page's
// ticker cards.
import Image from "next/image"

export function BinanceBadge({ className = "size-5" }: { className?: string }) {
  return (
    <Image
      src="/logos/binance.png"
      alt="Binance"
      width={36}
      height={36}
      className={className}
      style={{ objectFit: "cover" }}
    />
  )
}

export function YahooBadge({ className = "size-5" }: { className?: string }) {
  return (
    <Image
      src="/logos/yahoo.png"
      alt="Yahoo Finance"
      width={36}
      height={36}
      className={className}
      style={{ objectFit: "cover" }}
    />
  )
}

export function TwelveDataBadge({ className = "size-5" }: { className?: string }) {
  return (
    <Image
      src="/logos/twelvedata.png"
      alt="Twelve Data"
      width={36}
      height={36}
      className={className}
      style={{ objectFit: "cover" }}
    />
  )
}
