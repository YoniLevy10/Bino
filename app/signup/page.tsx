import type { Metadata } from 'next'
import { MarketingAnalytics } from '@/app/components/marketing/MarketingAnalytics'
import { SignupClient } from './signup-client'

export const metadata: Metadata = {
  title: 'הרשמה | BINO',
  description: 'פתיחת חשבון BINO לחברות ניהול וועדי בתים',
  robots: { index: true, follow: true },
}

export default function SignupPage() {
  return (
    <>
      <MarketingAnalytics pagePath="/signup" />
      <SignupClient />
    </>
  )
}