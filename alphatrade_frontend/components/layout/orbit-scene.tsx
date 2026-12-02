"use client"

import { useRef } from "react"
import { motion, useInView } from "framer-motion"

const RING_COUNT = 4
const SPOKE_COUNT = 12
const NODE_COUNT = 12

// Deterministic pseudo-random node placement (stable across server/client
// renders - Math.random() here would cause a hydration mismatch).
function seededNodes(count: number) {
  const nodes: { ring: number; angle: number; delay: number; duration: number }[] = []
  let seed = 7
  const rand = () => {
    seed = (seed * 9301 + 49297) % 233280
    return seed / 233280
  }
  for (let i = 0; i < count; i++) {
    nodes.push({
      ring: Math.floor(rand() * RING_COUNT),
      angle: rand() * 360,
      delay: rand() * 3,
      duration: 1.8 + rand() * 2.2,
    })
  }
  return nodes
}

const NODES = seededNodes(NODE_COUNT)
const RING_BASE = 300
const RING_STEP = 190
const RING_THICKNESS = 10

const dropEase: [number, number, number, number] = [0.16, 1, 0.3, 1]

/**
 * A genuine animated 3D structure: a tilted disc (real CSS perspective +
 * rotateX, not a flat ellipse fake) carrying thick concentric rings,
 * radial spokes, and glowing pulsing nodes - each piece drops in from
 * above and assembles into place on load, then the whole disc slowly
 * spins in place. Purely the background visual - no floating cards.
 */
export function OrbitScene() {
  // Stop running the rotation/pulse animations entirely once the hero
  // scrolls out of view - otherwise Framer Motion keeps ticking rAF loops
  // (and the browser keeps compositing box-shadows/transforms) for a
  // scene the user can no longer see, which is exactly what was making
  // scrolling feel janky.
  const containerRef = useRef<HTMLDivElement>(null)
  const isInView = useInView(containerRef, { margin: "200px" })

  return (
    <div ref={containerRef} className="absolute inset-0 overflow-hidden pointer-events-none" aria-hidden="true">
      {/* Faint technical grid */}
      <div
        className="absolute inset-0 opacity-[0.07]"
        style={{
          backgroundImage:
            "linear-gradient(rgba(255,255,255,0.5) 1px, transparent 1px), linear-gradient(90deg, rgba(255,255,255,0.5) 1px, transparent 1px)",
          backgroundSize: "48px 48px",
        }}
      />

      {/* Faint organic "circuit topology" lines, flat, far background */}
      <svg className="absolute inset-0 w-full h-full opacity-[0.08]" preserveAspectRatio="xMidYMid slice">
        <path d="M-50,420 C200,380 350,460 520,400 S800,320 1100,400 1400,460 1600,420" stroke="#FF6B00" strokeWidth="1" fill="none" />
        <path d="M-50,520 C250,480 400,560 650,500 S900,440 1200,520 1500,560 1700,520" stroke="#FFFFFF" strokeWidth="1" fill="none" />
        <path d="M-50,320 C180,280 420,340 600,300 S950,260 1250,320 1500,340 1700,320" stroke="#FFFFFF" strokeWidth="1" fill="none" />
      </svg>

      {/* The 3D disc: real perspective + rotateX tilt + scaleX stretch for
          a wide, horizontal ring - near/far edges foreshorten naturally
          via perspective instead of a hand-faked flat ellipse. */}
      <div
        className="absolute left-1/2 top-[66%] -translate-x-1/2 -translate-y-1/2"
        style={{ width: "1600px", height: "1600px", perspective: "1400px" }}
      >
        {/* Fixed tilt - the "viewed from above at an angle" perspective */}
        <div className="absolute inset-0" style={{ transform: "rotateX(78deg) scaleX(1.3)", transformStyle: "preserve-3d" }}>
          {/* Spins independently within the tilted space, once assembled */}
          <motion.div
            className="absolute inset-0"
            style={{ transformStyle: "preserve-3d" }}
            animate={isInView ? { rotateZ: 360 } : {}}
            transition={{ duration: 70, repeat: Infinity, ease: "linear", delay: 1.8 }}
          >
            {/* Rings drop in from above, outer ring first, then assemble inward */}
            {Array.from({ length: RING_COUNT }).map((_, i) => {
              const size = RING_BASE + i * RING_STEP
              return (
                <motion.div
                  key={i}
                  className="absolute left-1/2 top-1/2 rounded-full"
                  initial={{ y: -900, opacity: 0 }}
                  animate={{ y: 0, opacity: 1 }}
                  transition={{ duration: 0.9, delay: (RING_COUNT - 1 - i) * 0.15, ease: dropEase }}
                  style={{
                    width: size,
                    height: size,
                    marginLeft: -size / 2,
                    marginTop: -size / 2,
                    border: `${RING_THICKNESS}px solid rgba(255,107,0,${0.55 - i * 0.08})`,
                    borderTopColor: `rgba(255,160,80,${0.75 - i * 0.08})`,
                    borderLeftColor: `rgba(255,160,80,${0.65 - i * 0.08})`,
                    boxShadow: i === RING_COUNT - 1 ? "0 0 70px rgba(255,107,0,0.25)" : undefined,
                  }}
                />
              )
            })}

            {/* Radial spokes assemble after the rings */}
            {Array.from({ length: SPOKE_COUNT }).map((_, i) => {
              const angle = (360 / SPOKE_COUNT) * i
              const maxRadius = (RING_BASE + (RING_COUNT - 1) * RING_STEP) / 2
              return (
                <motion.div
                  key={i}
                  className="absolute left-1/2 top-1/2 origin-left"
                  initial={{ y: -900, opacity: 0 }}
                  animate={{ y: 0, opacity: 1 }}
                  transition={{ duration: 0.7, delay: 0.7 + i * 0.03, ease: dropEase }}
                  style={{
                    width: maxRadius,
                    height: 2,
                    background: "linear-gradient(90deg, rgba(255,107,0,0.5), transparent)",
                    transform: `rotate(${angle}deg)`,
                  }}
                />
              )
            })}

            {/* Nodes land last, snapping onto the now-assembled rings */}
            {NODES.map((n, i) => {
              const size = RING_BASE + n.ring * RING_STEP
              const radius = size / 2
              return (
                <motion.div
                  key={i}
                  className="absolute left-1/2 top-1/2 size-3"
                  initial={{ y: -900, opacity: 0 }}
                  animate={{ y: 0, opacity: 1 }}
                  transition={{ duration: 0.6, delay: 1.1 + i * 0.03, ease: dropEase }}
                  style={{ transform: `rotate(${n.angle}deg) translateX(${radius}px)` }}
                >
                  <div
                    className="size-full rounded-full bg-[#FF6B00] orbit-node-pulse"
                    style={{
                      boxShadow: "0 0 16px 4px rgba(255,107,0,1)",
                      animationDuration: `${n.duration}s`,
                      animationDelay: `${1.1 + i * 0.03 + 0.6 + n.delay}s`,
                      animationPlayState: isInView ? "running" : "paused",
                    }}
                  />
                </motion.div>
              )
            })}

            {/* Center glow - lands first, the "anchor" the rest assembles onto */}
            <motion.div
              className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 size-4 rounded-full bg-[#FF6B00]"
              initial={{ y: -900, opacity: 0 }}
              animate={{ y: 0, opacity: 1 }}
              transition={{ duration: 0.8, delay: 0, ease: dropEase }}
              style={{ boxShadow: "0 0 50px 15px rgba(255,107,0,0.45)" }}
            />
          </motion.div>
        </div>
      </div>
    </div>
  )
}
