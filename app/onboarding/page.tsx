import { localizedMetadata } from '@/lib/i18n/metadata'
import type { Metadata } from 'next'
import { OnboardingClient } from './onboarding-client'

const baseMetadata: Metadata = {
  title: 'השלמת הרשמה | BINO',
  robots: { index: false, follow: false },
}

export const generateMetadata = localizedMetadata(baseMetadata)

export default function OnboardingPage() {
  return <OnboardingClient />
}