'use client'

import { useSyncExternalStore, type CSSProperties, type ReactNode } from 'react'
import { isBinoIosShell } from '@/lib/native-shell'

const noop = () => () => {}

const isLegalPath = (path: string) => /^(\/(en|fr|es|ru))?\/(terms|privacy|contact|vaad-pay)\/?$/.test(path)

/** Inside the iOS app, legal pages lead back to where the user came from. */
export function AppBackLink({ children, style }: { children: ReactNode; style: CSSProperties }) {
  const inApp = useSyncExternalStore(noop, isBinoIosShell, () => false)
  if (!inApp) return <>{children}</>

  const back = () => {
    const nav = (window as unknown as { navigation?: { currentEntry?: { index: number }; entries?: () => { url: string | null }[] } }).navigation
    const entries = nav?.entries?.() ?? []
    const current = nav?.currentEntry?.index ?? -1
    for (let i = current - 1; i >= 0; i--) {
      const url = entries[i]?.url
      if (url && !isLegalPath(new URL(url).pathname)) {
        window.history.go(i - current)
        return
      }
    }
    if (!entries.length && window.history.length > 1) window.history.back()
    else window.location.assign('/dashboard')
  }

  return (
    <button type="button" onClick={back} style={{ ...style, border: 0, background: 'none', padding: '8px 0', font: 'inherit', fontWeight: 600, cursor: 'pointer' }}>
      ← חזרה
    </button>
  )
}
