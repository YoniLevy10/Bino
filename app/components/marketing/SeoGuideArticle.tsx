import { SEO_GUIDES_EN } from '@/lib/seo/seo-guides-en'
import { LanguageSwitcher } from '@/app/components/LanguageSwitcher'
import type { AppLocale } from '@/lib/i18n/locales'
import { marketingHome, marketingHref } from '@/lib/marketing/marketing-routes'
import type { ReactNode } from 'react'
import Link from 'next/link'
import { MarketingLeadLink } from './MarketingLeadLink'
import type { SeoGuide } from '@/lib/seo/seo-guides-he'
import { SEO_GUIDES_HE } from '@/lib/seo/seo-guides-he'
import { waDemoUrl } from '@/lib/marketing/marketing-copy'
import './seo-guide.css'

const WA = waDemoUrl('he')

const CHROME = {
  he: {
    base: '/guides', all: 'כל המדריכים', kicker: 'מדריך לחברות ניהול בישראל', faq: 'שאלות נפוצות',
    savings: 'דוח חיסכון לדוגמה', more: 'מדריכים נוספים', moreTitle: 'מדריכים נוספים לחברות ניהול',
  },
  en: {
    base: '/en/guides', all: 'All guides', kicker: 'Guide for US property managers', faq: 'Frequently asked questions',
    savings: 'Sample savings report', more: 'More guides', moreTitle: 'More guides for property managers',
  },
}

export function SeoGuideShell({
  children,
  backHref = '/guides',
  backLabel = 'כל המדריכים',
  locale = 'he',
}: {
  locale?: AppLocale
  children: ReactNode
  backHref?: string
  backLabel?: string
}) {
  return (
    <div className="bino-guide" lang="he" dir="rtl">
      <div className="bino-guide__bar">
        <Link className="bino-guide__brand" href={marketingHome(locale)}>
          BINO
        </Link>
        <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
          <Link className="bino-guide__back" href={backHref}>
            {backLabel}
          </Link>
          <LanguageSwitcher compact />
        </div>
      </div>
      {children}
    </div>
  )
}

export function SeoGuideArticle({ guide, locale = 'he' }: { guide: SeoGuide; locale?: 'he' | 'en' }) {
  const c = CHROME[locale]
  const related = (locale === 'en' ? SEO_GUIDES_EN : SEO_GUIDES_HE).filter((g) => g.slug !== guide.slug).slice(0, 4)

  return (
    <SeoGuideShell locale={locale} backHref={c.base} backLabel={c.all}>
      <article className="bino-guide__article">
        <p className="bino-guide__kicker">{c.kicker}</p>
        <h1 className="bino-guide__h1">{guide.title}</h1>
        <p className="bino-guide__intro">{guide.intro}</p>

        {guide.sections.map((section) => (
          <section key={section.heading} className="bino-guide__section">
            <h2 className="bino-guide__h2">{section.heading}</h2>
            {section.paragraphs.map((p) => (
              <p key={p.slice(0, 40)} className="bino-guide__p">
                {p}
              </p>
            ))}
            {section.bullets?.length ? (
              <ul className="bino-guide__ul">
                {section.bullets.map((b) => (
                  <li key={b}>{b}</li>
                ))}
              </ul>
            ) : null}
          </section>
        ))}

        {guide.faq.length ? (
          <section className="bino-guide__faq" aria-labelledby="guide-faq-heading">
            <h2 id="guide-faq-heading" className="bino-guide__h2">
              {c.faq}
            </h2>
            {guide.faq.map((item) => (
              <details key={item.q}>
                <summary>{item.q}</summary>
                <p>{item.a}</p>
              </details>
            ))}
          </section>
        ) : null}

        <div className="bino-guide__cta">
          <MarketingLeadLink
            className="bino-guide__cta-primary"
            href={locale === 'he' ? WA : waDemoUrl(locale)}
            target="_blank"
            rel="noopener noreferrer"
            method="whatsapp_demo"
            locale={locale}
            placement={`guide:${guide.slug}`}
          >
            {guide.ctaLabel}
          </MarketingLeadLink>
          <Link className="bino-guide__cta-secondary" href={marketingHref(locale, '/savings-report')}>
            {c.savings}
          </Link>
        </div>

        <nav className="bino-guide__related" aria-label={c.more}>
          <h2>{c.moreTitle}</h2>
          <ul>
            {related.map((g) => (
              <li key={g.slug}>
                <Link href={`${c.base}/${g.slug}`}>{g.title}</Link>
              </li>
            ))}
          </ul>
        </nav>
      </article>
    </SeoGuideShell>
  )
}
