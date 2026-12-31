import { MarketingLocaleCookie } from '@/app/components/marketing/MarketingLocaleCookie'
import { marketingHome } from '@/lib/marketing/marketing-routes'
import { localizedMarketingMetadata } from '@/lib/i18n/metadata'
import type { Metadata } from 'next'
import { LegalPublicShell } from '@/app/components/legal/LegalPublicShell'
import { MarkdownProse } from '@/app/components/legal/MarkdownProse'
import { getMarketingSiteOrigin } from '@/lib/marketing/marketing-site'
import { readLegalDoc, legalLocale } from '@/lib/i18n/legal-docs'

const origin = getMarketingSiteOrigin()

const baseMetadata: Metadata = {
  title: 'מדיניות פרטיות',
  description: 'מדיניות הפרטיות של BINO — איך אנחנו אוספים, משתמשים ושומרים על מידע.',
  alternates: { canonical: `${origin}/privacy` },
  openGraph: {
    title: 'מדיניות פרטיות | BINO',
    description: 'מדיניות הפרטיות של BINO',
    url: `${origin}/privacy`,
    locale: 'he_IL',
  },
  robots: { index: true, follow: true },
}

export const generateMetadata = localizedMarketingMetadata(baseMetadata, 'privacy')

/** Renders repo root `PRIVACY_POLICY_TEMPLATE.md` — public for Grow / residents. */
export default async function PrivacyPage() {
  const locale = await legalLocale()
  let raw = ''
  try {
    raw = await readLegalDoc(locale, 'privacy')
  } catch {
    raw = 'מסמך מדיניות הפרטיות אינו זמין במיקום הצפוי. פנו לעמוד יצירת הקשר.'
  }

  return (
    <LegalPublicShell
      locale={locale}
      {...(locale === 'he' ? {} : { backHref: marketingHome(locale), backLabel: '← חזרה לדף הבית' })}
    >
      {locale !== 'he' ? <MarketingLocaleCookie locale={locale} /> : null}
      <MarkdownProse source={raw} />
    </LegalPublicShell>
  )
}
