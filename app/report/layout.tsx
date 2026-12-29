import type { Metadata } from 'next'

export const metadata: Metadata = {
  title: 'דיווח תקלה',
  description: 'דיווח תקלה לבניין דרך Bino. בלי אפליקציה.',
  robots: { index: false, follow: false },
  openGraph: {
    title: 'דיווח תקלה | Bino',
    description: 'פתחו את הקישור, תארו מה קרה ושלחו. בלי אפליקציה.',
  },
}

export default function ReportLayout({ children }: { children: React.ReactNode }) {
  return children
}
