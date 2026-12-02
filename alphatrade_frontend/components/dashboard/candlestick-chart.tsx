"use client"

import { useEffect, useRef, useState } from "react"
import {
  createChart,
  ColorType,
  CandlestickSeries,
  HistogramSeries,
  LineSeries,
  AreaSeries,
  LineStyle,
  createSeriesMarkers,
  type IChartApi,
  type ISeriesApi,
  type ISeriesMarkersPluginApi,
  type IPriceLine,
  type UTCTimestamp,
} from "lightweight-charts"
import { GlassCard, GlassCardHeader, GlassCardTitle } from "@/components/layout/glass-card"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { Switch } from "@/components/ui/switch"
import { Label } from "@/components/ui/label"
import { ChartToolsSidebar, type DrawingTool, type Drawing, type DrawColor, DRAW_COLOR_HEX } from "@/components/dashboard/chart-tools-sidebar"
import { PatternGuide } from "@/components/dashboard/pattern-guide"
import {
  api,
  formatUSD,
  type Candle,
  type CandlestickPattern,
  type ChartInterval,
  type PatternReliabilityResponse,
} from "@/lib/api"
import { useSignalReport } from "@/lib/use-signal-report"
import { motion } from "framer-motion"
import { cn } from "@/lib/utils"
import { TrendingUp, TrendingDown, Activity, Settings2, X, Maximize2, Minimize2 } from "lucide-react"

type TimeRange = "1M" | "3M" | "6M" | "1Y" | "CUSTOM"

const timeRangeConfig: Record<Exclude<TimeRange, "CUSTOM">, number> = {
  "1M": 30,
  "3M": 90,
  "6M": 180,
  "1Y": 365,
}

const MIN_CUSTOM_DAYS = 2
const MAX_CUSTOM_DAYS = 1825 // 5 years - matches available daily history

// What each candle actually represents - shown as a hover tooltip on each
// button and in the info popover, since "5m/15m/30m/2h" means nothing to
// a user who hasn't used a trading chart before.
const INTERVAL_DESCRIPTIONS: Record<ChartInterval, string> = {
  "5m": "Each candle = 5 minutes of price action. Best for watching very short-term moves in real time.",
  "15m": "Each candle = 15 minutes. A step zoomed-out from 5m - still short-term, a bit less noisy.",
  "30m": "Each candle = 30 minutes. Good middle ground between short-term noise and the bigger trend.",
  "2h": "Each candle = 2 hours. Smooths out short-term noise to show the trend over the last few days.",
  "1d": "Each candle = 1 full day. The big-picture view - matches the timeframe the AI model actually predicts on.",
}

interface ChartSettings {
  showVolume: boolean
  showMovingAverages: boolean
  showPatterns: boolean
  showReliability: boolean
}

const DEFAULT_SETTINGS: ChartSettings = {
  showVolume: false,
  showMovingAverages: false,
  showPatterns: false,
  showReliability: true,
}

const FIB_LEVELS: { level: number; color: string }[] = [
  { level: 0, color: "#9CA3AF" },
  { level: 0.236, color: "#F59E0B" },
  { level: 0.382, color: "#FBBF24" },
  { level: 0.5, color: "#E5E7EB" },
  { level: 0.618, color: "#22D3EE" },
  { level: 0.786, color: "#A855F7" },
  { level: 1, color: "#9CA3AF" },
]

export function CandlestickChart() {
  const containerRef = useRef<HTMLDivElement>(null)
  const chartRef = useRef<IChartApi | null>(null)
  const candleSeriesRef = useRef<ISeriesApi<"Candlestick"> | null>(null)
  const volumeSeriesRef = useRef<ISeriesApi<"Histogram"> | null>(null)
  const sma20SeriesRef = useRef<ISeriesApi<"Line"> | null>(null)
  const ema50SeriesRef = useRef<ISeriesApi<"Line"> | null>(null)
  const markersPluginRef = useRef<ISeriesMarkersPluginApi<UTCTimestamp> | null>(null)
  const candlesRef = useRef<Candle[]>([])

  const [timeRange, setTimeRange] = useState<TimeRange>("3M")
  const [customDays, setCustomDays] = useState(45)
  const [customDaysInput, setCustomDaysInput] = useState("45")
  const [showCustomInput, setShowCustomInput] = useState(false)
  const [chartInterval, setChartInterval] = useState<ChartInterval>("1d")
  const [candles, setCandles] = useState<Candle[]>([])
  const [hasVolume, setHasVolume] = useState(false)
  const { report } = useSignalReport()
  const [reliability, setReliability] = useState<PatternReliabilityResponse | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [settings, setSettings] = useState<ChartSettings>(DEFAULT_SETTINGS)
  const [isMaximized, setIsMaximized] = useState(false)
  const isMaximizedRef = useRef(false)
  const [hoverInfo, setHoverInfo] = useState<{ date: Candle["date"]; patterns: Candle["patterns"] } | null>(null)

  // Daily candles already carry a readable "yyyy-mm-dd" string; intraday
  // candles carry a raw unix-seconds number, which needs formatting into
  // an actual local date+time for display.
  const formatCandleDate = (date: Candle["date"]) =>
    typeof date === "number" ? new Date(date * 1000).toLocaleString() : date
  const [tooltipPos, setTooltipPos] = useState<{ x: number; y: number } | null>(null)

  interface TrendSummary {
    startDate: Candle["date"]
    endDate: Candle["date"]
    startPrice: number
    endPrice: number
    priceDiff: number
    pctChange: number
    isUp: boolean
    periodHigh: number
    periodLow: number
    bullishCandles: number
    bearishCandles: number
    totalCandles: number
  }
  const [trendSummary, setTrendSummary] = useState<TrendSummary | null>(null)
  const [trendSummaryPos, setTrendSummaryPos] = useState<{ x: number; y: number } | null>(null)

  const [activeTool, setActiveTool] = useState<DrawingTool>("cursor")
  const [drawColor, setDrawColor] = useState<DrawColor>("green")
  const [drawings, setDrawings] = useState<Drawing[]>([])
  const activeToolRef = useRef<DrawingTool>("cursor")
  const drawColorRef = useRef<DrawColor>("green")
  const priceLinesRef = useRef<Map<string, IPriceLine>>(new Map())
  const verticalSeriesRef = useRef<Map<string, ISeriesApi<"Line">>>(new Map())
  const trendlineSeriesRef = useRef<Map<string, ISeriesApi<"Line">>>(new Map())
  const autoTrendlineSeriesRef = useRef<(ISeriesApi<"Line"> | ISeriesApi<"Area">)[]>([])
  const trendSummariesRef = useRef<Map<string, TrendSummary>>(new Map())
  const fibSeriesRef = useRef<Map<string, ISeriesApi<"Line">[]>>(new Map())
  const pendingPointRef = useRef<{ time: UTCTimestamp; price: number } | null>(null)
  const [hasPendingPoint, setHasPendingPoint] = useState(false)

  useEffect(() => {
    drawColorRef.current = drawColor
  }, [drawColor])

  useEffect(() => {
    activeToolRef.current = activeTool
    if (activeTool !== "trendline" && activeTool !== "fibonacci") {
      pendingPointRef.current = null
      setHasPendingPoint(false)
    }
    // While a drawing tool is active, a slightly-off click would otherwise pan/zoom
    // the chart instead of placing a point - turn that off until back to cursor mode.
    chartRef.current?.applyOptions({
      handleScroll: activeTool === "cursor",
      handleScale: activeTool === "cursor",
    })
  }, [activeTool])

  const removeDrawing = (id: string) => {
    const pl = priceLinesRef.current.get(id)
    if (pl && candleSeriesRef.current) {
      candleSeriesRef.current.removePriceLine(pl)
      priceLinesRef.current.delete(id)
    }
    const ls = trendlineSeriesRef.current.get(id)
    if (ls && chartRef.current) {
      chartRef.current.removeSeries(ls)
      trendlineSeriesRef.current.delete(id)
      trendSummariesRef.current.delete(id)
      setTrendSummary(null)
      setTrendSummaryPos(null)
    }
    const vs = verticalSeriesRef.current.get(id)
    if (vs && chartRef.current) {
      chartRef.current.removeSeries(vs)
      verticalSeriesRef.current.delete(id)
    }
    const fibLines = fibSeriesRef.current.get(id)
    if (fibLines && chartRef.current) {
      fibLines.forEach((s) => chartRef.current?.removeSeries(s))
      fibSeriesRef.current.delete(id)
    }
    setDrawings((d) => d.filter((x) => x.id !== id))
  }

  // Reopen a trendline's summary card from the "Your drawings" list - the
  // card is otherwise gone for good once dismissed, with no way back.
  const selectDrawing = (id: string) => {
    const summary = trendSummariesRef.current.get(id)
    if (!summary || !chartRef.current || !candleSeriesRef.current) return
    const x = chartRef.current.timeScale().timeToCoordinate(summary.endDate as unknown as UTCTimestamp)
    const y = candleSeriesRef.current.priceToCoordinate(summary.endPrice)
    setTrendSummary(summary)
    setTrendSummaryPos({
      x: x ?? (containerRef.current?.clientWidth ?? 400) / 2,
      y: y ?? 40,
    })
  }

  const clearAllDrawings = () => {
    priceLinesRef.current.forEach((pl) => candleSeriesRef.current?.removePriceLine(pl))
    priceLinesRef.current.clear()
    trendlineSeriesRef.current.forEach((ls) => chartRef.current?.removeSeries(ls))
    trendlineSeriesRef.current.clear()
    trendSummariesRef.current.clear()
    verticalSeriesRef.current.forEach((vs) => chartRef.current?.removeSeries(vs))
    verticalSeriesRef.current.clear()
    fibSeriesRef.current.forEach((lines) => lines.forEach((s) => chartRef.current?.removeSeries(s)))
    fibSeriesRef.current.clear()
    pendingPointRef.current = null
    setHasPendingPoint(false)
    setDrawings([])
    setTrendSummary(null)
    setTrendSummaryPos(null)
  }

  const daysToFetch = timeRange === "CUSTOM" ? customDays : timeRangeConfig[timeRange]

  useEffect(() => {
    const candleRequest =
      chartInterval === "1d"
        ? api.getCandlestickHistory(daysToFetch)
        : api.getIntradayCandlestickHistory(chartInterval)

    Promise.all([candleRequest, api.getPatternReliability()])
      .then(([c, rel]) => {
        setCandles(c.candles)
        setHasVolume(c.has_volume)
        setReliability(rel)
      })
      .catch((e) => setError(String(e)))
  }, [daysToFetch, chartInterval])

  // Trackpad pinch-to-zoom fires as a wheel event with ctrlKey set - React's
  // onWheel is passive by default so preventDefault there is silently
  // ignored, letting Chrome zoom the whole page instead of just the chart
  // whenever the cursor happens to be over it. A manual, non-passive
  // listener is the only way to actually stop that.
  useEffect(() => {
    const el = containerRef.current
    if (!el) return
    const onWheel = (e: WheelEvent) => {
      if (e.ctrlKey) e.preventDefault()
    }
    el.addEventListener("wheel", onWheel, { passive: false })
    return () => el.removeEventListener("wheel", onWheel)
  }, [])

  // --- Maximize/minimize toggle: resize the chart to fill the screen
  // (or shrink back) whenever isMaximized changes, and let Escape back
  // out of fullscreen the same way other fullscreen UIs do. ---
  useEffect(() => {
    isMaximizedRef.current = isMaximized
    if (chartRef.current && containerRef.current) {
      chartRef.current.applyOptions({
        width: containerRef.current.clientWidth,
        height: getChartHeight(),
      })
    }
    if (!isMaximized) return
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setIsMaximized(false)
    }
    window.addEventListener("keydown", onKeyDown)
    return () => window.removeEventListener("keydown", onKeyDown)
  }, [isMaximized])

  // The chart card is a CSS grid item that stretches to match the taller
  // right-hand column (Live Price + Market Intelligence + Volatility
  // stacked) - a fixed chart height left a blank gap below the candles
  // inside that stretched card. Reading the container's actual rendered
  // height instead makes the candles fill whatever space the card
  // actually has, in both normal and maximized layouts, without moving
  // any other card.
  const getChartHeight = () => {
    const measured = containerRef.current?.clientHeight
    if (measured && measured > 0) return measured
    return isMaximizedRef.current ? window.innerHeight - 320 : 360
  }

  // --- Build the chart once ---
  useEffect(() => {
    if (!containerRef.current || chartRef.current) return

    const chart = createChart(containerRef.current, {
      layout: { background: { type: ColorType.Solid, color: "transparent" }, textColor: "#A3A3A3" },
      grid: {
        vertLines: { color: "rgba(255,255,255,0.05)" },
        horzLines: { color: "rgba(255,255,255,0.05)" },
      },
      width: containerRef.current.clientWidth,
      height: getChartHeight(),
      timeScale: { borderColor: "#2A2A2A", timeVisible: false },
      rightPriceScale: { borderColor: "#2A2A2A" },
      crosshair: { mode: 1 },
    })
    const candleSeries = chart.addSeries(CandlestickSeries, {
      upColor: "#10B981",
      downColor: "#F43F5E",
      borderUpColor: "#10B981",
      borderDownColor: "#F43F5E",
      wickUpColor: "#10B981",
      wickDownColor: "#F43F5E",
    })
    chartRef.current = chart
    candleSeriesRef.current = candleSeries
    markersPluginRef.current = createSeriesMarkers(candleSeries, [])

    chart.subscribeCrosshairMove((param) => {
      if (!param.time || !param.point) {
        setHoverInfo(null)
        setTooltipPos(null)
        return
      }
      const dateStr = param.time as string
      const match = candlesRef.current.find((c) => c.date === dateStr)
      if (match && match.patterns.length > 0) {
        setHoverInfo({ date: match.date, patterns: match.patterns })
        setTooltipPos({ x: param.point.x, y: param.point.y })
      } else {
        setHoverInfo(null)
        setTooltipPos(null)
      }
    })

    chart.subscribeClick((param) => {
      const tool = activeToolRef.current
      if (tool === "cursor" || !param.time || !param.point || !candleSeriesRef.current) return
      const price = candleSeriesRef.current.coordinateToPrice(param.point.y)
      if (price === null) return
      const time = param.time as UTCTimestamp

      if (tool === "horizontal") {
        const id = `h-${Date.now()}`
        const priceLine = candleSeriesRef.current.createPriceLine({
          price,
          color: DRAW_COLOR_HEX[drawColorRef.current],
          lineWidth: 2,
          lineStyle: LineStyle.Dashed,
          axisLabelVisible: true,
          title: "S/R",
        })
        priceLinesRef.current.set(id, priceLine)
        setDrawings((d) => [...d, { id, type: "horizontal", label: formatUSD(price) }])
        return
      }

      if (tool === "vertical") {
        const id = `v-${Date.now()}`
        const allCandles = candlesRef.current
        const high = allCandles.length > 0 ? Math.max(...allCandles.map((c) => c.high)) : price
        const low = allCandles.length > 0 ? Math.min(...allCandles.map((c) => c.low)) : price
        const pad = (high - low) * 0.05 || price * 0.05
        const lineSeries = chart.addSeries(LineSeries, {
          color: DRAW_COLOR_HEX[drawColorRef.current],
          lineWidth: 2,
          lineStyle: LineStyle.Dashed,
          lastValueVisible: false,
          priceLineVisible: false,
          crosshairMarkerVisible: false,
        })
        // lightweight-charts requires strictly ascending timestamps, so a
        // true vertical line (two points at the identical time) isn't
        // representable - nudge the second point forward, invisible at any
        // zoom level this chart uses, to satisfy that ordering requirement
        // while still rendering as a vertical line. On the daily (1D)
        // timeframe `time` is actually a "YYYY-MM-DD" business-day string
        // at runtime (not the numeric UTCTimestamp the type claims) - doing
        // arithmetic on it directly string-concatenates ("2026-11-03" + 1
        // -> "2026-11-031", an invalid date lightweight-charts rejects), so
        // branch on the real runtime type instead of trusting the cast.
        const nextTime: UTCTimestamp =
          typeof time === "string"
            ? (() => {
                const d = new Date(`${time}T00:00:00Z`)
                d.setUTCDate(d.getUTCDate() + 1)
                return d.toISOString().slice(0, 10) as unknown as UTCTimestamp
              })()
            : ((time as number) + 1) as UTCTimestamp
        lineSeries.setData([
          { time, value: low - pad },
          { time: nextTime, value: high + pad },
        ])
        verticalSeriesRef.current.set(id, lineSeries)
        setDrawings((d) => [...d, { id, type: "vertical", label: String(time) }])
        return
      }

      if (tool === "trendline") {
        if (!pendingPointRef.current) {
          pendingPointRef.current = { time, price }
          setHasPendingPoint(true)
          return
        }
        const p1 = pendingPointRef.current
        const p2 = { time, price }
        pendingPointRef.current = null
        setHasPendingPoint(false)
        const [a, b] = p1.time <= p2.time ? [p1, p2] : [p2, p1]
        if (a.time === b.time) return
        const id = `t-${Date.now()}`
        const lineSeries = chart.addSeries(LineSeries, {
          color: DRAW_COLOR_HEX[drawColorRef.current],
          lineWidth: 2,
          lastValueVisible: false,
          priceLineVisible: false,
          crosshairMarkerVisible: false,
        })
        lineSeries.setData([{ time: a.time, value: a.price }, { time: b.time, value: b.price }])

        // A new user can't tell direction from two arbitrary points on a
        // candlestick chart at a glance - label the line itself with the
        // $ and % move between its two endpoints, color-coded independent
        // of whatever draw color the user picked, the same way TradingView's
        // own trend-line/price-range tool does.
        const priceDiff = b.price - a.price
        const pctChange = (priceDiff / a.price) * 100
        const isUp = priceDiff >= 0
        createSeriesMarkers(lineSeries, [
          {
            time: b.time,
            position: isUp ? ("aboveBar" as const) : ("belowBar" as const),
            color: isUp ? "#10B981" : "#F43F5E",
            shape: isUp ? ("arrowUp" as const) : ("arrowDown" as const),
            text: `${isUp ? "+" : ""}${formatUSD(priceDiff)} (${isUp ? "+" : ""}${pctChange.toFixed(2)}%)`,
          },
        ])

        trendlineSeriesRef.current.set(id, lineSeries)
        setDrawings((d) => [
          ...d,
          {
            id,
            type: "trendline",
            label: `${isUp ? "▲" : "▼"} ${isUp ? "+" : ""}${pctChange.toFixed(2)}%  (${formatUSD(a.price)} → ${formatUSD(b.price)})`,
          },
        ])

        // Show what actually happened between the two points, not just the
        // net move - the real candles in that span, not a guess.
        const startDate = a.time as unknown as Candle["date"]
        const endDate = b.time as unknown as Candle["date"]
        const rangeCandles = candlesRef.current.filter((c) => c.date >= startDate && c.date <= endDate)
        const periodHigh = rangeCandles.length > 0 ? Math.max(...rangeCandles.map((c) => c.high)) : Math.max(a.price, b.price)
        const periodLow = rangeCandles.length > 0 ? Math.min(...rangeCandles.map((c) => c.low)) : Math.min(a.price, b.price)
        const bullishCandles = rangeCandles.filter((c) => c.close >= c.open).length
        const bearishCandles = rangeCandles.length - bullishCandles
        const summary: TrendSummary = {
          startDate,
          endDate,
          startPrice: a.price,
          endPrice: b.price,
          priceDiff,
          pctChange,
          isUp,
          periodHigh,
          periodLow,
          bullishCandles,
          bearishCandles,
          totalCandles: rangeCandles.length,
        }
        trendSummariesRef.current.set(id, summary)
        setTrendSummary(summary)
        if (param.point) setTrendSummaryPos({ x: param.point.x, y: param.point.y })
        return
      }

      if (tool === "fibonacci") {
        if (!pendingPointRef.current) {
          pendingPointRef.current = { time, price }
          setHasPendingPoint(true)
          return
        }
        const p1 = pendingPointRef.current
        const p2 = { time, price }
        pendingPointRef.current = null
        setHasPendingPoint(false)
        if (p1.time === p2.time) return
        const startTime = p1.time <= p2.time ? p1.time : p2.time
        const lastCandle = candlesRef.current[candlesRef.current.length - 1]
        const endTime = lastCandle ? (lastCandle.date as unknown as UTCTimestamp) : startTime
        const diff = p2.price - p1.price
        const id = `f-${Date.now()}`
        const lines: ISeriesApi<"Line">[] = FIB_LEVELS.map(({ level, color }) => {
          const levelPrice = p1.price + diff * level
          const ls = chart.addSeries(LineSeries, {
            color,
            lineWidth: 1,
            lineStyle: LineStyle.Dotted,
            lastValueVisible: false,
            priceLineVisible: false,
            crosshairMarkerVisible: false,
          })
          ls.setData([{ time: startTime, value: levelPrice }, { time: endTime, value: levelPrice }])
          return ls
        })
        fibSeriesRef.current.set(id, lines)
        setDrawings((d) => [...d, { id, type: "fibonacci", label: `${formatUSD(p1.price)} → ${formatUSD(p2.price)}` }])
      }
    })

    const resizeObserver = new ResizeObserver(() => {
      if (containerRef.current) chart.applyOptions({ width: containerRef.current.clientWidth, height: getChartHeight() })
    })
    resizeObserver.observe(containerRef.current)

    return () => {
      resizeObserver.disconnect()
      chart.remove()
      chartRef.current = null
      candleSeriesRef.current = null
      volumeSeriesRef.current = null
      sma20SeriesRef.current = null
      ema50SeriesRef.current = null
      markersPluginRef.current = null
      autoTrendlineSeriesRef.current = []
    }
  }, [])

  // --- Push real candle data whenever it changes ---
  useEffect(() => {
    if (!candleSeriesRef.current || candles.length === 0) return
    candlesRef.current = candles

    const candleData = candles.map((c) => ({
      time: c.date as unknown as UTCTimestamp,
      open: c.open, high: c.high, low: c.low, close: c.close,
    }))
    candleSeriesRef.current.setData(candleData)
    // fitContent() right after setData() can compute spacing against the
    // PREVIOUS layout pass when the new range has a very different bar
    // count (e.g. switching 6M -> 1M) - leaving blank margin on both
    // sides instead of stretching bars to fill. Re-running it on the next
    // frame, after the chart has finished laying out the new data, fixes
    // that without a visible flash (the first fitContent still runs
    // immediately so there's no blank frame while waiting).
    chartRef.current?.timeScale().fitContent()
    requestAnimationFrame(() => chartRef.current?.timeScale().fitContent())
  }, [candles])

  // --- Pattern markers toggle: reuse the SAME markers plugin instance,
  // just update its data - creating a new plugin each time stacks
  // duplicate marker layers instead of replacing them. TA-Lib fires on
  // almost any candle shape, so marking every detected pattern buries the
  // chart in arrows - real charting apps only flag patterns with an actual
  // statistical edge. Keep only the single most reliable pattern per
  // candle, and only when it's backed by enough history to trust it. ---
  const MIN_PATTERN_ACCURACY = 0.5
  const MIN_PATTERN_OCCURRENCES = 5

  useEffect(() => {
    if (!markersPluginRef.current) return

    if (settings.showPatterns) {
      const markers = candles
        .map((c) => {
          let best: CandlestickPattern | null = null
          let bestAccuracy = -1
          for (const p of c.patterns) {
            const rel = reliability?.patterns.find((r) => r.name === p.name)
            const accuracy = rel ? (p.direction === "bullish" ? rel.bullish_accuracy : rel.bearish_accuracy) : undefined
            const occurrences = rel ? (p.direction === "bullish" ? rel.bullish_occurrences : rel.bearish_occurrences) : undefined
            if (accuracy === undefined || occurrences === undefined) continue
            if (occurrences < MIN_PATTERN_OCCURRENCES || accuracy < MIN_PATTERN_ACCURACY) continue
            if (accuracy > bestAccuracy) {
              bestAccuracy = accuracy
              best = p
            }
          }
          if (!best) return null
          return {
            time: c.date as unknown as UTCTimestamp,
            position: best.direction === "bullish" ? ("belowBar" as const) : ("aboveBar" as const),
            color: best.direction === "bullish" ? "#10B981" : "#F43F5E",
            shape: best.direction === "bullish" ? ("arrowUp" as const) : ("arrowDown" as const),
            text: "",
          }
        })
        .filter((m): m is NonNullable<typeof m> => m !== null)
      markersPluginRef.current.setMarkers(markers)
    } else {
      markersPluginRef.current.setMarkers([])
    }
  }, [candles, settings.showPatterns, reliability])

  // --- Volume toggle ---
  useEffect(() => {
    if (!chartRef.current) return

    if (settings.showVolume && hasVolume) {
      if (!volumeSeriesRef.current) {
        volumeSeriesRef.current = chartRef.current.addSeries(HistogramSeries, {
          color: "#FF6B00",
          priceFormat: { type: "volume" },
          priceScaleId: "volume",
        })
        chartRef.current.priceScale("volume").applyOptions({
          scaleMargins: { top: 0.8, bottom: 0 },
        })
      }
      volumeSeriesRef.current.setData(
        candles.filter((c) => c.volume !== null).map((c) => ({
          time: c.date as unknown as UTCTimestamp,
          value: c.volume as number,
          color: c.close >= c.open ? "rgba(16,185,129,0.5)" : "rgba(244,63,94,0.5)",
        }))
      )
    } else if (volumeSeriesRef.current) {
      chartRef.current.removeSeries(volumeSeriesRef.current)
      volumeSeriesRef.current = null
    }
  }, [settings.showVolume, hasVolume, candles])

  // --- Moving average overlay toggle ---
  useEffect(() => {
    if (!chartRef.current) return

    if (settings.showMovingAverages) {
      if (!sma20SeriesRef.current) {
        sma20SeriesRef.current = chartRef.current.addSeries(LineSeries, {
          color: "#22D3EE", lineWidth: 1, title: "SMA 20",
        })
      }
      if (!ema50SeriesRef.current) {
        ema50SeriesRef.current = chartRef.current.addSeries(LineSeries, {
          color: "#FBBF24", lineWidth: 1, title: "EMA 50",
        })
      }
      sma20SeriesRef.current.setData(
        candles.filter((c) => c.sma20 !== null).map((c) => ({ time: c.date as unknown as UTCTimestamp, value: c.sma20 as number }))
      )
      ema50SeriesRef.current.setData(
        candles.filter((c) => c.ema50 !== null).map((c) => ({ time: c.date as unknown as UTCTimestamp, value: c.ema50 as number }))
      )
    } else {
      if (sma20SeriesRef.current) {
        chartRef.current.removeSeries(sma20SeriesRef.current)
        sma20SeriesRef.current = null
      }
      if (ema50SeriesRef.current) {
        chartRef.current.removeSeries(ema50SeriesRef.current)
        ema50SeriesRef.current = null
      }
    }
  }, [settings.showMovingAverages, candles])

  const DEBUG_DISABLE_CHANNEL = false
  // --- Automated trend channel: no user drawing involved. Fits one
  // linear-regression line through whichever candles are CURRENTLY
  // VISIBLE (not the full dataset), then offsets it up/down by the
  // largest deviation of any visible candle above/below that line -
  // producing three parallel diagonal lines (green upper bound, blue
  // regression centerline, red lower bound) plus two tinted fills.
  // Recomputed on every zoom/pan (subscribeVisibleLogicalRangeChange),
  // not just when the candle data changes - otherwise a channel fit to
  // the full range goes off-screen (and its fill looks like a solid
  // block) as soon as the user zooms into a narrower window. ---
  useEffect(() => {
    if (DEBUG_DISABLE_CHANNEL) return
    const chart = chartRef.current
    if (!chart) return

    const redrawChannel = () => {
      autoTrendlineSeriesRef.current.forEach((s) => chart.removeSeries(s))
      autoTrendlineSeriesRef.current = []

      const allCandles = candlesRef.current
      if (allCandles.length < 10) return

      const visibleRange = chart.timeScale().getVisibleLogicalRange()
      let fromIdx = 0
      let toIdx = allCandles.length - 1
      if (visibleRange) {
        fromIdx = Math.max(0, Math.floor(visibleRange.from))
        toIdx = Math.min(allCandles.length - 1, Math.ceil(visibleRange.to))
      }
      if (toIdx - fromIdx < 5) return
      const visible = allCandles.slice(fromIdx, toIdx + 1)

      const n = visible.length
      const xs = visible.map((_, i) => i)
      const ys = visible.map((c) => c.close)
      const meanX = xs.reduce((a, b) => a + b, 0) / n
      const meanY = ys.reduce((a, b) => a + b, 0) / n
      let num = 0
      let den = 0
      for (let i = 0; i < n; i++) {
        num += (xs[i] - meanX) * (ys[i] - meanY)
        den += (xs[i] - meanX) * (xs[i] - meanX)
      }
      const slope = den === 0 ? 0 : num / den
      const intercept = meanY - slope * meanX

      let maxAbove = 0
      let maxBelow = 0
      for (let i = 0; i < n; i++) {
        const fitted = slope * i + intercept
        maxAbove = Math.max(maxAbove, visible[i].high - fitted)
        maxBelow = Math.min(maxBelow, visible[i].low - fitted)
      }

      const firstTime = visible[0].date as unknown as UTCTimestamp
      const lastTime = visible[n - 1].date as unknown as UTCTimestamp
      const fittedFirst = intercept
      const fittedLast = slope * (n - 1) + intercept

      const drawChannelLine = (offset: number, color: string) => {
        const lineSeries = chart.addSeries(LineSeries, {
          color,
          lineWidth: 2,
          lastValueVisible: false,
          priceLineVisible: false,
          crosshairMarkerVisible: false,
        })
        lineSeries.setData([
          { time: firstTime, value: fittedFirst + offset },
          { time: lastTime, value: fittedLast + offset },
        ])
        autoTrendlineSeriesRef.current.push(lineSeries)
      }

      drawChannelLine(maxAbove, "#10B981")
      drawChannelLine(0, "#3B82F6")
      drawChannelLine(maxBelow, "#F43F5E")

      // Tint each half of the channel so the candles underneath stay
      // visible - green fading down from the upper bound, red fading up
      // from the lower bound (invertFilledArea flips the fill to above
      // the line instead of lightweight-charts' default of below it).
      const upperFill = chart.addSeries(AreaSeries, {
        lineVisible: false,
        topColor: "rgba(16,185,129,0.18)",
        bottomColor: "rgba(16,185,129,0)",
        lastValueVisible: false,
        priceLineVisible: false,
        crosshairMarkerVisible: false,
      })
      upperFill.setData([
        { time: firstTime, value: fittedFirst + maxAbove },
        { time: lastTime, value: fittedLast + maxAbove },
      ])
      autoTrendlineSeriesRef.current.push(upperFill)

      const lowerFill = chart.addSeries(AreaSeries, {
        lineVisible: false,
        invertFilledArea: true,
        topColor: "rgba(244,63,94,0)",
        bottomColor: "rgba(244,63,94,0.18)",
        lastValueVisible: false,
        priceLineVisible: false,
        crosshairMarkerVisible: false,
      })
      lowerFill.setData([
        { time: firstTime, value: fittedFirst + maxBelow },
        { time: lastTime, value: fittedLast + maxBelow },
      ])
      autoTrendlineSeriesRef.current.push(lowerFill)
    }

    redrawChannel()
    chart.timeScale().subscribeVisibleLogicalRangeChange(redrawChannel)
    return () => chart.timeScale().unsubscribeVisibleLogicalRangeChange(redrawChannel)
  }, [candles])

  const currentPrice = candles.length > 0 ? candles[candles.length - 1].close : 0
  const previousPrice = candles.length > 7 ? candles[candles.length - 8].close : currentPrice
  const priceChange = previousPrice ? ((currentPrice - previousPrice) / previousPrice) * 100 : 0
  const isPositive = priceChange >= 0

  const totalBullish = candles.reduce((sum, c) => sum + c.patterns.filter((p) => p.direction === "bullish").length, 0)
  const totalBearish = candles.reduce((sum, c) => sum + c.patterns.filter((p) => p.direction === "bearish").length, 0)

  const reliabilityFor = (name: string) => reliability?.patterns.find((p) => p.name === name)

  if (error) {
    return (
      <GlassCard className="col-span-full lg:col-span-2" delay={0}>
        <p className="text-sm text-[#F43F5E]">Could not reach the backend: {error}</p>
      </GlassCard>
    )
  }

  return (
    <>
      {isMaximized && (
        <div
          className="fixed inset-0 z-40 bg-black/80 backdrop-blur-sm"
          onClick={() => setIsMaximized(false)}
        />
      )}
      <GlassCard
        className={cn(
          "col-span-full lg:col-span-2 flex flex-col",
          isMaximized && "fixed inset-4 z-50 overflow-y-auto"
        )}
        delay={0}
      >
      <GlassCardHeader>
        <div className="flex flex-col gap-2">
          <div className="flex items-center gap-3">
            <motion.div
              animate={{ scale: [1, 1.1, 1], opacity: [1, 0.8, 1] }}
              transition={{ duration: 2, repeat: Infinity }}
              className="flex size-10 items-center justify-center rounded-xl bg-[rgba(255,107,0,0.2)] border border-[rgba(255,107,0,0.3)]"
            >
              <Activity className="size-5 text-[#FF6B00]" />
            </motion.div>
            <div>
              <GlassCardTitle>XAU / USD</GlassCardTitle>
              <p className="text-sm text-muted-foreground">Real candles + real detected patterns (TA-Lib)</p>
            </div>
          </div>
          <div className="flex items-baseline gap-4 mt-2 flex-wrap">
            <span className="text-3xl font-bold font-mono">{formatUSD(currentPrice)}</span>
            <div className={cn(
              "flex items-center gap-1 px-2.5 py-1 rounded-full text-sm font-medium",
              isPositive ? "bg-[rgba(16,185,129,0.2)] text-[#10B981]" : "bg-[rgba(244,63,94,0.2)] text-[#F43F5E]"
            )}>
              {isPositive ? <TrendingUp className="size-4" /> : <TrendingDown className="size-4" />}
              {isPositive ? "+" : ""}{priceChange.toFixed(2)}%
            </div>
            {report && (
              <div className="flex items-center gap-2 text-xs">
                <span className="text-muted-foreground">Next-day signal:</span>
                <span className={cn("font-bold", report.price.direction === "UP" ? "text-[#10B981]" : "text-[#F43F5E]")}>
                  {report.price.direction} ({(report.price.confidence * 100).toFixed(0)}%)
                </span>
              </div>
            )}
          </div>
        </div>

        <div className="flex items-center gap-2 flex-wrap justify-end">
          <PatternGuide />
          <button
            onClick={() => setIsMaximized((v) => !v)}
            title={isMaximized ? "Exit fullscreen" : "Fullscreen"}
            className="flex items-center justify-center size-9 rounded-full glass-subtle text-muted-foreground hover:text-white transition-colors"
          >
            {isMaximized ? <Minimize2 className="size-4" /> : <Maximize2 className="size-4" />}
          </button>
          <Popover>
            <PopoverTrigger asChild>
              <button className="flex items-center justify-center size-9 rounded-full glass-subtle text-muted-foreground hover:text-white transition-colors">
                <Settings2 className="size-4" />
              </button>
            </PopoverTrigger>
            <PopoverContent align="end" className="w-64 bg-[#141414] border-[#2A2A2A] text-sm">
              <p className="text-xs font-semibold text-muted-foreground mb-3 uppercase">Chart Settings</p>
              <div className="space-y-3">
                <div className="flex items-center justify-between">
                  <Label htmlFor="sw-volume" className="text-xs font-normal">
                    Volume{!hasVolume && <span className="text-muted-foreground"> (unavailable)</span>}
                  </Label>
                  <Switch
                    id="sw-volume"
                    checked={settings.showVolume}
                    disabled={!hasVolume}
                    onCheckedChange={(v) => setSettings((s) => ({ ...s, showVolume: v }))}
                  />
                </div>
                <div className="flex items-center justify-between">
                  <Label htmlFor="sw-ma" className="text-xs font-normal">Moving averages (SMA20 / EMA50)</Label>
                  <Switch
                    id="sw-ma"
                    checked={settings.showMovingAverages}
                    onCheckedChange={(v) => setSettings((s) => ({ ...s, showMovingAverages: v }))}
                  />
                </div>
                <div className="flex items-center justify-between">
                  <Label htmlFor="sw-patterns" className="text-xs font-normal">Candlestick patterns</Label>
                  <Switch
                    id="sw-patterns"
                    checked={settings.showPatterns}
                    onCheckedChange={(v) => setSettings((s) => ({ ...s, showPatterns: v }))}
                  />
                </div>
                <div className="flex items-center justify-between">
                  <Label htmlFor="sw-reliability" className="text-xs font-normal">Pattern reliability stats</Label>
                  <Switch
                    id="sw-reliability"
                    checked={settings.showReliability}
                    disabled={!settings.showPatterns}
                    onCheckedChange={(v) => setSettings((s) => ({ ...s, showReliability: v }))}
                  />
                </div>
              </div>
            </PopoverContent>
          </Popover>

          <div className="flex flex-col items-start gap-1">
            <span className="text-[11px] font-semibold text-muted-foreground uppercase tracking-wide px-1">
              Trendline Timeframe
            </span>
            <div className="flex items-center glass-subtle rounded-full p-1">
              {(["5m", "15m", "30m", "2h", "1d"] as ChartInterval[]).map((interval) => (
                <button
                  key={interval}
                  onClick={() => setChartInterval(interval)}
                  title={INTERVAL_DESCRIPTIONS[interval]}
                  className={cn(
                    "px-3 py-1.5 text-sm font-medium rounded-full transition-colors",
                    chartInterval === interval ? "text-[#1A1A1A] bg-[#FF6B00]" : "text-muted-foreground hover:text-foreground"
                  )}
                >
                  {interval === "1d" ? "1D" : interval}
                </button>
              ))}
            </div>
          </div>

          {chartInterval === "1d" && (
          <div className="flex flex-col items-start gap-1">
            <span className="text-[11px] font-semibold text-muted-foreground uppercase tracking-wide px-1">
              Chart History
            </span>
            <div className="relative flex items-center glass-subtle rounded-full p-1">
            {(["1M", "3M", "6M", "1Y"] as TimeRange[]).map((range) => (
              <button
                key={range}
                onClick={() => { setTimeRange(range); setShowCustomInput(false) }}
                className={cn(
                  "relative px-4 py-1.5 text-sm font-medium rounded-full transition-colors z-10",
                  timeRange === range ? "text-[#1A1A1A] bg-[#FF6B00]" : "text-muted-foreground hover:text-foreground"
                )}
              >
                {range}
              </button>
            ))}
            <Popover open={showCustomInput} onOpenChange={setShowCustomInput}>
              <PopoverTrigger asChild>
                <button
                  onClick={() => setShowCustomInput((v) => !v)}
                  className={cn(
                    "relative px-4 py-1.5 text-sm font-medium rounded-full transition-colors z-10",
                    timeRange === "CUSTOM" ? "text-[#1A1A1A] bg-[#FF6B00]" : "text-muted-foreground hover:text-foreground"
                  )}
                >
                  {timeRange === "CUSTOM" ? `${customDays}D` : "Custom"}
                </button>
              </PopoverTrigger>
              <PopoverContent align="end" className="w-56 bg-[#141414] border-[#2A2A2A] text-sm">
                <p className="text-xs font-semibold text-muted-foreground mb-2 uppercase">Custom range</p>
                <form
                  onSubmit={(e) => {
                    e.preventDefault()
                    const n = Math.round(Number(customDaysInput))
                    if (!Number.isFinite(n)) return
                    const clamped = Math.min(MAX_CUSTOM_DAYS, Math.max(MIN_CUSTOM_DAYS, n))
                    setCustomDays(clamped)
                    setCustomDaysInput(String(clamped))
                    setTimeRange("CUSTOM")
                    setShowCustomInput(false)
                  }}
                  className="flex items-center gap-2"
                >
                  <input
                    type="number"
                    min={MIN_CUSTOM_DAYS}
                    max={MAX_CUSTOM_DAYS}
                    value={customDaysInput}
                    onChange={(e) => setCustomDaysInput(e.target.value)}
                    className="w-20 h-8 px-2 rounded-md bg-[#1A1A1A] border border-[#2A2A2A] text-white text-sm focus:border-[#FF6B00]/50 focus:outline-none"
                  />
                  <span className="text-xs text-muted-foreground">days</span>
                  <button
                    type="submit"
                    className="ml-auto px-3 py-1.5 rounded-md text-xs font-medium bg-[#FF6B00] text-[#1A1A1A] hover:bg-[#FF6B00]/80"
                  >
                    Apply
                  </button>
                </form>
                <div className="flex items-center gap-1.5 mt-2.5 flex-wrap">
                  {[
                    { label: "1 week", days: 7 },
                    { label: "2 weeks", days: 14 },
                    { label: "45 days", days: 45 },
                    { label: "2 years", days: 730 },
                  ].map((preset) => (
                    <button
                      key={preset.days}
                      type="button"
                      onClick={() => {
                        setCustomDays(preset.days)
                        setCustomDaysInput(String(preset.days))
                        setTimeRange("CUSTOM")
                        setShowCustomInput(false)
                      }}
                      className="px-2 py-1 rounded-md text-[11px] text-muted-foreground hover:text-white hover:bg-[rgba(255,255,255,0.06)]"
                    >
                      {preset.label}
                    </button>
                  ))}
                </div>
              </PopoverContent>
            </Popover>
          </div>
          </div>
          )}
        </div>
      </GlassCardHeader>

      <div className="flex items-center gap-4 mb-2 text-xs text-muted-foreground flex-wrap">
        {settings.showPatterns && (
          <>
            <span className="flex items-center gap-1.5">
              <TrendingUp className="size-3.5 text-[#10B981]" /> Bullish pattern
            </span>
            <span className="flex items-center gap-1.5">
              <TrendingDown className="size-3.5 text-[#F43F5E]" /> Bearish pattern
            </span>
            <span>Hover any marked candle for details</span>
          </>
        )}
        {activeTool === "horizontal" && <span style={{ color: DRAW_COLOR_HEX[drawColor] }}>Click the chart to place a line</span>}
        {activeTool === "vertical" && <span style={{ color: DRAW_COLOR_HEX[drawColor] }}>Click the chart to place a vertical line</span>}
        {activeTool === "trendline" && (
          <span className="text-[#FBBF24]">
            {hasPendingPoint ? "Click again to finish the trendline" : "Click a start point, then an end point"}
          </span>
        )}
        {activeTool === "fibonacci" && (
          <span className="text-[#A855F7]">
            {hasPendingPoint ? "Click the end point (swing low/high)" : "Click the start point (swing high/low)"}
          </span>
        )}
      </div>

      <div className="flex gap-3 flex-1 min-h-0">
        <ChartToolsSidebar
          activeTool={activeTool}
          onToolChange={setActiveTool}
          drawColor={drawColor}
          onColorChange={setDrawColor}
          drawings={drawings}
          onRemoveDrawing={removeDrawing}
          onSelectDrawing={selectDrawing}
          onClearAll={clearAllDrawings}
        />
        <div className="relative flex-1 min-w-0 h-full">
          <div
            ref={containerRef}
            className="w-full h-full"
            style={{ cursor: activeTool !== "cursor" ? "crosshair" : "default", touchAction: "none" }}
          />
        {hoverInfo && tooltipPos && settings.showPatterns && (
          <div
            className="pointer-events-none absolute z-20 w-64 rounded-lg border border-[#2A2A2A] bg-[#141414] p-3 shadow-xl text-xs"
            style={{
              left: Math.min(tooltipPos.x + 12, (containerRef.current?.clientWidth ?? 400) - 260),
              top: Math.max(tooltipPos.y - 10, 0),
            }}
          >
            <p className="text-white font-semibold mb-1.5">{formatCandleDate(hoverInfo.date)}</p>
            {hoverInfo.patterns.map((p) => {
              const rel = settings.showReliability ? reliabilityFor(p.name) : undefined
              const acc = rel ? (p.direction === "bullish" ? rel.bullish_accuracy : rel.bearish_accuracy) : undefined
              const occ = rel ? (p.direction === "bullish" ? rel.bullish_occurrences : rel.bearish_occurrences) : undefined
              return (
                <p key={p.name} className={cn("mb-1", p.direction === "bullish" ? "text-[#10B981]" : "text-[#F43F5E]")}>
                  {p.name}
                  {acc !== undefined && occ !== undefined && (
                    <span className="text-muted-foreground"> - {(acc * 100).toFixed(0)}% followed through, {occ}x historically</span>
                  )}
                </p>
              )
            })}
          </div>
        )}
        {trendSummary && trendSummaryPos && (
          <div
            className="absolute z-20 w-72 rounded-lg border border-[#2A2A2A] bg-[#141414] p-3 shadow-xl text-xs"
            style={{
              left: Math.min(trendSummaryPos.x + 12, (containerRef.current?.clientWidth ?? 400) - 290),
              top: Math.max(trendSummaryPos.y - 10, 0),
            }}
          >
            <div className="flex items-start justify-between mb-2">
              <p className="text-white font-semibold">
                {formatCandleDate(trendSummary.startDate)} → {formatCandleDate(trendSummary.endDate)}
              </p>
              <button
                type="button"
                onClick={() => {
                  setTrendSummary(null)
                  setTrendSummaryPos(null)
                }}
                className="text-muted-foreground hover:text-white shrink-0 -mt-0.5"
              >
                <X className="size-3.5" />
              </button>
            </div>
            <p className={cn("flex items-center gap-1 font-semibold mb-2", trendSummary.isUp ? "text-[#10B981]" : "text-[#F43F5E]")}>
              {trendSummary.isUp ? <TrendingUp className="size-3.5" /> : <TrendingDown className="size-3.5" />}
              {trendSummary.isUp ? "+" : ""}
              {formatUSD(trendSummary.priceDiff)} ({trendSummary.isUp ? "+" : ""}
              {trendSummary.pctChange.toFixed(2)}%)
            </p>
            <div className="grid grid-cols-2 gap-x-3 gap-y-1 text-muted-foreground">
              <span>Start</span>
              <span className="text-white text-right">{formatUSD(trendSummary.startPrice)}</span>
              <span>End</span>
              <span className="text-white text-right">{formatUSD(trendSummary.endPrice)}</span>
              <span>Period high</span>
              <span className="text-white text-right">{formatUSD(trendSummary.periodHigh)}</span>
              <span>Period low</span>
              <span className="text-white text-right">{formatUSD(trendSummary.periodLow)}</span>
              <span>Candles in range</span>
              <span className="text-right">
                <span className="text-[#10B981]">{trendSummary.bullishCandles} up</span>
                {" / "}
                <span className="text-[#F43F5E]">{trendSummary.bearishCandles} down</span>
              </span>
            </div>
          </div>
        )}
        </div>
      </div>

      {settings.showPatterns && (
        <div className="flex items-center justify-end mt-3 text-xs text-muted-foreground">
          <span>
            <span className="text-[#10B981]">{totalBullish} bullish</span>
            {" / "}
            <span className="text-[#F43F5E]">{totalBearish} bearish</span> patterns in range
          </span>
        </div>
      )}
      </GlassCard>
    </>
  )
}
