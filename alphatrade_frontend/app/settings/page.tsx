"use client"

import { useState } from "react"
import { Navbar } from "@/components/layout/navbar"
import { GlassCard, GlassCardHeader, GlassCardTitle, AnimatedBackground } from "@/components/layout/glass-card"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Switch } from "@/components/ui/switch"
import { Slider } from "@/components/ui/slider"
import { Separator } from "@/components/ui/separator"
import { motion } from "framer-motion"
import { 
  Settings, 
  Wallet, 
  Bell, 
  Shield, 
  Key, 
  Save,
  Check,
  AlertTriangle
} from "lucide-react"

export default function SettingsPage() {
  const [saved, setSaved] = useState(false)
  const [riskTolerance, setRiskTolerance] = useState([50])
  const [notifications, setNotifications] = useState({
    trades: true,
    signals: true,
    news: false,
    alerts: true
  })
  
  const handleSave = () => {
    setSaved(true)
    setTimeout(() => setSaved(false), 2000)
  }
  
  const riskLevel = riskTolerance[0] < 33 ? "Conservative" : riskTolerance[0] < 66 ? "Moderate" : "Aggressive"
  const riskColor = riskTolerance[0] < 33 ? "text-alpha-success" : riskTolerance[0] < 66 ? "text-alpha-warning" : "text-alpha-danger"
  
  return (
    <div className="min-h-screen flex flex-col">
      <AnimatedBackground static />
      <Navbar />
      <main className="flex-1 pt-20 pb-8 px-4 md:px-6">
        <div className="mx-auto max-w-4xl space-y-6">
          {/* Header */}
          <motion.div
            initial={{ opacity: 0, y: -20 }}
            animate={{ opacity: 1, y: 0 }}
            className="flex items-center justify-between"
          >
            <div>
              <h1 className="text-2xl font-bold flex items-center gap-3">
                <div className="flex size-10 items-center justify-center rounded-xl bg-[rgba(255,107,0,0.2)] border border-[rgba(255,107,0,0.3)]">
                  <Settings className="size-5 text-[#FF6B00]" />
                </div>
                Settings
              </h1>
              <p className="text-muted-foreground">
                Manage your account preferences and configurations
              </p>
            </div>
            <Button onClick={handleSave} className="bg-[#FF6B00] hover:bg-[#FF6B00]/80 text-white">
              {saved ? (
                <>
                  <Check />
                  Saved
                </>
              ) : (
                <>
                  <Save />
                  Save Changes
                </>
              )}
            </Button>
          </motion.div>
          
          <div className="grid gap-6 md:grid-cols-2">
            {/* Wallet Configuration */}
            <GlassCard>
              <GlassCardHeader>
                <div className="flex items-center gap-3">
                  <div className="flex size-8 items-center justify-center rounded-lg bg-[rgba(255,107,0,0.2)] border border-[rgba(255,107,0,0.3)]">
                    <Wallet className="size-4 text-[#FF6B00]" />
                  </div>
                  <GlassCardTitle>Wallet Configuration</GlassCardTitle>
                </div>
              </GlassCardHeader>
              
              <div className="space-y-4">
                <div className="space-y-2">
                  <Label htmlFor="wallet">Connected Wallet</Label>
                  <Input
                    id="wallet"
                    value="0x7f9f...1385"
                    readOnly
                    className="font-mono bg-secondary/50"
                  />
                  <p className="text-xs text-muted-foreground">
                    Your wallet is securely connected
                  </p>
                </div>
                
                <Separator />
                
                <div className="flex items-center justify-between">
                  <div className="space-y-0.5">
                    <Label>Auto-sign Transactions</Label>
                    <p className="text-xs text-muted-foreground">
                      Sign approved trades automatically
                    </p>
                  </div>
                  <Switch />
                </div>
              </div>
            </GlassCard>
            
            {/* Risk Settings */}
            <GlassCard>
              <GlassCardHeader>
                <div className="flex items-center gap-3">
                  <div className="flex size-8 items-center justify-center rounded-lg bg-[rgba(255,107,0,0.2)] border border-[rgba(255,107,0,0.3)]">
                    <Shield className="size-4 text-[#FF6B00]" />
                  </div>
                  <GlassCardTitle>Risk Management</GlassCardTitle>
                </div>
              </GlassCardHeader>
              
              <div className="space-y-6">
                <div className="space-y-4">
                  <div className="flex items-center justify-between">
                    <Label>Risk Tolerance</Label>
                    <span className={`text-sm font-medium ${riskColor}`}>
                      {riskLevel}
                    </span>
                  </div>
                  <Slider
                    value={riskTolerance}
                    onValueChange={setRiskTolerance}
                    max={100}
                    step={1}
                  />
                  <div className="flex justify-between text-xs text-muted-foreground">
                    <span>Conservative</span>
                    <span>Moderate</span>
                    <span>Aggressive</span>
                  </div>
                </div>
                
                <Separator />
                
                <div className="space-y-2">
                  <Label htmlFor="maxTrade">Maximum Trade Size (PKR)</Label>
                  <Input
                    id="maxTrade"
                    type="number"
                    defaultValue="500000"
                    className="font-mono"
                  />
                </div>
                
                <div className="flex items-start gap-2 p-3 rounded-lg bg-alpha-warning/10 border border-alpha-warning/30">
                  <AlertTriangle className="size-4 text-alpha-warning shrink-0 mt-0.5" />
                  <p className="text-xs text-alpha-warning">
                    Higher risk tolerance may result in larger position sizes
                    and more frequent trading signals.
                  </p>
                </div>
              </div>
            </GlassCard>
            
            {/* Notifications */}
            <GlassCard>
              <GlassCardHeader>
                <div className="flex items-center gap-3">
                  <div className="flex size-8 items-center justify-center rounded-lg bg-[rgba(255,107,0,0.2)] border border-[rgba(255,107,0,0.3)]">
                    <Bell className="size-4 text-[#FF6B00]" />
                  </div>
                  <GlassCardTitle>Notifications</GlassCardTitle>
                </div>
              </GlassCardHeader>
              
              <div className="space-y-4">
                {[
                  { key: "trades", label: "Trade Executions", desc: "Get notified when trades are executed" },
                  { key: "signals", label: "AI Signals", desc: "Receive BUY/SELL/HOLD recommendations" },
                  { key: "news", label: "Market News", desc: "Breaking news affecting your portfolio" },
                  { key: "alerts", label: "Price Alerts", desc: "Significant price movements" }
                ].map((item) => (
                  <div key={item.key} className="flex items-center justify-between">
                    <div className="space-y-0.5">
                      <Label>{item.label}</Label>
                      <p className="text-xs text-muted-foreground">{item.desc}</p>
                    </div>
                    <Switch 
                      checked={notifications[item.key as keyof typeof notifications]}
                      onCheckedChange={(checked) => 
                        setNotifications(prev => ({ ...prev, [item.key]: checked }))
                      }
                    />
                  </div>
                ))}
              </div>
            </GlassCard>
            
            {/* API Keys */}
            <GlassCard>
              <GlassCardHeader>
                <div className="flex items-center gap-3">
                  <div className="flex size-8 items-center justify-center rounded-lg bg-[rgba(255,107,0,0.2)] border border-[rgba(255,107,0,0.3)]">
                    <Key className="size-4 text-[#FF6B00]" />
                  </div>
                  <GlassCardTitle>API Configuration</GlassCardTitle>
                </div>
              </GlassCardHeader>
              
              <div className="space-y-4">
                <div className="space-y-2">
                  <Label htmlFor="tiingo">Tiingo API Key</Label>
                  <Input
                    id="tiingo"
                    type="password"
                    placeholder="Enter your Tiingo API key"
                    className="font-mono"
                  />
                </div>
                
                <div className="space-y-2">
                  <Label htmlFor="polygon">Polygon.io API Key</Label>
                  <Input
                    id="polygon"
                    type="password"
                    placeholder="Enter your Polygon.io API key"
                    className="font-mono"
                  />
                </div>
                
                <p className="text-xs text-muted-foreground">
                  API keys are encrypted and stored securely. They are used to
                  fetch real-time market data for analysis.
                </p>
              </div>
            </GlassCard>
          </div>
        </div>
      </main>
    </div>
  )
}
