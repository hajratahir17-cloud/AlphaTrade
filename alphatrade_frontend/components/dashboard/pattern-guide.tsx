"use client"

import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog"
import { BookOpen, TrendingUp, TrendingDown } from "lucide-react"
import { cn } from "@/lib/utils"

interface GlossaryEntry {
  name: string
  meaning: string
  direction: "bullish" | "bearish" | "both"
}

const GLOSSARY: GlossaryEntry[] = [
  {
    name: "Hammer",
    meaning: "Small body with a long lower wick after a downtrend - buyers stepped in and pushed price back up before the close.",
    direction: "bullish",
  },
  {
    name: "Hangingman",
    meaning: "Same shape as a Hammer, but shows up after an uptrend instead - a warning that buyers are starting to lose control.",
    direction: "bearish",
  },
  {
    name: "Invertedhammer",
    meaning: "Small body with a long upper wick after a downtrend - buyers tried to push price up and nearly held it.",
    direction: "bullish",
  },
  {
    name: "Shootingstar",
    meaning: "Small body with a long upper wick after an uptrend - sellers rejected the higher price and pushed it back down.",
    direction: "bearish",
  },
  {
    name: "Engulfing",
    meaning: "A candle's body completely swallows the prior candle's body - a strong, decisive shift in who's in control.",
    direction: "both",
  },
  {
    name: "Morningstar",
    meaning: "Three candles: a big drop, a small indecisive candle, then a big rally - a classic bottoming pattern.",
    direction: "bullish",
  },
  {
    name: "Eveningstar",
    meaning: "The mirror of Morning Star: a rally, a small indecisive candle, then a big drop - a classic topping pattern.",
    direction: "bearish",
  },
  {
    name: "Morningdojistar",
    meaning: "Like Morning Star, but the middle candle is a Doji (open ≈ close) - even more hesitation before the reversal up.",
    direction: "bullish",
  },
  {
    name: "Eveningdojistar",
    meaning: "Like Evening Star, but the middle candle is a Doji - even more hesitation before the reversal down.",
    direction: "bearish",
  },
  {
    name: "3Whitesoldiers",
    meaning: "Three strong consecutive up candles - sustained buying pressure, usually a continuation signal.",
    direction: "bullish",
  },
  {
    name: "3Blackcrows",
    meaning: "Three strong consecutive down candles - sustained selling pressure, usually a continuation signal.",
    direction: "bearish",
  },
  {
    name: "Darkcloudcover",
    meaning: "An up candle followed by a down candle that closes deep into the first candle's body - a reversal warning.",
    direction: "bearish",
  },
  {
    name: "Piercing",
    meaning: "A down candle followed by an up candle that closes deep into the first candle's body - the bullish mirror of Dark Cloud Cover.",
    direction: "bullish",
  },
  {
    name: "Harami",
    meaning: "A small candle sitting entirely inside the previous, larger candle's body - the trend is losing steam.",
    direction: "both",
  },
  {
    name: "Haramicross",
    meaning: "Like Harami, but the inside candle is a Doji - an even stronger sign the trend is stalling.",
    direction: "both",
  },
  {
    name: "Marubozu",
    meaning: "A candle with little to no wicks - one side controlled the entire session with no pushback.",
    direction: "both",
  },
  {
    name: "3Outside",
    meaning: "An Engulfing pattern confirmed by a third candle continuing the same direction - adds confidence to the reversal.",
    direction: "both",
  },
  {
    name: "3Inside",
    meaning: "A Harami pattern confirmed by a third candle continuing the same direction - adds confidence the trend is turning.",
    direction: "both",
  },
]

export function PatternGuide() {
  return (
    <Dialog>
      <DialogTrigger asChild>
        <button className="flex items-center justify-center size-9 rounded-full glass-subtle text-muted-foreground hover:text-white transition-colors">
          <BookOpen className="size-4" />
        </button>
      </DialogTrigger>
      <DialogContent className="bg-[#141414] border-[#2A2A2A] max-w-lg max-h-[80vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <BookOpen className="size-4 text-[#FF6B00]" />
            How to read this chart
          </DialogTitle>
        </DialogHeader>

        <div className="space-y-5 text-sm">
          <div>
            <p className="text-xs font-semibold text-muted-foreground uppercase mb-2">Candle basics</p>
            <div className="flex items-center gap-4 p-3 rounded-lg bg-[#1A1A1A] border border-[#2A2A2A]">
              <svg width="40" height="80" viewBox="0 0 40 80">
                <line x1="20" y1="4" x2="20" y2="76" stroke="#10B981" strokeWidth="2" />
                <rect x="10" y="24" width="20" height="32" fill="#10B981" />
              </svg>
              <p className="text-muted-foreground">
                Each candle has a <span className="text-white">body</span> (the thick part - the range between open and close)
                and a <span className="text-white">wick</span> (the thin line - the full high/low range traded).
                <span className="text-[#10B981]"> Green</span> means it closed higher than it opened;
                <span className="text-[#F43F5E]"> red</span> means it closed lower.
              </p>
            </div>
          </div>

          <div>
            <p className="text-xs font-semibold text-muted-foreground uppercase mb-2">Using the chart</p>
            <ol className="list-decimal list-inside space-y-1 text-muted-foreground">
              <li>Patterns are auto-detected and marked with a small arrow on the candle where they occur.</li>
              <li><span className="text-[#10B981]">Green arrow up</span> = bullish pattern, <span className="text-[#F43F5E]">red arrow down</span> = bearish pattern.</li>
              <li>Hover any marked candle to see the pattern's name and its real historical follow-through rate.</li>
              <li>Use the toolbar on the left to draw your own lines (horizontal, trendline, Fibonacci) if you want to mark levels yourself.</li>
            </ol>
          </div>

          <div>
            <p className="text-xs font-semibold text-muted-foreground uppercase mb-2">Pattern glossary</p>
            <div className="space-y-2">
              {GLOSSARY.map((g) => (
                <div key={g.name} className="p-2.5 rounded-lg bg-[#1A1A1A] border border-[#2A2A2A]">
                  <div className="flex items-center gap-1.5 mb-1">
                    {g.direction !== "bearish" && <TrendingUp className={cn("size-3.5", g.direction === "bullish" ? "text-[#10B981]" : "text-muted-foreground")} />}
                    {g.direction !== "bullish" && <TrendingDown className={cn("size-3.5", g.direction === "bearish" ? "text-[#F43F5E]" : "text-muted-foreground")} />}
                    <span className="font-semibold text-white">{g.name}</span>
                  </div>
                  <p className="text-xs text-muted-foreground">{g.meaning}</p>
                </div>
              ))}
            </div>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  )
}
