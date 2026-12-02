"use client"

import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { cn } from "@/lib/utils"
import {
  MousePointer2,
  Minus,
  Slash,
  Trash2,
  List,
  X,
  Waypoints,
  Layers,
  Square,
  MoveRight,
  SeparatorVertical,
  Ruler,
  type LucideIcon,
} from "lucide-react"

export type DrawingTool = "cursor" | "horizontal" | "vertical" | "trendline" | "fibonacci"

export type DrawColor = "red" | "green"

export const DRAW_COLOR_HEX: Record<DrawColor, string> = {
  red: "#F43F5E",
  green: "#10B981",
}

export interface Drawing {
  id: string
  type: "horizontal" | "vertical" | "trendline" | "fibonacci"
  label: string
}

interface ToolDef {
  id: DrawingTool
  icon: LucideIcon
  label: string
}

const availableTools: ToolDef[] = [
  { id: "cursor", icon: MousePointer2, label: "Cursor" },
  { id: "horizontal", icon: Minus, label: "Horizontal line (support/resistance)" },
  { id: "vertical", icon: SeparatorVertical, label: "Vertical line" },
  { id: "trendline", icon: Slash, label: "Trendline (diagonal)" },
  { id: "fibonacci", icon: Waypoints, label: "Fibonacci retracement" },
]

const comingSoonTools: { icon: LucideIcon; label: string }[] = [
  { icon: Layers, label: "Channel" },
  { icon: Square, label: "Rectangle" },
  { icon: MoveRight, label: "Ray" },
  { icon: Ruler, label: "Measure" },
]

function ToolButton({
  icon: Icon,
  label,
  active,
  disabled,
  onClick,
}: {
  icon: LucideIcon
  label: string
  active?: boolean
  disabled?: boolean
  onClick?: () => void
}) {
  return (
    <button
      type="button"
      title={disabled ? `${label} (coming soon)` : label}
      disabled={disabled}
      onClick={onClick}
      className={cn(
        "flex size-9 items-center justify-center rounded-lg transition-colors",
        disabled
          ? "text-muted-foreground/30 cursor-not-allowed"
          : active
            ? "bg-[#FF6B00] text-[#1A1A1A]"
            : "text-muted-foreground hover:text-white hover:bg-[rgba(255,255,255,0.06)]"
      )}
    >
      <Icon className="size-4" />
    </button>
  )
}

export function ChartToolsSidebar({
  activeTool,
  onToolChange,
  drawColor,
  onColorChange,
  drawings,
  onRemoveDrawing,
  onSelectDrawing,
  onClearAll,
}: {
  activeTool: DrawingTool
  onToolChange: (tool: DrawingTool) => void
  drawColor: DrawColor
  onColorChange: (color: DrawColor) => void
  drawings: Drawing[]
  onRemoveDrawing: (id: string) => void
  onSelectDrawing?: (id: string) => void
  onClearAll: () => void
}) {
  return (
    <div className="flex flex-col items-center gap-1 py-2 px-1.5 rounded-xl glass-subtle shrink-0">
      {availableTools.map((tool) => (
        <ToolButton
          key={tool.id}
          icon={tool.icon}
          label={tool.label}
          active={activeTool === tool.id}
          onClick={() => onToolChange(tool.id)}
        />
      ))}

      <div className="w-full h-px bg-[rgba(255,255,255,0.08)] my-1" />

      <div className="flex items-center gap-1.5 py-1">
        {(["green", "red"] as DrawColor[]).map((color) => (
          <button
            key={color}
            type="button"
            title={`Draw in ${color}`}
            onClick={() => onColorChange(color)}
            className={cn(
              "size-4 rounded-full transition-transform",
              drawColor === color ? "ring-2 ring-offset-2 ring-offset-[#141414] ring-white scale-110" : "opacity-60 hover:opacity-100"
            )}
            style={{ backgroundColor: DRAW_COLOR_HEX[color] }}
          />
        ))}
      </div>

      <div className="w-full h-px bg-[rgba(255,255,255,0.08)] my-1" />

      {comingSoonTools.map((tool) => (
        <ToolButton key={tool.label} icon={tool.icon} label={tool.label} disabled />
      ))}

      <div className="w-full h-px bg-[rgba(255,255,255,0.08)] my-1" />

      <Popover>
        <PopoverTrigger asChild>
          <button
            type="button"
            title="Your drawings"
            className="relative flex size-9 items-center justify-center rounded-lg text-muted-foreground hover:text-white hover:bg-[rgba(255,255,255,0.06)] transition-colors"
          >
            <List className="size-4" />
            {drawings.length > 0 && (
              <span className="absolute -top-1 -right-1 flex size-4 items-center justify-center rounded-full bg-[#FF6B00] text-[9px] font-bold text-[#1A1A1A]">
                {drawings.length}
              </span>
            )}
          </button>
        </PopoverTrigger>
        <PopoverContent side="right" align="start" className="w-56 bg-[#141414] border-[#2A2A2A] text-sm p-2">
          <p className="text-xs font-semibold text-muted-foreground mb-2 px-1 uppercase">Your drawings</p>
          {drawings.length === 0 ? (
            <p className="text-xs text-muted-foreground px-1 py-2">
              Nothing drawn yet. Pick a tool and click the chart.
            </p>
          ) : (
            <div className="space-y-1 max-h-48 overflow-y-auto">
              {drawings.map((d) => (
                <div
                  key={d.id}
                  className="flex items-center justify-between gap-2 px-2 py-1.5 rounded-md hover:bg-[rgba(255,255,255,0.06)]"
                >
                  <span
                    className={cn(
                      "text-xs text-white truncate",
                      d.type === "trendline" && onSelectDrawing && "cursor-pointer hover:underline"
                    )}
                    onClick={() => d.type === "trendline" && onSelectDrawing?.(d.id)}
                    title={d.type === "trendline" ? "Click to reopen the summary card" : undefined}
                  >
                    {d.type === "horizontal" ? "Line @ " : d.type === "vertical" ? "Vert @ " : d.type === "trendline" ? "Trend " : "Fib "}
                    {d.label}
                  </span>
                  <button
                    type="button"
                    onClick={() => onRemoveDrawing(d.id)}
                    className="text-muted-foreground hover:text-[#F43F5E] shrink-0"
                  >
                    <X className="size-3.5" />
                  </button>
                </div>
              ))}
            </div>
          )}
        </PopoverContent>
      </Popover>

      <ToolButton
        icon={Trash2}
        label="Clear all drawings"
        disabled={drawings.length === 0}
        onClick={onClearAll}
      />
    </div>
  )
}
