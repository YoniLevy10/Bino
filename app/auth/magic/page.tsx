import type { Metadata } from 'next'
import { Suspense } from 'react'
import { MagicLinkClient } from './magic-client'

export const metadata: Metadata = {
  title: 'כניסה | BINO',
  robots: { index: false, follow: false },
}

export default function MagicLinkPage() {
  return (
    <Suspense fallback={<p dir="rtl">מכניסים אתכם…</p>}>
      <MagicLinkClient />
    </Suspense>
  )
}
