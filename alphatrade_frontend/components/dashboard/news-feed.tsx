"use client"

import { useEffect, useState } from "react"
import { GlassCard, GlassCardHeader, GlassCardTitle } from "@/components/layout/glass-card"
import { ScrollArea } from "@/components/ui/scroll-area"
import { api, type Headline } from "@/lib/api"
import { motion } from "framer-motion"
import { cn } from "@/lib/utils"
import { Newspaper, TrendingUp, TrendingDown, Minus, Sparkles } from "lucide-react"

const sentimentConfig = {
  POSITIVE: {
    label: "Bullish",
    icon: TrendingUp,
    className: "bg-[rgba(16,185,129,0.2)] text-[#10B981] border-[rgba(16,185,129,0.3)]"
  },
  NEGATIVE: {
    label: "Bearish",
    icon: TrendingDown,
    className: "bg-[rgba(244,63,94,0.2)] text-[#F43F5E] border-[rgba(244,63,94,0.3)]"
  },
  NEUTRAL: {
    label: "Neutral",
    icon: Minus,
    className: "bg-[rgba(0,0,0,0.1)] text-muted-foreground border-[rgba(0,0,0,0.15)]"
  }
}

export function NewsFeed() {
  const [news, setNews] = useState<Headline[]>([])
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    const fetchNews = () => api.getNews(15).then(setNews).catch((e) => setError(String(e)))
    fetchNews()
    const interval = setInterval(fetchNews, 120_000)
    return () => clearInterval(interval)
  }, [])

  return (
    <GlassCard delay={4}>
      <GlassCardHeader>
        <div className="flex items-center gap-3">
          <motion.div
            animate={{ rotate: [0, -5, 5, 0] }}
            transition={{ duration: 4, repeat: Infinity, ease: "easeInOut" }}
            className="flex size-10 items-center justify-center rounded-xl bg-[rgba(255,107,0,0.2)] border border-[rgba(255,107,0,0.3)]"
          >
            <Newspaper className="size-5 text-[#FF6B00]" />
          </motion.div>
          <div>
            <GlassCardTitle>Market News</GlassCardTitle>
            <p className="text-sm text-muted-foreground">Real LLM-Scored Headlines</p>
          </div>
        </div>
        <motion.div
          whileHover={{ scale: 1.05 }}
          className="flex items-center gap-1.5 px-2.5 py-1 rounded-full glass-subtle"
        >
          <Sparkles className="size-3 text-[#FF6B00]" />
          <span className="text-xs text-muted-foreground">{news.length} headlines</span>
        </motion.div>
      </GlassCardHeader>

      {error && <p className="text-sm text-[#F43F5E]">Could not reach the backend: {error}</p>}

      <ScrollArea className="h-[340px] -mx-2 px-2">
        <div className="divide-y divide-[rgba(255,255,255,0.06)]">
          {news.map((item, i) => {
            const sentiment = sentimentConfig[item.sentiment]
            const SentimentIcon = sentiment.icon
            const confidence = item.sentiment === "POSITIVE" ? item.prob_positive
              : item.sentiment === "NEGATIVE" ? item.prob_negative
              : item.prob_neutral

            return (
              <motion.article
                key={`${item.date}-${i}`}
                initial={{ opacity: 0, x: -20 }}
                animate={{ opacity: 1, x: 0 }}
                transition={{ delay: 0.1 + i * 0.05, type: "spring", stiffness: 100 }}
                className="group flex items-start gap-3 py-3.5 px-2 -mx-2 rounded-lg hover:bg-white/[0.03] transition-colors"
              >
                <SentimentIcon className={cn("size-4 mt-0.5 shrink-0", sentiment.className.match(/text-\S+/)?.[0])} />
                <div className="min-w-0 flex-1">
                  <h4 className="text-sm font-medium leading-snug line-clamp-2">
                    {item.headline}
                  </h4>
                  <div className="flex items-center gap-2 mt-1 text-xs text-muted-foreground">
                    <span className={cn("font-medium", sentiment.className.match(/text-\S+/)?.[0])}>
                      {sentiment.label}
                    </span>
                    <span>&middot;</span>
                    <span>{(confidence * 100).toFixed(0)}% confidence</span>
                    <span>&middot;</span>
                    <span>{item.date}</span>
                  </div>
                </div>
              </motion.article>
            )
          })}
        </div>
      </ScrollArea>
    </GlassCard>
  )
}
