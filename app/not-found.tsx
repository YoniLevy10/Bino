'use client'

import Image from 'next/image'
import Link from 'next/link'
import { useTranslations } from 'next-intl'
import { theme } from './components/ui'
import { LanguageSwitcher } from './components/LanguageSwitcher'

export default function NotFound() {
  const t = useTranslations('chrome')
  return (
    <div style={styles.container}>
      <div style={styles.content}>
        <div style={styles.logoContainer}>
          <Image
            src="/bino-mark.png"
            alt="Bino"
            width={64}
            height={64}
            style={{ borderRadius: theme.radius.lg }}
          />
        </div>

        <h1 style={styles.errorCode}>404</h1>
        <p style={styles.errorMessage}>{t('notFoundTitle')}</p>
        <p style={styles.description}>{t('notFoundBody')}</p>

        <Link href="/dashboard" style={styles.backButton}>
          {t('notFoundCta')}
        </Link>
        <div style={{ marginTop: 20 }}>
          <LanguageSwitcher />
        </div>
      </div>
    </div>
  )
}

const styles: Record<string, React.CSSProperties> = {
  container: {
    minHeight: '100vh',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    background: theme.colors.background,
    padding: '24px',
  },
  content: {
    display: 'flex',
    flexDirection: 'column',
    alignItems: 'center',
    textAlign: 'center',
    maxWidth: '400px',
  },
  logoContainer: {
    marginBottom: '32px',
  },
  errorCode: {
    fontSize: '120px',
    fontWeight: theme.typography.fontWeight.bold,
    color: theme.colors.textPrimary,
    margin: 0,
    lineHeight: 1,
    letterSpacing: '-0.03em',
  },
  errorMessage: {
    fontSize: theme.typography.fontSize['2xl'],
    fontWeight: theme.typography.fontWeight.semibold,
    color: theme.colors.textPrimary,
    margin: 0,
    marginTop: '16px',
  },
  description: {
    fontSize: theme.typography.fontSize.base,
    color: theme.colors.textMuted,
    margin: 0,
    marginTop: '12px',
    lineHeight: 1.5,
  },
  backButton: {
    marginTop: '32px',
    padding: '14px 28px',
    fontSize: theme.typography.fontSize.base,
    fontWeight: theme.typography.fontWeight.semibold,
    color: theme.colors.textInverse,
    background: theme.colors.primary,
    borderRadius: theme.radius.md,
    textDecoration: 'none',
    transition: 'background 0.15s, transform 0.1s',
  },
}
