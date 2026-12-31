import { localizedMetadata } from '@/lib/i18n/metadata'
import type { Metadata } from 'next'
import { MarketingAnalytics } from '@/app/components/marketing/MarketingAnalytics'
import { SignupClient } from './signup-client'

const baseMetadata: Metadata = {
  title: 'הרשמה | BINO',
  description: 'פתיחת חשבון BINO לחברות ניהול וועדי בתים',
  robots: { index: true, follow: true },
}

export const generateMetadata = localizedMetadata(baseMetadata)

export default function SignupPage() {
  return (
    <>
      <MarketingAnalytics pagePath="/signup" />
      <SignupClient />
    </>
  )
}