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
  title: 'תקנון',
  description: 'תקנון שימוש בשירותי BINO — זיכרון תפעולי, גבייה דיגיטלית ותשלומי ועד.',
  alternates: { canonical: `${origin}/terms` },
  openGraph: {
    title: 'תקנון | BINO',
    description: 'תקנון שימוש בשירותי BINO',
    url: `${origin}/terms`,
    locale: 'he_IL',
  },
  robots: { index: true, follow: true },
}

export const generateMetadata = localizedMarketingMetadata(baseMetadata, 'terms')

export default async function TermsPage() {
  const locale = await legalLocale()
  let raw = ''
  try {
    raw = await readLegalDoc(locale, 'terms')
  } catch {
    raw = 'מסמך התקנון אינו זמין. פנו לעמוד יצירת הקשר.'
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
