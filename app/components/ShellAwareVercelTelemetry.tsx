'use client'

import { useEffect, useState } from 'react'
import { Analytics } from '@vercel/analytics/next'
import { SpeedInsights } from '@vercel/speed-insights/next'
import { isBinoIosShell } from '@/lib/native-shell'

/**
 * Vercel Analytics / Speed Insights for browser + PWA only.
 * The iOS App Store shell strips third-party telemetry (Choice A — no ATT).
 */
export function ShellAwareVercelTelemetry() {
  const [enabled, setEnabled] = useState(false)

  useEffect(() => {
    if (process.env.NODE_ENV !== 'production') return
    if (isBinoIosShell()) return
    setEnabled(true)
  }, [])

  if (!enabled) return null

  return (
    <>
      <SpeedInsights />
      <Analytics />
    </>
  )
}
