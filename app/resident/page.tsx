'use client'
import { TranslateContent } from '@/app/components/TranslateContent'

import Link from 'next/link'
import { useEffect, useState } from 'react'
import { fetchWithTimeout } from '@/lib/shared/fetch-with-timeout'
import { useIsMobile } from '@/lib/hooks/use-is-mobile'
import { ticketStatusLabel } from '@/lib/tickets/ticket-status'
import { useFormatMoney } from '@/app/components/TenantLocaleContext'
import { useLocale } from 'next-intl'
import type { AppLocale } from '@/lib/i18n/locales'
import {
  ResidentAlert,
  ResidentMuted,
  ResidentNavIcon,
  ResidentPrimaryButton,
  residentShellStyles,
} from '@/app/components/resident/residentUi'

type HomePayload = {
  membership?: {
    id: string
    client_name: string | null
    project_name: string | null
    apartment_number: string | null
  }
  paymentsEnabled?: boolean
  openBalance: number
  nextCharge: {
    id: string
    title: string
    amount: number
    due_date: string | null
    status: string
    can_pay: boolean
  } | null
  openTicketsCount?: number
  recentOpenTickets?: Array<{
    id: string
    ticket_number: number | string | null
    status: string
    description: string | null
    opened_at: string | null
  }>
  pendingApprovals?: number
  pinnedAnnouncement: { id: string; title: string; body: string } | null
  amenitiesToday: Array<{
    id: string
    name: string
    today: {
      is_closed: boolean
      opens_at: string | null
      closes_at: string | null
      source: string
    }
  }>
  error?: string
}

const QUICK_ACTIONS = [
  { href: '/resident/tickets', label: 'תקלות', hint: 'פתיחה ומעקב', badgeKey: 'tickets' as const, tone: 'tickets', icon: 'tickets' as const },
  { href: '/resident/decisions', label: 'אישורים', hint: 'חתימות והצבעה', badgeKey: 'approvals' as const, tone: 'approvals', icon: 'info' as const },
  { href: '/resident/information', label: 'מידע', hint: 'הודעות ומסמכים', badgeKey: null, tone: 'info', icon: 'info' as const },
  { href: '/resident/chat', label: 'צ׳אט', hint: 'שאלה לוועד', badgeKey: null, tone: 'chat', icon: 'chat' as const },
] as const

function amenityHours(a: HomePayload['amenitiesToday'][number]): string {
  if (a.today.source === 'none') return 'לא פורסמו שעות'
  if (a.today.is_closed) return 'סגור'
  return `${a.today.opens_at}–${a.today.closes_at}`
}

function shortDescription(text: string | null | undefined): string {
  const t = (text || '').trim()
  if (!t) return 'בלי תיאור'
  return t.length > 72 ? `${t.slice(0, 72)}…` : t
}

export default function ResidentHomePage() {
  const formatMoney = useFormatMoney()
  const locale = useLocale() as AppLocale
  const isMobile = useIsMobile()
  const [data, setData] = useState<HomePayload | null>(null)
  const [error, setError] = useState('')

  useEffect(() => {
    let cancelled = false
    ;(async () => {
      try {
        let res = await fetchWithTimeout('/api/resident/home')
        // Soft-nav after login can race cookies; one short retry.
        if (res.status === 401) {
          await new Promise((r) => setTimeout(r, 250))
          if (cancelled) return
          res = await fetchWithTimeout('/api/resident/home')
        }
        const json = await res.json()
        if (cancelled) return
        if (!res.ok) {
          setError(json.error || 'טעינה נכשלה')
          return
        }
        setData(json)
      } catch (e) {
        if (!cancelled) setError(e instanceof Error ? e.message : 'שגיאת רשת')
      }
    })()
    return () => {
      cancelled = true
    }
  }, [])

  if (error) return <ResidentAlert tone="error">{error}</ResidentAlert>
  if (!data) return <ResidentMuted>טוען…</ResidentMuted>

  const apartment = data.membership?.apartment_number
  const building = data.membership?.project_name
  const paymentsOn = data.paymentsEnabled === true
  const balance = Number(data.openBalance || 0)
  const pendingApprovals = Math.max(0, Number(data.pendingApprovals || 0))
  const openTickets = data.recentOpenTickets || []
  const openTicketsCount = Math.max(openTickets.length, Number(data.openTicketsCount || 0))

  return (
    <div className={`resident-home ${isMobile ? 'is-mobile' : 'is-desktop'}`}>
      <section className="resident-home-hero" aria-labelledby="resident-home-title">
        <p className="resident-home-kicker">אזור אישי</p>
        <h1 className="resident-home-greeting" id="resident-home-title">
          {apartment ? `דירה ${apartment}` : 'הבית שלכם'}
          {building ? <span className="resident-home-greeting-sub">{building}</span> : null}
        </h1>

        {paymentsOn ? (
          <div className="resident-home-balance">
            <div id="resident-home-balance-label" className="resident-home-balance-label">
              יתרה לתשלום
            </div>
            <div
              className="resident-home-balance-value"
              style={{ ...residentShellStyles.balanceValue, color: '#fff' }}
            >
              {formatMoney(balance)}
            </div>
            {data.nextCharge ? (
              <p className="resident-home-balance-meta">
                החיוב הקרוב: {data.nextCharge.title}
                {data.nextCharge.due_date ? ` · עד ${data.nextCharge.due_date}` : ''}
              </p>
            ) : (
              <p className="resident-home-balance-meta muted">אין חיוב פתוח שפורסם</p>
            )}
            <div className="resident-home-balance-cta">
              <ResidentPrimaryButton href="/resident/payments">לתשלומים</ResidentPrimaryButton>
            </div>
          </div>
        ) : (
          <div className="resident-home-ops" aria-labelledby="resident-home-ops-label">
            <div id="resident-home-ops-label" className="resident-home-balance-label">
              תקלות פתוחות
            </div>
            <div
              className="resident-home-ops-value"
              style={{ ...residentShellStyles.balanceValue, color: '#fff' }}
            >
              {openTicketsCount}
            </div>
            {openTickets.length > 0 ? (
              <ul className="resident-home-ops-list">
                {openTickets.slice(0, 3).map((t) => (
                  <li key={t.id}>
                    <span className="resident-home-ops-ticket">
                      #{t.ticket_number ?? '—'} · {ticketStatusLabel(t.status, locale)}
                    </span>
                    <span className="resident-home-ops-desc">{shortDescription(t.description)}</span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="resident-home-balance-meta muted">אין תקלות פתוחות כרגע</p>
            )}
            <div className="resident-home-balance-cta">
              <ResidentPrimaryButton href="/resident/tickets">
                {openTicketsCount > 0 ? 'למעקב תקלות' : 'פתיחת תקלה'}
              </ResidentPrimaryButton>
            </div>
          </div>
        )}
      </section>

      {pendingApprovals > 0 ? (
        <Link
          href="/resident/decisions"
          className="resident-home-approvals-banner resident-btn-press"
          aria-label={`${pendingApprovals} אישורים ממתינים לחתימה`}
        >
          <span className="resident-home-approvals-banner-label">אישורים ממתינים</span>
          <span className="resident-home-approvals-banner-count">
            {pendingApprovals > 99 ? '99+' : pendingApprovals}
          </span>
        </Link>
      ) : null}

      <nav className="resident-home-actions" aria-label="פעולות מהירות">
        {QUICK_ACTIONS.map((action) => {
          const showApprovalsBadge = action.badgeKey === 'approvals' && pendingApprovals > 0
          const showTicketsBadge = action.badgeKey === 'tickets' && openTicketsCount > 0
          const badgeCount = showApprovalsBadge
            ? pendingApprovals
            : showTicketsBadge
              ? openTicketsCount
              : 0
          return (
            <Link
              key={action.href}
              href={action.href}
              className="resident-home-action resident-btn-press"
              data-tone={action.tone}
              aria-label={
                badgeCount > 0 ? `${action.label} — ${badgeCount} פעילים` : undefined
              }
            >
              <span className="resident-home-action-icon" aria-hidden>
                <ResidentNavIcon name={action.icon} active />
              </span>
              <span className="resident-home-action-label-row">
                <span className="resident-home-action-label">{action.label}</span>
                {badgeCount > 0 ? (
                  <span className="resident-home-action-badge">
                    {badgeCount > 99 ? '99+' : badgeCount}
                  </span>
                ) : null}
              </span>
              <span className="resident-home-action-hint">
                {showApprovalsBadge
                  ? `${pendingApprovals} ממתינים לחתימה`
                  : showTicketsBadge
                    ? `${openTicketsCount} בטיפול`
                    : action.hint}
              </span>
            </Link>
          )
        })}
      </nav>

      <div className="resident-home-secondary">
        <section className="resident-home-section" aria-labelledby="resident-home-announcement">
          <h2 id="resident-home-announcement" className="resident-home-section-title">
            הודעה
          </h2>
          {data.pinnedAnnouncement ? (
            <>
              <div className="resident-home-announcement-title">{data.pinnedAnnouncement.title}</div>
              <p className="resident-home-announcement-body">{data.pinnedAnnouncement.body}</p>
              <TranslateContent parts={[data.pinnedAnnouncement.title, data.pinnedAnnouncement.body]} />
            </>
          ) : (
            <ResidentMuted>אין הודעות שפורסמו כרגע</ResidentMuted>
          )}
        </section>

        <section className="resident-home-section" aria-labelledby="resident-home-amenities">
          <h2 id="resident-home-amenities" className="resident-home-section-title">
            שעות מתקנים להיום
          </h2>
          {data.amenitiesToday.length === 0 ? (
            <ResidentMuted>לא פורסמו שעות מתקנים</ResidentMuted>
          ) : (
            <ul className="resident-home-amenity-list">
              {data.amenitiesToday.map((a) => (
                <li key={a.id}>
                  <span className="resident-home-amenity-name">{a.name}</span>
                  <span className="resident-home-amenity-hours">{amenityHours(a)}</span>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </div>
  )
}
