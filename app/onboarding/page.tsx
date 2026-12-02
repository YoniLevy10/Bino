import type { Metadata } from 'next'
import { OnboardingClient } from './onboarding-client'

export const metadata: Metadata = {
  title: 'השלמת הרשמה | BINO',
  robots: { index: false, follow: false },
}

export default function OnboardingPage() {
  return <OnboardingClient />
}