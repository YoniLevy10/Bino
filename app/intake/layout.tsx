import type { Metadata } from 'next'

export const metadata: Metadata = {
  title: 'רישום דייר',
  description: 'רישום דייר לבניין דרך Bino.',
  robots: { index: false, follow: false },
  openGraph: {
    title: 'רישום דייר | Bino',
    description: 'טופס קצר לרישום דייר לבניין.',
  },
}

export default function IntakeLayout({ children }: { children: React.ReactNode }) {
  return children
}
