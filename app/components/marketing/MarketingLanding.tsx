'use client'
import { marketingGuidesHref, marketingHref } from '@/lib/marketing/marketing-routes'

import Image from 'next/image'
import Link from 'next/link'
import { useEffect, useMemo, useState, type ReactNode } from 'react'
import './marketing.css'
import {
  MARKETING_COPY,
  type MarketingCopy,
  type MarketingLocale,
  type MetricCopy,
} from '@/lib/marketing/marketing-copy'
import { trackMarketingEvent } from '@/lib/marketing/marketing-analytics'
import { fetchWithTimeout } from '@/lib/shared/fetch-with-timeout'
import { BINO_PUBLIC_ORIGIN } from '@/lib/shared/public-origin'
import { BINO_PUBLIC_HOST } from '@/lib/marketing/marketing-site'
import { MarketingLeadLink } from './MarketingLeadLink'
import { WhatsAppIcon } from './WhatsAppIcon'
import { LanguageSwitcher } from '@/app/components/LanguageSwitcher'

type PublicMarketingStatsResponse = {
  metrics?: MetricCopy[]
}

type CtaPlacement = 'header' | 'hero' | 'closing' | 'sticky'

function usePublicMarketingStats(fallback: readonly MetricCopy[]) {
  const [metrics, setMetrics] = useState<readonly MetricCopy[]>(fallback)

  useEffect(() => {
    let cancelled = false

    void fetchWithTimeout('/api/marketing/public-stats')
      .then(async (res) => {
        if (cancelled || res.status === 404 || !res.ok) return
        const data = (await res.json()) as PublicMarketingStatsResponse
        if (!Array.isArray(data.metrics) || data.metrics.length === 0) return
        setMetrics(data.metrics)
      })
      .catch(() => {
        /* graceful: static labels only */
      })

    return () => {
      cancelled = true
    }
  }, [fallback])

  return metrics
}

function mergeMetricRows(
  fallback: readonly MetricCopy[],
  live: readonly MetricCopy[]
): readonly MetricCopy[] {
  if (live.some((row) => row.value.trim().length > 0)) {
    return live
  }
  return fallback
}

function SignupLink({
  locale,
  placement,
  className,
  children,
}: {
  locale: MarketingLocale
  placement: CtaPlacement
  className?: string
  children: ReactNode
}) {
  return (
    <Link
      href={marketingHref(locale, '/signup')}
      className={className}
      onClick={() =>
        trackMarketingEvent('signup_click', {
          locale,
          placement,
        })
      }
    >
      {children}
    </Link>
  )
}

function CtaPair({
  locale,
  whatsappHref,
  variant = 'hero',
  placement,
}: {
  locale: MarketingLocale
  whatsappHref: string
  variant?: 'hero' | 'closing'
  placement: CtaPlacement
}) {
  const copy = MARKETING_COPY[locale]

  return (
    <div className={`bino-cta-block bino-cta-block--${variant}`}>
      <div className={`bino-cta bino-cta--${variant}`}>
        <SignupLink locale={locale} placement={placement} className="bino-cta__signup-primary">
          {copy.ctaSignup}
        </SignupLink>
        <MarketingLeadLink
          className="bino-cta__primary bino-cta__primary--demo"
          href={whatsappHref}
          target="_blank"
          rel="noopener noreferrer"
          method="whatsapp_demo"
          locale={locale}
          placement={placement}
        >
          <WhatsAppIcon className="bino-whatsapp-icon" />
          {copy.ctaDemo}
        </MarketingLeadLink>
      </div>
      <p className="bino-cta__trust">{copy.ctaTrust}</p>
    </div>
  )
}

function MarketingHeader({
  copy,
  locale,
}: {
  copy: MarketingCopy
  locale: MarketingLocale
}) {
  return (
    <header className="bino-page-header">
      <div className="bino-page-header__inner">
        <Link className="bino-brand-lockup" href={marketingHref(locale, '/')} aria-label="BINO">
          <span className="bino-brand-lockup__mark" aria-hidden="true">
            <Image
              src="/bino-mark.png"
              alt=""
              fill
              priority
              sizes="38px"
              className="bino-brand-lockup__logo"
            />
          </span>
          <span className="bino-brand-lockup__word">BINO</span>
        </Link>

        <nav className="bino-page-nav" aria-label={copy.navLabel}>
          <a href="#product">{copy.navProduct}</a>
          <a href="#impact">{copy.navImpact}</a>
          <a href="#how">{copy.navHow}</a>
          {marketingGuidesHref(locale) ? <Link href={marketingGuidesHref(locale)!}>{copy.guides}</Link> : null}
        </nav>

        <div className="bino-page-header__actions">
          <Link
            className="bino-header-login"
            href={`${BINO_PUBLIC_ORIGIN}${marketingHref(locale, '/login')}`}
            onClick={() =>
              trackMarketingEvent('login_click', {
                locale,
                placement: 'header',
              })
            }
          >
            {copy.ctaLogin}
          </Link>
          <SignupLink locale={locale} placement="header" className="bino-header-signup">
            {copy.ctaSignupShort}
          </SignupLink>
          <LanguageSwitcher compact />
        </div>
      </div>
    </header>
  )
}

function HeroVisual({ copy }: { copy: MarketingCopy }) {
  const heroShot = copy.shots[1] ?? copy.shots[0]

  return (
    <div className="bino-home-hero__visual">
      <div className="bino-home-hero__visual-label">
        <span className="bino-status-dot" aria-hidden="true" />
        {copy.heroVisualLabel}
      </div>
      <div className="bino-hero-window">
        <div className="bino-hero-window__chrome">
          <span className="bino-hero-window__traffic" aria-hidden="true">
            <i />
            <i />
            <i />
          </span>
          <span className="bino-hero-window__url" dir="ltr">
            {BINO_PUBLIC_HOST}
          </span>
          <span className="bino-hero-window__brand" dir="ltr">
            BINO
          </span>
        </div>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src={heroShot.src}
          alt={heroShot.alt}
          width={960}
          height={640}
          className="bino-hero-window__img"
          fetchPriority="high"
          decoding="async"
        />
      </div>
      <div className="bino-hero-visual__callout">
        <span className="bino-hero-visual__callout-mark" aria-hidden="true">
          ↗
        </span>
        <span>
          <strong>{copy.heroBadgeTitle}</strong>
          <small>{copy.heroBadgeText}</small>
        </span>
      </div>
    </div>
  )
}

export function MarketingLanding({
  whatsappHref,
  locale = 'he',
}: {
  whatsappHref: string
  locale?: MarketingLocale
}) {
  const copy = MARKETING_COPY[locale]
  const liveMetrics = usePublicMarketingStats(copy.metrics)
  const displayMetrics = useMemo(
    () => mergeMetricRows(copy.metrics, liveMetrics),
    [copy.metrics, liveMetrics]
  )
  const hasLiveMetricValues = displayMetrics.some((row) => row.value.trim().length > 0)

  return (
    <div className="bino-marketing bino-marketing--refresh" lang={copy.lang} dir={copy.dir}>
      <MarketingHeader copy={copy} locale={locale} />

      <main>
        <section className="bino-home-hero" aria-labelledby="bino-home-title">
          <div className="bino-home-hero__grid">
            <div className="bino-home-hero__copy">
              <p className="bino-eyebrow">
                <span className="bino-eyebrow__mark" aria-hidden="true" />
                {copy.heroEyebrow}
              </p>
              <h1 id="bino-home-title" className="bino-home-hero__title">
                {copy.headline}
              </h1>
              <p className="bino-home-hero__support">{copy.support}</p>
              <CtaPair locale={locale} whatsappHref={whatsappHref} placement="hero" />
            </div>
            <HeroVisual copy={copy} />
          </div>
        </section>

        <section
          className="bino-principles"
          aria-labelledby="bino-pain-heading"
          aria-label={copy.proofAria}
        >
          <div className="bino-content-width bino-principles__title-wrap">
            <h2 id="bino-pain-heading" className="bino-principles__title">
              {copy.painTitle}
            </h2>
          </div>
          <div className="bino-principles__inner">
            {copy.proofPoints.map((point, index) => (
              <article className="bino-principle" key={point.title}>
                <span className="bino-principle__index" aria-hidden="true">
                  {String(index + 1).padStart(2, '0')}
                </span>
                <div>
                  <h3>{point.title}</h3>
                  <p>{point.body}</p>
                </div>
              </article>
            ))}
          </div>
        </section>

        <section className="bino-audience-section" aria-labelledby="bino-solution-heading">
          <div className="bino-audience-section__heading">
            <p className="bino-section-kicker">{copy.brand}</p>
            <h2 id="bino-solution-heading">{copy.solutionTitle}</h2>
          </div>
          <div className="bino-audience-section__body">
            <p className="bino-section-lead">{copy.audienceLead}</p>
            <div className="bino-audience-section__paragraphs">
              {copy.audienceBody.map((paragraph) => (
                <p key={paragraph.slice(0, 48)}>{paragraph}</p>
              ))}
            </div>
          </div>
        </section>

        <section
          id="benefits"
          className="bino-benefits-section"
          aria-labelledby="bino-benefits-heading"
        >
          <div className="bino-content-width">
            <div className="bino-section-heading">
              <p className="bino-section-kicker">{copy.brand} / תוצאות</p>
              <h2 id="bino-benefits-heading">{copy.benefitsTitle}</h2>
              <p className="bino-section-lead">{copy.benefitsLead}</p>
            </div>
            <ul className="bino-benefits-grid">
              {copy.benefits.map((benefit, index) => (
                <li className="bino-benefit-card" key={benefit.title}>
                  <span className="bino-benefit-card__number" aria-hidden="true">
                    {String(index + 1).padStart(2, '0')}
                  </span>
                  <h3>{benefit.title}</h3>
                  <p>{benefit.body}</p>
                </li>
              ))}
            </ul>
          </div>
        </section>

        <section id="how" className="bino-how-section" aria-labelledby="bino-how-heading">
          <div className="bino-content-width">
            <div className="bino-section-heading">
              <p className="bino-section-kicker">{copy.brand} / תהליך העבודה</p>
              <h2 id="bino-how-heading">{copy.howTitle}</h2>
              <p className="bino-section-lead">{copy.howLead}</p>
            </div>
            <ol className="bino-how-grid bino-how-grid--five">
              {copy.steps.map((step, index) => (
                <li className="bino-how-card" key={step.title}>
                  <span className="bino-how-card__number" aria-hidden="true">
                    {String(index + 1).padStart(2, '0')}
                  </span>
                  <h3>{step.title}</h3>
                  <p>{step.body}</p>
                </li>
              ))}
            </ol>
          </div>
        </section>

        <section
          id="product"
          className="bino-product-section"
          aria-labelledby="bino-product-heading"
        >
          <div className="bino-content-width">
            <div className="bino-section-heading bino-section-heading--split">
              <div>
                <p className="bino-section-kicker">{copy.brand} / מערכת</p>
                <h2 id="bino-product-heading">{copy.showcaseTitle}</h2>
              </div>
              <p className="bino-section-lead">{copy.showcaseLead}</p>
            </div>

            <ul className="bino-product-grid">
              {copy.shots.map((shot, index) => (
                <li className="bino-product-card" key={shot.src}>
                  <figure>
                    <div className="bino-product-card__image-wrap">
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img
                        src={shot.src}
                        alt={shot.alt}
                        width={960}
                        height={640}
                        className="bino-product-card__image"
                        loading="lazy"
                        decoding="async"
                      />
                    </div>
                    <figcaption className="bino-product-card__caption">
                      <span className="bino-product-card__index" aria-hidden="true">
                        {String(index + 1).padStart(2, '0')}
                      </span>
                      <span>{shot.caption}</span>
                    </figcaption>
                  </figure>
                </li>
              ))}
            </ul>
          </div>
        </section>

        <section id="impact" className="bino-results" aria-labelledby="bino-results-heading">
          <div className="bino-content-width bino-results__inner">
            <header className="bino-results__heading">
              <p className="bino-section-kicker">{copy.brand} / מדדים</p>
              <h2 id="bino-results-heading">{copy.metricsTitle}</h2>
              <p className="bino-results__lead">{copy.metricsLead}</p>
              {copy.sampleNote ? (
                <p className="bino-results__sample-note" role="note">
                  {copy.sampleNote}
                </p>
              ) : null}
            </header>

            <ol
              className={`bino-results-grid${hasLiveMetricValues ? '' : ' bino-results-grid--skeleton'}`}
              aria-busy={!hasLiveMetricValues}
            >
              {displayMetrics.map((metric) => (
                <li className="bino-result-card" key={metric.label}>
                  {hasLiveMetricValues && metric.value ? (
                    <strong className="bino-result-card__value">{metric.value}</strong>
                  ) : (
                    <span className="bino-result-card__placeholder" aria-hidden="true" />
                  )}
                  <span className="bino-result-card__label">{metric.label}</span>
                  {metric.note ? (
                    <span className="bino-result-card__note">{metric.note}</span>
                  ) : null}
                </li>
              ))}
            </ol>
          </div>
        </section>

        <section className="bino-faq-section" aria-labelledby="bino-faq-heading">
          <div className="bino-content-width bino-faq-section__inner">
            <div className="bino-faq-section__heading">
              <p className="bino-section-kicker">{copy.brand} / שאלות נפוצות</p>
              <h2 id="bino-faq-heading">{copy.faqTitle}</h2>
              <p className="bino-section-lead">{copy.faqLead}</p>
            </div>
            <div className="bino-faq-list">
              {copy.faq.map((item) => (
                <details key={item.q} className="bino-faq-item">
                  <summary>
                    <span>{item.q}</span>
                    <span className="bino-faq-item__toggle" aria-hidden="true" />
                  </summary>
                  <p>{item.a}</p>
                </details>
              ))}
            </div>
          </div>
        </section>

        <section className="bino-closing-section" aria-labelledby="bino-closing-heading">
          <div className="bino-closing-panel">
            <p className="bino-section-kicker">{copy.brand} / הצעד הבא</p>
            <h2 id="bino-closing-heading">{copy.closingTitle}</h2>
            <p className="bino-closing-panel__lead">{copy.midSignupLead}</p>
            <CtaPair
              locale={locale}
              whatsappHref={whatsappHref}
              variant="closing"
              placement="closing"
            />
          </div>
        </section>
      </main>

      <footer className="bino-footer-refresh">
        <div className="bino-footer-refresh__inner">
          <span>{copy.footerTagline}</span>
          <nav aria-label={copy.navLabel}>
            {marketingGuidesHref(locale) ? <Link href={marketingGuidesHref(locale)!}>{copy.guides}</Link> : null}
            <Link href={marketingHref(locale, '/developers')}>{copy.developers}</Link>
            <Link href={marketingHref(locale, '/privacy')}>{copy.privacy}</Link>
            <Link href={marketingHref(locale, '/terms')}>{copy.terms}</Link>
            <MarketingLeadLink href={marketingHref(locale, '/contact')} method="contact_nav" locale={locale} placement="footer">
              {copy.contact}
            </MarketingLeadLink>
          </nav>
        </div>
      </footer>

      <div className="bino-sticky-signup" role="region" aria-label={copy.ctaSignup}>
        <SignupLink locale={locale} placement="sticky" className="bino-sticky-signup__btn">
          {copy.ctaSignupShort}
        </SignupLink>
        <MarketingLeadLink
          className="bino-sticky-signup__demo"
          href={whatsappHref}
          target="_blank"
          rel="noopener noreferrer"
          method="whatsapp_demo"
          locale={locale}
          placement="sticky"
        >
          <WhatsAppIcon className="bino-whatsapp-icon" />
          {copy.ctaDemoShort}
        </MarketingLeadLink>
      </div>
    </div>
  )
}
