'use client'
import { useTenantLocale } from '@/app/components/TenantLocaleContext'
import { TranslateContent } from '@/app/components/TranslateContent'

import { useEffect, useState } from 'react'
import { residentMidragSearchHref, residentMidragSectors } from '@/lib/resident-portal/midrag'
import {
  ResidentAlert,
  ResidentCard,
  ResidentDocumentPreviewButton,
  ResidentMuted,
  ResidentPageTitle,
  ResidentPrimaryButton,
  ResidentSectionTitle,
  ResidentSelect,
  residentShellStyles,
  residentTheme,
} from '@/app/components/resident/residentUi'

const SECTORS = residentMidragSectors()
const PREVIEW_LIMIT = 3

export default function ResidentInformationPage() {
  const [announcements, setAnnouncements] = useState<
    Array<{ id: string; title: string; body: string }>
  >([])
  const [documents, setDocuments] = useState<
    Array<{ id: string; file_name: string; category: string | null }>
  >([])
  const [amenities, setAmenities] = useState<
    Array<{
      id: string
      name: string
      guidelines: string | null
      today: { source: string; is_closed: boolean; opens_at: string | null; closes_at: string | null }
    }>
  >([])
  const [city, setCity] = useState<string | null>(null)
  const showMidrag = useTenantLocale().country === 'IL'
  const [sectorId, setSectorId] = useState<number>(SECTORS[0]?.sectorId ?? 4)
  const [error, setError] = useState('')
  const [contact, setContact] = useState<{ phone?: string | null; email?: string | null }>({})
  const [showAllAnnouncements, setShowAllAnnouncements] = useState(false)
  const [showAllDocuments, setShowAllDocuments] = useState(false)

  useEffect(() => {
    let cancelled = false
    ;(async () => {
      try {
        const [a, d, m, h] = await Promise.all([
          fetch('/api/resident/announcements').then((r) => r.json()),
          fetch('/api/resident/documents').then((r) => r.json()),
          fetch('/api/resident/amenities').then((r) => r.json()),
          fetch('/api/resident/home').then((r) => r.json()),
        ])
        if (cancelled) return
        if (a.error || d.error || m.error || h.error) {
          setError(a.error || d.error || m.error || h.error)
        }
        setAnnouncements(a.announcements || [])
        setDocuments(d.documents || [])
        setAmenities(m.amenities || [])
        setCity(h.membership?.project_city || h.project?.city || null)
        setContact({
          phone: h.project?.resident_portal_contact_phone,
          email: h.project?.resident_portal_contact_email,
        })
      } catch (e) {
        if (!cancelled) setError(e instanceof Error ? e.message : 'שגיאת רשת')
      }
    })()
    return () => {
      cancelled = true
    }
  }, [])

  async function openDoc(id: string) {
    const res = await fetch(`/api/resident/documents/${id}/signed-url`, { method: 'POST' })
    const json = await res.json()
    if (!res.ok) {
      setError(json.error || 'פתיחת מסמך נכשלה')
      return
    }
    window.open(json.url, '_blank', 'noopener,noreferrer')
  }

  const midrag = residentMidragSearchHref({ sectorId, city })
  const visibleAnnouncements = showAllAnnouncements
    ? announcements
    : announcements.slice(0, PREVIEW_LIMIT)
  const visibleDocuments = showAllDocuments ? documents : documents.slice(0, PREVIEW_LIMIT)
  const hiddenAnnouncements = Math.max(0, announcements.length - PREVIEW_LIMIT)
  const hiddenDocuments = Math.max(0, documents.length - PREVIEW_LIMIT)

  return (
    <div style={{ display: 'grid', gap: 14 }}>
      <ResidentPageTitle>מידע הבניין</ResidentPageTitle>
      {error ? <ResidentAlert tone="error">{error}</ResidentAlert> : null}

      <ResidentCard>
        <ResidentSectionTitle>הודעות</ResidentSectionTitle>
        {announcements.length === 0 ? (
          <ResidentMuted>אין הודעות שפורסמו</ResidentMuted>
        ) : (
          <>
            {visibleAnnouncements.map((a) => (
              <div key={a.id} style={{ marginBottom: 12 }}>
                <div style={{ fontWeight: 700 }}>{a.title}</div>
                <p
                  style={{
                    margin: '4px 0 0',
                    whiteSpace: 'pre-wrap',
                    color: residentTheme.colors.textSecondary,
                  }}
                >
                  {a.body}
                </p>
                <TranslateContent parts={[a.title, a.body]} />
              </div>
            ))}
            {announcements.length > PREVIEW_LIMIT ? (
              <button
                type="button"
                onClick={() => setShowAllAnnouncements((v) => !v)}
                style={{
                  ...residentShellStyles.headerAction,
                  width: '100%',
                  marginTop: 4,
                  minHeight: 44,
                }}
              >
                {showAllAnnouncements
                  ? 'הצג פחות הודעות'
                  : `הצג את כל ההודעות (+${hiddenAnnouncements})`}
              </button>
            ) : null}
          </>
        )}
      </ResidentCard>

      <ResidentCard>
        <ResidentSectionTitle>מסמכים</ResidentSectionTitle>
        {documents.length === 0 ? (
          <ResidentMuted>אין מסמכים שפורסמו לדיירים</ResidentMuted>
        ) : (
          <>
            {visibleDocuments.map((d) => (
              <ResidentDocumentPreviewButton
                key={d.id}
                fileName={d.file_name}
                category={d.category}
                onClick={() => void openDoc(d.id)}
              />
            ))}
            {documents.length > PREVIEW_LIMIT ? (
              <button
                type="button"
                onClick={() => setShowAllDocuments((v) => !v)}
                style={{
                  ...residentShellStyles.headerAction,
                  width: '100%',
                  marginTop: 8,
                  minHeight: 44,
                }}
              >
                {showAllDocuments
                  ? 'הצג פחות מסמכים'
                  : `הצג את כל המסמכים (+${hiddenDocuments})`}
              </button>
            ) : null}
          </>
        )}
      </ResidentCard>

      <ResidentCard>
        <ResidentSectionTitle>מתקנים</ResidentSectionTitle>
        {amenities.length === 0 ? (
          <ResidentMuted>לא פורסם מידע על מתקנים</ResidentMuted>
        ) : (
          amenities.map((a) => (
            <div key={a.id} style={{ marginBottom: 10 }}>
              <strong>{a.name}</strong>
              <div style={{ fontSize: 14, color: residentTheme.colors.textSecondary }}>
                היום:{' '}
                {a.today.source === 'none'
                  ? 'לא פורסמו שעות'
                  : a.today.is_closed
                    ? 'סגור'
                    : `${a.today.opens_at}–${a.today.closes_at}`}
              </div>
              {a.guidelines ? (
                <ResidentMuted style={{ marginTop: 4 }}>{a.guidelines}</ResidentMuted>
              ) : null}
            </div>
          ))
        )}
      </ResidentCard>

      <ResidentCard>
        <ResidentSectionTitle>פרטי קשר</ResidentSectionTitle>
        {!contact.phone && !contact.email ? (
          <ResidentMuted>לא פורסמו פרטי קשר</ResidentMuted>
        ) : (
          <div style={{ fontSize: 15 }}>
            {contact.phone ? <div>טלפון: {contact.phone}</div> : null}
            {contact.email ? <div>דוא״ל: {contact.email}</div> : null}
          </div>
        )}
      </ResidentCard>

      {showMidrag ? (
      <ResidentCard>
        <ResidentSectionTitle>חיפוש בעל מקצוע במידרג</ResidentSectionTitle>
        <ResidentMuted style={{ marginBottom: 8 }}>
          נפתח אתר מידרג בלשונית חדשה. אין הזמנה או אישור זמינות דרך BINO.
        </ResidentMuted>
        <label style={residentShellStyles.label}>מקצוע</label>
        <ResidentSelect
          value={sectorId}
          onChange={(e) => setSectorId(Number(e.target.value))}
          style={{ marginBottom: 8 }}
        >
          {SECTORS.map((s) => (
            <option key={s.sectorId} value={s.sectorId}>
              {s.label}
            </option>
          ))}
        </ResidentSelect>
        <ResidentMuted style={{ marginBottom: 8 }}>עיר הפרויקט: {city || 'לא הוגדרה'}</ResidentMuted>
        {midrag.href ? (
          <ResidentPrimaryButton href={midrag.href}>
            {midrag.needsCityPicker ? 'בחירת עיר במידרג' : 'חיפוש במידרג'}
          </ResidentPrimaryButton>
        ) : null}
      </ResidentCard>
      ) : null}
    </div>
  )
}
