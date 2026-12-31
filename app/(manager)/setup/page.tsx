import { localizedMetadata } from '@/lib/i18n/metadata'
import type { Metadata } from 'next'
import { FirstBuildingSetupClient } from './setup-client'

const baseMetadata: Metadata = {
  title: 'בניין ראשון | BINO',
  robots: { index: false, follow: false },
}

export const generateMetadata = localizedMetadata(baseMetadata)

export default function SetupPage() {
  return <FirstBuildingSetupClient />
}
