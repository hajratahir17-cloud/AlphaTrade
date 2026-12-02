"use client"

import { useEffect, useState } from "react"
import { api, type SignalReport } from "@/lib/api"

// Module-level singleton: a single fetch (and 60s poll) backs every
// component that needs the signal report, instead of each one
// independently hitting /api/signal - that used to fire the same
// expensive backend computation (multiple CSV reads + model predictions)
// 4-5x in parallel on a single page load, since candlestick-chart,
// risk-score-gauge, price-chart, volatility-card, sentiment-card, navbar,
// and manual-trade-panel all called api.getSignal() on their own.
let cachedReport: SignalReport | null = null
let cachedError: string | null = null
const subscribers = new Set<() => void>()
let pollTimer: ReturnType<typeof setInterval> | null = null
let inFlight: Promise<void> | null = null

function notify() {
  subscribers.forEach((fn) => fn())
}

function fetchSignal(): Promise<void> {
  if (inFlight) return inFlight
  inFlight = api
    .getSignal()
    .then((r) => {
      cachedReport = r
      cachedError = null
    })
    .catch((e) => {
      cachedError = String(e)
    })
    .finally(() => {
      inFlight = null
      notify()
    })
  return inFlight
}

function ensurePolling() {
  if (pollTimer) return
  fetchSignal()
  pollTimer = setInterval(fetchSignal, 60_000)
}

function stopPollingIfIdle() {
  if (subscribers.size === 0 && pollTimer) {
    clearInterval(pollTimer)
    pollTimer = null
  }
}

export function useSignalReport() {
  const [, forceRender] = useState(0)

  useEffect(() => {
    const listener = () => forceRender((n) => n + 1)
    subscribers.add(listener)
    ensurePolling()
    return () => {
      subscribers.delete(listener)
      stopPollingIfIdle()
    }
  }, [])

  return { report: cachedReport, error: cachedError }
}
