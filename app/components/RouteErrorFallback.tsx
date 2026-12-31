'use client'

import type { CSSProperties } from 'react'
import { theme } from '@/app/components/ui/theme'
import { readClientLocale } from '@/lib/i18n/client-locale'
import { dirForLocale } from '@/lib/i18n/locales'
import { translate } from '@/lib/i18n/messages'

type Props = {
  title?: string
  message?: string
  onRetry?: () => void
  showDashboardLink?: boolean
  /** global-error cannot use next/link reliably — use <a> */
  linkAsAnchor?: boolean
}

/**
 * Shared Hebrew error UI for App Router error boundaries.
 * No stack traces, no technical dumps.
 */
export function RouteErrorFallback({
  title,
  message,
  onRetry,
  showDashboardLink = true,
  linkAsAnchor = false,
}: Props) {
  const locale = readClientLocale()
  const dir = dirForLocale(locale)
  const resolvedTitle = title ?? translate(locale, 'chrome.errorTitle')
  const resolvedMessage = message ?? translate(locale, 'chrome.errorBody')
  return (
    <main dir={dir} style={shellStyle} role="alert">
      <div style={{ ...cardStyle, textAlign: dir === 'rtl' ? 'right' : 'left' }}>
        <p style={brandStyle}>BINO</p>
        <h1 style={titleStyle}>{resolvedTitle}</h1>
        <p style={msgStyle}>{resolvedMessage}</p>
        <div style={actionsStyle}>
          {onRetry ? (
            <button type="button" onClick={onRetry} style={primaryBtnStyle}>
              {translate(locale, 'chrome.errorRetry')}
            </button>
          ) : null}
          {showDashboardLink ? (
            linkAsAnchor ? (
              <a href="/dashboard" style={secondaryBtnStyle}>
                {translate(locale, 'chrome.errorDashboard')}
              </a>
            ) : (
              // eslint-disable-next-line @next/next/no-html-link-for-pages -- works inside error.tsx without Link context
              <a href="/dashboard" style={secondaryBtnStyle}>
                {translate(locale, 'chrome.errorDashboard')}
              </a>
            )
          ) : null}
        </div>
      </div>
    </main>
  )
}

const shellStyle: CSSProperties = {
  minHeight: '100vh',
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'center',
  padding: 24,
  background: theme.colors.background,
  fontFamily:
    'system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif',
}

const cardStyle: CSSProperties = {
  width: '100%',
  maxWidth: 420,
  background: theme.colors.surface,
  borderRadius: theme.radius.lg,
  border: `1px solid ${theme.colors.border}`,
  padding: '28px 24px',
  textAlign: 'right',
  boxShadow: '0 8px 30px rgba(26, 26, 46, 0.06)',
}

const brandStyle: CSSProperties = {
  margin: 0,
  fontSize: 13,
  fontWeight: 700,
  letterSpacing: '0.04em',
  color: theme.colors.primary,
}

const titleStyle: CSSProperties = {
  margin: '10px 0 8px',
  fontSize: 22,
  fontWeight: 700,
  color: theme.colors.textPrimary,
}

const msgStyle: CSSProperties = {
  margin: '0 0 20px',
  fontSize: 15,
  lineHeight: 1.5,
  color: theme.colors.textSecondary,
}

const actionsStyle: CSSProperties = {
  display: 'flex',
  flexWrap: 'wrap',
  gap: 10,
}

const primaryBtnStyle: CSSProperties = {
  border: 'none',
  borderRadius: theme.radius.md,
  background: theme.colors.primary,
  color: theme.colors.textInverse,
  padding: '10px 16px',
  fontSize: 15,
  fontWeight: 600,
  cursor: 'pointer',
}

const secondaryBtnStyle: CSSProperties = {
  borderRadius: theme.radius.md,
  border: `1px solid ${theme.colors.borderStrong}`,
  background: theme.colors.surface,
  color: theme.colors.textPrimary,
  padding: '10px 16px',
  fontSize: 15,
  fontWeight: 600,
  textDecoration: 'none',
  display: 'inline-flex',
  alignItems: 'center',
}
