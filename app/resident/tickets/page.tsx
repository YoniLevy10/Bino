'use client'
import { useTenantLocale } from '@/app/components/TenantLocaleContext'
import { TranslateContent } from '@/app/components/TranslateContent'
import { uiIntlLocale } from '@/lib/i18n/runtime'

import { FormEvent, useEffect, useMemo, useState } from 'react'
import { residentMidragSearchHref, residentMidragSectors } from '@/lib/resident-portal/midrag'
import { ticketStatusLabelHe } from '@/lib/tickets/ticket-status'
import {
  ResidentAlert,
  ResidentCard,
  ResidentMuted,
  ResidentPageTitle,
  ResidentPrimaryButton,
  ResidentSectionTitle,
  ResidentSelect,
  ResidentTextArea,
  residentShellStyles,
  residentTheme,
} from '@/app/components/resident/residentUi'

type Ticket = {
  id: string
  ticket_number: number
  status: string
  description: string | null
  scope: string | null
  opened_at: string | null
  closed_at: string | null
}

const SECTORS = residentMidragSectors()

const SCOPE_OPTIONS = [
  {
    value: 'common' as const,
    label: 'בשטח המשותף של הבניין',
    hint: 'לובי, מעלית, חניה, גינה, גג וכדומה',
  },
  {
    value: 'private' as const,
    label: 'בתוך הדירה שלי',
    hint: 'תקלה פרטית — לא משויכת אוטומטית לעובד הבניין',
  },
  {
    value: 'unclear' as const,
    label: 'לא בטוח איפה זה',
    hint: 'חברת הניהול תסווג אחרי הפתיחה',
  },
]

function scopeLabel(s: string | null | undefined): string {
  const hit = SCOPE_OPTIONS.find((o) => o.value === s)
  return hit?.label || 'לא סווג'
}

function shortDescription(text: string | null | undefined): string {
  const t = (text || '').trim()
  if (!t) return 'בלי תיאור'
  return t.length > 90 ? `${t.slice(0, 90)}…` : t
}

function formatWhen(iso: string | null | undefined): string {
  if (!iso) return '—'
  try {
    return new Date(iso).toLocaleString(uiIntlLocale(), {
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    })
  } catch {
    return iso
  }
}

export default function ResidentTicketsPage() {
  const [tickets, setTickets] = useState<Ticket[]>([])
  const showMidrag = useTenantLocale().country === 'IL'
  const [description, setDescription] = useState('')
  const [scope, setScope] = useState<'common' | 'private' | 'unclear'>('unclear')
  const [sectorId, setSectorId] = useState<number>(SECTORS[0]?.sectorId ?? 4)
  const [city, setCity] = useState<string | null>(null)
  const [error, setError] = useState('')
  const [success, setSuccess] = useState('')
  const [loading, setLoading] = useState(false)
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const idempotencyKey = useMemo(
    () => (typeof crypto !== 'undefined' && crypto.randomUUID ? crypto.randomUUID() : `k-${Date.now()}`),
    // Refresh after each successful create so the next open gets a new key.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [success]
  )

  const selected = tickets.find((t) => t.id === selectedId) || null
  const selectedScope = SCOPE_OPTIONS.find((o) => o.value === scope)

  async function reload() {
    const res = await fetch('/api/resident/tickets')
    const json = await res.json()
    if (!res.ok) throw new Error(json.error || 'טעינת תקלות נכשלה')
    setTickets(json.tickets || [])
  }

  useEffect(() => {
    void reload().catch((e) => setError(e instanceof Error ? e.message : 'שגיאה'))
    void fetch('/api/resident/home')
      .then((r) => r.json())
      .then((h) => setCity(h.project?.city || null))
      .catch(() => {})
  }, [])

  useEffect(() => {
    if (!selectedId) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setSelectedId(null)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [selectedId])

  async function onSubmit(e: FormEvent) {
    e.preventDefault()
    setLoading(true)
    setError('')
    setSuccess('')
    try {
      const res = await fetch('/api/resident/tickets', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          description,
          scope,
          sector_id: sectorId,
          idempotency_key: idempotencyKey,
        }),
      })
      const json = await res.json()
      if (!res.ok) {
        setError(json.error || 'פתיחת קריאה נכשלה')
        return
      }
      setSuccess(
        `נפתחה קריאה מספר ${json.ticketNumber}${json.reused ? ' (כבר הייתה קיימת)' : ''}`
      )
      if (json.note) setSuccess((s) => `${s}. ${json.note}`)
      setDescription('')
      await reload()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'שגיאת רשת')
    } finally {
      setLoading(false)
    }
  }

  const midrag = residentMidragSearchHref({ sectorId, city })

  return (
    <div style={{ display: 'grid', gap: 14 }}>
      <ResidentPageTitle>התקלות שלי</ResidentPageTitle>

      <form onSubmit={onSubmit}>
        <ResidentCard>
          <ResidentSectionTitle>פתיחת תקלה</ResidentSectionTitle>
          <label style={residentShellStyles.label}>מה קרה?</label>
          <ResidentTextArea
            required
            minLength={3}
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            rows={4}
            placeholder="תארו בקצרה את התקלה…"
          />
          <label style={{ ...residentShellStyles.label, marginTop: 10 }}>איפה התקלה?</label>
          <ResidentSelect
            value={scope}
            onChange={(e) => setScope(e.target.value as typeof scope)}
            aria-describedby="resident-ticket-scope-hint"
            style={{ marginBottom: 6 }}
          >
            {SCOPE_OPTIONS.map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
          </ResidentSelect>
          {selectedScope ? (
            <div id="resident-ticket-scope-hint">
              <ResidentMuted style={{ margin: '0 0 10px' }}>{selectedScope.hint}</ResidentMuted>
            </div>
          ) : null}
          {scope === 'private' && showMidrag ? (
            <div style={{ marginBottom: 10 }}>
              <label style={residentShellStyles.label}>מקצוע לחיפוש במידרג</label>
              <ResidentSelect
                value={sectorId}
                onChange={(e) => setSectorId(Number(e.target.value))}
              >
                {SECTORS.map((s) => (
                  <option key={s.sectorId} value={s.sectorId}>
                    {s.label}
                  </option>
                ))}
              </ResidentSelect>
              <ResidentMuted style={{ margin: '8px 0' }}>
                תקלה בתוך הדירה לא משויכת אוטומטית לעובד הבניין. פתיחת מידרג אינה הזמנה.
              </ResidentMuted>
              {midrag.href ? (
                <a
                  href={midrag.href}
                  target="_blank"
                  rel="noopener noreferrer"
                  style={{ color: residentTheme.colors.primary, fontWeight: 600 }}
                >
                  {midrag.needsCityPicker
                    ? 'בחירת עיר במידרג'
                    : `חיפוש במידרג (${city})`}
                </a>
              ) : null}
            </div>
          ) : null}
          {error ? (
            <div style={{ marginBottom: 8 }}>
              <ResidentAlert tone="error">{error}</ResidentAlert>
            </div>
          ) : null}
          {success ? (
            <div style={{ marginBottom: 8 }}>
              <ResidentAlert tone="success">{success}</ResidentAlert>
            </div>
          ) : null}
          <ResidentPrimaryButton type="submit" disabled={loading}>
            {loading ? 'שולח…' : 'פתיחת קריאה'}
          </ResidentPrimaryButton>
        </ResidentCard>
      </form>

      <section style={{ display: 'grid', gap: 10 }}>
        <ResidentSectionTitle>הקריאות שלי</ResidentSectionTitle>
        {tickets.length === 0 ? (
          <ResidentMuted>אין קריאות עדיין</ResidentMuted>
        ) : (
          tickets.map((t) => (
            <button
              key={t.id}
              type="button"
              className="lg-glass resident-card resident-btn-press"
              onClick={() => setSelectedId(t.id)}
              aria-label={`פתיחת פרטי תקלה מספר ${t.ticket_number}`}
              style={{
                borderRadius: 20,
                padding: 14,
                color: residentTheme.colors.textPrimary,
                textAlign: 'right',
                width: '100%',
                border: 'none',
                cursor: 'pointer',
                font: 'inherit',
              }}
            >
              <div style={{ fontWeight: 700 }}>#{t.ticket_number}</div>
              <div style={{ fontSize: 13, color: residentTheme.colors.textMuted, marginTop: 2 }}>
                {ticketStatusLabelHe(t.status)}
                {t.scope ? ` · ${scopeLabel(t.scope)}` : ''}
              </div>
              <p
                style={{
                  margin: '8px 0 0',
                  color: residentTheme.colors.textSecondary,
                  lineHeight: 1.45,
                }}
              >
                {shortDescription(t.description)}
              </p>
            </button>
          ))
        )}
      </section>

      {selected ? (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="resident-ticket-detail-title"
          onClick={() => setSelectedId(null)}
          style={{
            position: 'fixed',
            inset: 0,
            zIndex: 80,
            background: 'rgba(15, 23, 42, 0.42)',
            display: 'grid',
            alignItems: 'end',
            padding: 12,
          }}
        >
          <div
            className="lg-glass resident-card"
            onClick={(e) => e.stopPropagation()}
            style={{
              borderRadius: 22,
              padding: 18,
              color: residentTheme.colors.textPrimary,
              maxWidth: 560,
              width: '100%',
              marginInline: 'auto',
              maxHeight: 'min(78vh, 640px)',
              overflow: 'auto',
            }}
          >
            <div
              style={{
                display: 'flex',
                alignItems: 'flex-start',
                justifyContent: 'space-between',
                gap: 12,
                marginBottom: 12,
              }}
            >
              <div>
                <div
                  id="resident-ticket-detail-title"
                  style={{ fontSize: '1.2rem', fontWeight: 750, letterSpacing: '-0.02em' }}
                >
                  תקלה #{selected.ticket_number}
                </div>
                <div style={{ fontSize: 13, color: residentTheme.colors.textMuted, marginTop: 4 }}>
                  {ticketStatusLabelHe(selected.status)}
                  {selected.scope ? ` · ${scopeLabel(selected.scope)}` : ''}
                </div>
              </div>
              <button
                type="button"
                onClick={() => setSelectedId(null)}
                style={{
                  ...residentShellStyles.headerAction,
                  minWidth: 72,
                }}
              >
                סגור
              </button>
            </div>

            <div style={{ display: 'grid', gap: 10, fontSize: 14 }}>
              <div>
                <div style={{ ...residentShellStyles.label, marginBottom: 4 }}>תיאור מלא</div>
                <p style={{ margin: 0, whiteSpace: 'pre-wrap', lineHeight: 1.55 }}>
                  {(selected.description || '').trim() || 'בלי תיאור'}
                </p>
                <TranslateContent parts={[selected.description]} />
              </div>
              <div>
                <div style={{ ...residentShellStyles.label, marginBottom: 4 }}>נפתחה</div>
                <div>{formatWhen(selected.opened_at)}</div>
              </div>
              {selected.closed_at ? (
                <div>
                  <div style={{ ...residentShellStyles.label, marginBottom: 4 }}>נסגרה</div>
                  <div>{formatWhen(selected.closed_at)}</div>
                </div>
              ) : null}
            </div>
          </div>
        </div>
      ) : null}
    </div>
  )
}
