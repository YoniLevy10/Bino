'use client'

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

type PublicMarketingStatsResponse = {
  metrics?: MetricCopy[]
}

type CtaPlacement =
  | 'header'
  | 'hero'
  | 'after_pain'
  | 'after_solution'
  | 'after_benefits'
  | 'after_how'
  | 'after_product'
  | 'after_metrics'
  | 'after_faq'
  | 'closing'
  | 'footer'
  | 'sticky'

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
      href="/signup"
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
  variant?: 'hero' | 'closing' | 'band'
  placement: CtaPlacement
}) {
  const copy = MARKETING_COPY[locale]
  const demoClass =
    variant === 'closing' || variant === 'band'
      ? 'bino-cta__secondary bino-cta__secondary--dark'
      : 'bino-cta__secondary'

  return (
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
      {variant === 'hero' ? (
        <a
          className={demoClass}
          href="#how"
          onClick={() =>
            trackMarketingEvent('product_scroll', {
              locale,
              placement,
            })
          }
        >
          {copy.ctaProduct}
        </a>
      ) : null}
    </div>
  )
}

function MidSignupBand({
  locale,
  whatsappHref,
  placement,
}: {
  locale: MarketingLocale
  whatsappHref: string
  placement: CtaPlacement
}) {
  const copy = MARKETING_COPY[locale]
  return (
    <aside className="bino-mid-signup" aria-label={copy.ctaSignup}>
      <div className="bino-mid-signup__inner">
        <p className="bino-mid-signup__lead">{copy.midSignupLead}</p>
        <CtaPair
          locale={locale}
          whatsappHref={whatsappHref}
          variant="band"
          placement={placement}
        />
      </div>
    </aside>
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
        <Link className="bino-brand-lockup" href="/" aria-label="BINO">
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
          <Link href="/guides">{copy.guides}</Link>
        </nav>

        <div className="bino-page-header__actions">
          <Link
            className="bino-header-login"
            href={`${BINO_PUBLIC_ORIGIN}/login`}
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

export function MarketingLanding({ whatsappHref }: { whatsappHref: string }) {
  const locale: MarketingLocale = 'he'
  const copy = MARKETING_COPY.he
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

        <MidSignupBand locale={locale} whatsappHref={whatsappHref} placement="after_pain" />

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
            <SignupLink
              locale={locale}
              placement="after_solution"
              className="bino-inline-signup"
            >
              {copy.ctaSignup}
              <span aria-hidden="true">←</span>
            </SignupLink>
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

        <MidSignupBand locale={locale} whatsappHref={whatsappHref} placement="after_benefits" />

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

        <MidSignupBand locale={locale} whatsappHref={whatsappHref} placement="after_how" />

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
            <div className="bino-section-cta-row">
              <SignupLink
                locale={locale}
                placement="after_product"
                className="bino-cta__signup-primary"
              >
                {copy.ctaSignup}
              </SignupLink>
            </div>
          </div>
        </section>

        <section id="impact" className="bino-results" aria-labelledby="bino-results-heading">
          <div className="bino-content-width bino-results__inner">
            <div className="bino-results__heading">
              <div>
                <p className="bino-section-kicker">{copy.brand} / מדדים</p>
                <h2 id="bino-results-heading">{copy.metricsTitle}</h2>
                <p className="bino-results__lead">{copy.metricsLead}</p>
              </div>
              {copy.sampleNote ? (
                <p className="bino-results__sample-note" role="note">
                  <span aria-hidden="true">i</span>
                  {copy.sampleNote}
                </p>
              ) : null}
            </div>

            <ol
              className={`bino-results-grid${hasLiveMetricValues ? '' : ' bino-results-grid--skeleton'}`}
              aria-busy={!hasLiveMetricValues}
            >
              {displayMetrics.map((metric, index) => (
                <li className="bino-result-card" key={metric.label}>
                  <span className="bino-result-card__label">{metric.label}</span>
                  {hasLiveMetricValues && metric.value ? (
                    <div className="bino-result-card__comparison">
                      <strong>{metric.value}</strong>
                    </div>
                  ) : (
                    <span className="bino-result-card__placeholder" aria-hidden="true" />
                  )}
                  {metric.note ? (
                    <span className="bino-result-card__note">{metric.note}</span>
                  ) : null}
                  <span className="bino-result-card__index" aria-hidden="true">
                    {String(index + 1).padStart(2, '0')}
                  </span>
                </li>
              ))}
            </ol>
            <div className="bino-section-cta-row">
              <SignupLink
                locale={locale}
                placement="after_metrics"
                className="bino-cta__signup-primary"
              >
                {copy.ctaSignup}
              </SignupLink>
            </div>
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
            <div className="bino-section-cta-row">
              <SignupLink
                locale={locale}
                placement="after_faq"
                className="bino-cta__signup-primary"
              >
                {copy.ctaSignup}
              </SignupLink>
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
            <SignupLink locale={locale} placement="footer" className="bino-footer-signup">
              {copy.ctaSignup}
            </SignupLink>
            <Link href="/guides">{copy.guides}</Link>
            <Link href="/developers">{copy.developers}</Link>
            <Link href="/privacy">{copy.privacy}</Link>
            <Link href="/terms">{copy.terms}</Link>
            <MarketingLeadLink href="/contact" method="contact_nav" locale={locale} placement="footer">
              {copy.contact}
            </MarketingLeadLink>
          </nav>
        </div>
      </footer>

      <div className="bino-sticky-signup" role="region" aria-label={copy.ctaSignup}>
        <SignupLink locale={locale} placement="sticky" className="bino-sticky-signup__btn">
          {copy.ctaSignup}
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
          {copy.ctaDemo}
        </MarketingLeadLink>
      </div>
    </div>
  )
}
