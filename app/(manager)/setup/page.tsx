import type { Metadata } from 'next'
import { FirstBuildingSetupClient } from './setup-client'

export const metadata: Metadata = {
  title: 'בניין ראשון | BINO',
  robots: { index: false, follow: false },
}

export default function SetupPage() {
  return <FirstBuildingSetupClient />
}
