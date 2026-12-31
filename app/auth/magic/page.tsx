import { localizedMetadata } from '@/lib/i18n/metadata'
import type { Metadata } from 'next'
import { Suspense } from 'react'
import { MagicLinkClient } from './magic-client'

const baseMetadata: Metadata = {
  title: 'כניסה | BINO',
  robots: { index: false, follow: false },
}

export const generateMetadata = localizedMetadata(baseMetadata)

export default function MagicLinkPage() {
  return (
    <Suspense fallback={<p dir="rtl">מכניסים אתכם…</p>}>
      <MagicLinkClient />
    </Suspense>
  )
}
