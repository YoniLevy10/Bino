import { localizedMetadata } from '@/lib/i18n/metadata'
import type { Metadata } from 'next'

const baseMetadata: Metadata = {
  title: 'רישום דייר',
  description: 'רישום דייר לבניין דרך Bino.',
  robots: { index: false, follow: false },
  openGraph: {
    title: 'רישום דייר | Bino',
    description: 'טופס קצר לרישום דייר לבניין.',
  },
}

export const generateMetadata = localizedMetadata(baseMetadata)

export default function IntakeLayout({ children }: { children: React.ReactNode }) {
  return children
}
