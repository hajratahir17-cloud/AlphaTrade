"use client"

// Simple SVG speedometer-style gauge (no chart library dependency) -
// matches the "risk meter" pattern seen on real trading/fintech risk
// pages (Binance risk level, CNN Fear & Greed Index, etc): a colored
// arc split into danger zones, a needle pointing at the current value,
// and the number read out in the center instead of a text paragraph.

interface Zone {
  to: number
  color: string
}

interface SemicircleGaugeProps {
  value: number
  min: number
  max: number
  zones: Zone[] // ascending "to" bounds in raw value units, covering min..max
  markerValue?: number
  markerLabel?: string
  valueLabel: string
  statusLabel: string
  statusColor: string
}

const toRad = (deg: number) => (deg * Math.PI) / 180

function polar(cx: number, cy: number, r: number, angleDeg: number) {
  const rad = toRad(angleDeg)
  return { x: cx + r * Math.cos(rad), y: cy - r * Math.sin(rad) }
}

// 180deg = left end (min), 0deg = right end (max) - sweeps clockwise
// through the top as value increases, like a real speedometer.
function valueToAngle(value: number, min: number, max: number) {
  const frac = Math.min(1, Math.max(0, (value - min) / (max - min)))
  return 180 - frac * 180
}

function arcPath(cx: number, cy: number, r: number, startDeg: number, endDeg: number) {
  const start = polar(cx, cy, r, startDeg)
  const end = polar(cx, cy, r, endDeg)
  const largeArc = Math.abs(startDeg - endDeg) > 180 ? 1 : 0
  return `M ${start.x} ${start.y} A ${r} ${r} 0 ${largeArc} 1 ${end.x} ${end.y}`
}

export function SemicircleGauge({
  value, min, max, zones, markerValue, markerLabel, valueLabel, statusLabel, statusColor,
}: SemicircleGaugeProps) {
  const cx = 100
  const cy = 95
  const r = 80
  const strokeWidth = 16

  let prevBound = min
  const segments = zones.map((z) => {
    const seg = { from: prevBound, to: z.to, color: z.color }
    prevBound = z.to
    return seg
  })

  const needleAngle = valueToAngle(value, min, max)
  const needleTip = polar(cx, cy, r - strokeWidth / 2 - 8, needleAngle)

  const markerAngle = markerValue !== undefined ? valueToAngle(markerValue, min, max) : null
  const markerOuter = markerAngle !== null ? polar(cx, cy, r + strokeWidth / 2 + 3, markerAngle) : null
  const markerInner = markerAngle !== null ? polar(cx, cy, r - strokeWidth / 2 - 3, markerAngle) : null

  return (
    <div className="flex flex-col items-center">
      <svg viewBox="0 0 200 112" className="w-full max-w-[280px]">
        {segments.map((seg, i) => (
          <path
            key={i}
            d={arcPath(cx, cy, r, valueToAngle(seg.from, min, max), valueToAngle(seg.to, min, max))}
            stroke={seg.color}
            strokeWidth={strokeWidth}
            fill="none"
            opacity={0.9}
          />
        ))}
        {markerOuter && markerInner && (
          <line
            x1={markerInner.x} y1={markerInner.y}
            x2={markerOuter.x} y2={markerOuter.y}
            stroke="#E5E7EB" strokeWidth={2}
          />
        )}
        <line
          x1={cx} y1={cy} x2={needleTip.x} y2={needleTip.y}
          stroke="white" strokeWidth={3} strokeLinecap="round"
        />
        <circle cx={cx} cy={cy} r={6} fill="white" />
      </svg>
      <div className="text-center -mt-3">
        <p className="text-3xl font-bold font-mono text-white leading-none">{valueLabel}</p>
        <p className="text-sm font-bold mt-1" style={{ color: statusColor }}>{statusLabel}</p>
      </div>
      {markerLabel && <p className="text-[11px] text-muted-foreground mt-2">{markerLabel}</p>}
    </div>
  )
}
