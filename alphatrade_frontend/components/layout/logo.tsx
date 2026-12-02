export function Logo({ size = 36 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 36 36" fill="none" xmlns="http://www.w3.org/2000/svg">
      {/* Outer hexagon frame */}
      <path d="M18 2L32 10V26L18 34L4 26V10L18 2Z" fill="#0A0A0A" stroke="#FF6B00" strokeWidth="1.5" />
      {/* Inner alpha/chart shape */}
      <polyline
        points="9,24 13,18 17,22 21,12 27,20"
        fill="none"
        stroke="#FF6B00"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      {/* Dot at peak */}
      <circle cx="21" cy="12" r="2" fill="#FF6B00" />
    </svg>
  )
}
