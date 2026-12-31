import { PageLanguageBar } from '@/app/components/LanguageSwitcher'
import { localizedMetadata } from '@/lib/i18n/metadata'
import type { Metadata, Viewport } from 'next'
import './superadmin.css'

export const viewport: Viewport = {
  themeColor: '#0066FF',
  width: 'device-width',
  initialScale: 1,
  maximumScale: 1,
  viewportFit: 'cover',
}

const baseMetadata: Metadata = {
  title: 'Super Admin — Bino',
  description: 'ניהול לקוחות, חבילות, מכסות ותוספים',
  applicationName: 'Bino Super Admin',
  manifest: '/manifest.superadmin.json',
  appleWebApp: {
    capable: true,
    statusBarStyle: 'default',
    title: 'Super Admin',
  },
  other: {
    'apple-mobile-web-app-capable': 'yes',
    'apple-mobile-web-app-title': 'Super Admin',
    'mobile-web-app-capable': 'yes',
  },
}

export const generateMetadata = localizedMetadata(baseMetadata)

export default function SuperadminLayout({ children }: { children: React.ReactNode }) {
  return <div className="sa-root">
      <PageLanguageBar />
      {children}
    </div>
}
