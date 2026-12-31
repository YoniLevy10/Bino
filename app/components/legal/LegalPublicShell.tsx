import type { AppLocale } from '@/lib/i18n/locales'
import { marketingHref } from '@/lib/marketing/marketing-routes'
import Link from 'next/link'
import type { CSSProperties, ReactNode } from 'react'
import { getLegalSiteConfig, type LegalSiteConfig } from '@/lib/legal-site-config'
import { AppBackLink } from './AppBackLink'
import { LanguageSwitcher } from '@/app/components/LanguageSwitcher'

const shellStyle: CSSProperties = {
  minHeight: '100vh',
  padding: '32px 24px 48px',
  maxWidth: '720px',
  margin: '0 auto',
  fontFamily: 'var(--font-heebo), var(--font-noto), Heebo, system-ui, sans-serif',
  lineHeight: 1.65,
  textAlign: 'start',
  color: '#0f172a',
  background: '#fff',
}

const navStyle: CSSProperties = {
  marginBottom: 24,
  fontSize: 14,
  display: 'flex',
  flexWrap: 'wrap',
  gap: 12,
  alignItems: 'center',
}

const linkStyle: CSSProperties = {
  color: '#007AFF',
  fontWeight: 600,
  textDecoration: 'underline',
}

/** Shared chrome for public legal / Grow-audit pages. */
export function LegalPublicShell({
  children,
  backHref = '/vaad-pay',
  backLabel = '← חזרה לעמוד השירות',
  merchant,
  serviceHref = '/vaad-pay',
  contactHref,
  locale = 'he',
}: {
  children: ReactNode
  backHref?: string
  backLabel?: string
  /** When set (per-tenant Grow page), footer/nav use this merchant — not platform LEGAL_*. */
  merchant?: LegalSiteConfig
  serviceHref?: string
  contactHref?: string
  locale?: AppLocale
}) {
  const cfg = merchant ?? getLegalSiteConfig()
  const links = (
    <>
          <Link href={backHref} prefetch={false} style={linkStyle}>
            {backLabel}
          </Link>
          <Link href={serviceHref} prefetch={false} style={linkStyle}>
            שירות תשלומים
          </Link>
    </>
  )
  return (
    <main style={shellStyle}>
      <nav style={navStyle}>
        {merchant ? (
          links
        ) : (
          <AppBackLink style={linkStyle}>{links}</AppBackLink>
        )}
        <Link href={marketingHref(locale, '/terms')} prefetch={false} style={linkStyle}>
          תקנון
        </Link>
        <Link href={marketingHref(locale, '/privacy')} prefetch={false} style={linkStyle}>
          פרטיות
        </Link>
        <Link href={contactHref ?? marketingHref(locale, '/contact')} prefetch={false} style={linkStyle}>
          יצירת קשר
        </Link>
        <LanguageSwitcher compact />
      </nav>
      {children}
      <footer
        style={{
          marginTop: 40,
          paddingTop: 16,
          borderTop: '1px solid #e2e8f0',
          fontSize: 13,
          color: '#64748b',
        }}
      >
        {cfg.businessName}
        {merchant?.phoneDisplay ? ` · ${merchant.phoneDisplay}` : ''}
        {merchant?.address ? ` · ${merchant.address}` : ''}
      </footer>
    </main>
  )
}

/** @deprecated Prefer MarkdownProse for public legal pages. */
export const legalProseStyle: CSSProperties = {
  whiteSpace: 'pre-wrap' as const,
  fontSize: 15,
}
