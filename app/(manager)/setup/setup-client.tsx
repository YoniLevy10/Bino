'use client'

import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react'
import { useRouter } from 'next/navigation'
import { QRCodeCanvas } from 'qrcode.react'
import { fetchWithTimeout, MUTATION_FETCH_TIMEOUT_MS } from '@/lib/shared/fetch-with-timeout'
import { resolveBinoClientIdForBrowser } from '@/lib/bamakor-client'
import { getClientPublicOrigin } from '@/lib/shared/public-origin'
import { toast } from '@/lib/errors/error-handler'
import { isBinoIosShell } from '@/lib/native-shell'
import { saveGeneratedFile } from '@/lib/shared/app-file-actions'
import { ResidentReportGuide, residentReportShareText, shareReportHref, wasResidentGuideSeen } from '@/app/components/onboarding/ResidentReportGuide'
import { Button, Card, PageHeader, theme } from '@/app/components/ui'
import { useTenantProjectsList } from '@/lib/hooks/use-projects-list'

type CreatedProject = {
  id: string
  name: string
  project_code: string
  client_id: string
}

export function FirstBuildingSetupClient() {
  const router = useRouter()
  const { projects, hasData, refetch } = useTenantProjectsList()
  const [address, setAddress] = useState('')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [created, setCreated] = useState<CreatedProject | null>(null)
  const [clientId, setClientId] = useState('')
  const [guide, setGuide] = useState<'auto' | 'open' | 'closed'>('auto')
  const [canShare, setCanShare] = useState(false)
  const qrRef = useRef<HTMLCanvasElement>(null)

  useEffect(() => {
    setCanShare(typeof navigator.share === 'function' && (isBinoIosShell() || navigator.maxTouchPoints > 0))
    void resolveBinoClientIdForBrowser().then(setClientId).catch(() => setClientId(''))
  }, [])

  const existing = hasData && projects.length > 0 ? projects[0] : null
  const activeProject = useMemo(() => {
    if (created) return created
    if (!existing) return null
    return {
      id: existing.id,
      name: existing.name,
      project_code: existing.project_code || '',
      client_id: existing.client_id || clientId,
    }
  }, [created, existing, clientId])

  const reportLink = useMemo(() => {
    if (!activeProject?.project_code || !activeProject.client_id) return ''
    return `${getClientPublicOrigin()}/report?project=${encodeURIComponent(activeProject.project_code)}&client=${encodeURIComponent(activeProject.client_id)}`
  }, [activeProject])

  async function onSubmit(e: FormEvent) {
    e.preventDefault()
    const trimmed = address.trim()
    if (!trimmed) {
      setError('נא להזין כתובת בניין')
      return
    }
    setSaving(true)
    setError('')
    try {
      const res = await fetchWithTimeout(
        '/api/create-project',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ address: trimmed }),
        },
        MUTATION_FETCH_TIMEOUT_MS
      )
      const json = (await res.json().catch(() => ({}))) as {
        error?: string
        project?: CreatedProject
      }
      if (!res.ok || !json.project) {
        throw new Error(typeof json.error === 'string' ? json.error : 'יצירת הבניין נכשלה')
      }
      setCreated({
        id: json.project.id,
        name: json.project.name,
        project_code: json.project.project_code,
        client_id: json.project.client_id || clientId,
      })
      await refetch()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'יצירת הבניין נכשלה')
    } finally {
      setSaving(false)
    }
  }

  async function copyLink() {
    if (!reportLink) return
    try {
      await navigator.clipboard.writeText(reportLink)
      toast.success('קישור הדיווח הועתק')
    } catch {
      toast.error('ההעתקה נכשלה')
    }
  }

  return (
    <div dir="rtl" style={{ padding: '24px 20px 40px', maxWidth: 720, margin: '0 auto' }}>
      <PageHeader
        title={activeProject ? 'הקישור לדיירים מוכן' : 'הוסיפו את הבניין הראשון'}
        subtitle={
          activeProject
            ? 'שלחו לדיירים את הקישור או הדפיסו את הקוד. הם מדווחים בטופס, בלי אפליקציה.'
            : 'מספיקה כתובת. אחר כך תקבלו QR וקישור דיווח.'
        }
      />

      {!activeProject ? (
        <Card>
          <form onSubmit={(e) => void onSubmit(e)} style={{ display: 'grid', gap: 14 }}>
            <label style={{ display: 'grid', gap: 6, fontSize: 14 }}>
              <span>כתובת הבניין</span>
              <input
                value={address}
                onChange={(e) => setAddress(e.target.value)}
                placeholder="לדוגמה: הרצל 10, תל אביב"
                autoComplete="street-address"
                style={{
                  height: 44,
                  borderRadius: 10,
                  border: `1px solid ${theme.colors.border}`,
                  padding: '0 12px',
                  fontSize: 16,
                }}
              />
            </label>
            {error ? <p style={{ margin: 0, color: '#B91C1C' }}>{error}</p> : null}
            <Button type="submit" disabled={saving}>
              {saving ? 'יוצר…' : 'יצירת קישור דיווח'}
            </Button>
          </form>
        </Card>
      ) : (
        <Card>
          <div style={{ display: 'grid', gap: 16, justifyItems: 'center', textAlign: 'center' }}>
            <p style={{ margin: 0, fontWeight: 600 }}>{activeProject.name}</p>
            {reportLink ? (
              <QRCodeCanvas ref={qrRef} value={reportLink} size={220} includeMargin level="M" />
            ) : null}
            <p style={{ margin: 0, fontSize: 14, color: theme.colors.textMuted, wordBreak: 'break-all' }}>
              {reportLink}
            </p>
            <p style={{ margin: 0, fontSize: 14 }}>
              לדייר: סרקו את הקוד או פתחו את הקישור, תארו את התקלה ושלחו.
            </p>
            <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', justifyContent: 'center' }}>
              <Button type="button" onClick={() => void copyLink()}>
                העתקת קישור
              </Button>
              {canShare && reportLink ? (
                <Button
                  type="button"
                  variant="secondary"
                  onClick={() => void navigator.share({ text: residentReportShareText(reportLink, activeProject.name) }).catch(() => {})}
                >
                  שיתוף
                </Button>
              ) : null}
              {reportLink ? (
                <Button
                  type="button"
                  variant="secondary"
                  onClick={() => {
                    const png = qrRef.current?.toDataURL('image/png')
                    const name = activeProject.name.replace(/[\\/:*?"<>|]+/g, '').trim() || 'building'
                    if (png) saveGeneratedFile(png, `${name}-qr.png`)
                  }}
                >
                  שמירת QR
                </Button>
              ) : null}
              {reportLink ? (
                <a
                  href={shareReportHref(reportLink, activeProject.name)}
                  target="_blank"
                  rel="noreferrer"
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    minHeight: 40,
                    padding: '0 14px',
                    borderRadius: 10,
                    border: `1px solid ${theme.colors.border}`,
                    color: theme.colors.textPrimary,
                    fontSize: 14,
                    fontWeight: 600,
                    textDecoration: 'none',
                  }}
                >
                  שליחה לקבוצת וואטסאפ
                </a>
              ) : null}
              <Button type="button" variant="secondary" onClick={() => router.push('/dashboard')}>
                ללוח הבקרה
              </Button>
            </div>
            <button
              type="button"
              onClick={() => setGuide('open')}
              style={{ border: 0, background: 'none', color: theme.colors.primary, fontSize: 14, fontWeight: 600, cursor: 'pointer' }}
            >
              איך הדיירים מדווחים?
            </button>
            {guide === 'open' || (guide === 'auto' && !wasResidentGuideSeen(activeProject.client_id)) ? (
              <ResidentReportGuide
                reportLink={reportLink}
                buildingName={activeProject.name}
                scope={activeProject.client_id}
                onClose={() => setGuide('closed')}
              />
            ) : null}
          </div>
        </Card>
      )}
    </div>
  )
}
