import { localizedMetadata } from '@/lib/i18n/metadata'
import type { Metadata } from 'next'
import { ResidentShell } from '@/app/components/resident/ResidentShell'

const baseMetadata: Metadata = {
  title: 'אזור הדיירים',
  description: 'כניסה לאזור האישי של דיירי הבניין ב-Bino.',
  robots: { index: false, follow: false, nocache: true },
  openGraph: {
    title: 'אזור הדיירים | Bino',
    description: 'כניסה לאזור האישי של דיירי הבניין.',
  },
}

export const generateMetadata = localizedMetadata(baseMetadata)

export default function ResidentLayout({ children }: { children: React.ReactNode }) {
  return <ResidentShell>{children}</ResidentShell>
}
