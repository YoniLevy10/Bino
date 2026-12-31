'use client'
import { uiIntlLocale } from '@/lib/i18n/runtime'

import { useCallback, useEffect, useState } from 'react'
import { theme } from '@/app/components/ui'
import { LoadingButton } from '@/app/components/LoadingButton'
import type { ClientRow } from './types'

type ActivationClient = Pick<
  ClientRow,
  'id' | 'name' | 'activation_status' | 'activation_notes' | 'signup_intent' | 'admin_email'
>

export function ClientActivationQueuePanel({
  onOpenClient,
}: {
  onOpenClient: (id: string) => void
}) {
  const [rows, setRows] = useState<ActivationClient[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')

  const load = useCallback(async () => {
    setLoading(true)
    setError('')
    try {
      const res = await fetch('/api/superadmin/stats', { credentials: 'same-origin' })
      const json = (await res.json()) as { clients?: ActivationClient[]; error?: string }
      if (!res.ok) throw new Error(json.error || 'טעינה נכשלה')
      const pending = (json.clients ?? []).filter((c) => c.activation_status !== 'active')
      setRows(pending)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'שגיאה')
      setRows([])
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void load()
  }, [load])

  if (loading) return <p className="sa-empty">טוען תור הפעלה…</p>
  if (error) return <p className="sa-error">{error}</p>
  if (rows.length === 0) return <p className="sa-empty">אין לקוחות ממתינים להפעלה</p>

  return (
    <div className="sa-activation-queue">
      <p className="sa-hint">לקוחות שאינם במצב active — דורשים בדיקה ואישור ידני לפני חיוב.</p>
      <ul className="sa-activation-list">
        {rows.map((c) => (
          <li key={c.id} className="sa-activation-row">
            <div>
              <strong>{c.name}</strong>
              <div style={{ fontSize: 13, color: theme.colors.textMuted }}>
                {c.admin_email ?? 'ללא אימייל'} · {c.activation_status}
                {c.signup_intent ? ` · ${c.signup_intent}` : ''}
              </div>
            </div>
            <button type="button" className="sa-quick-btn" onClick={() => onOpenClient(c.id)}>
              פתח
            </button>
          </li>
        ))}
      </ul>
    </div>
  )
}

export function ClientActivationReviewPanel({
  client,
  onSaved,
}: {
  client: ClientRow
  onSaved: () => void
}) {
  const [status, setStatus] = useState<'active' | 'needs_info' | 'rejected'>('active')
  const [notes, setNotes] = useState(client.activation_notes ?? '')
  const [seedNav, setSeedNav] = useState(true)
  const [manualBillOk, setManualBillOk] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [success, setSuccess] = useState('')

  const isPending = client.activation_status !== 'active'

  async function save() {
    if (status === 'active' && !manualBillOk) {
      setError('סמנו שבוצע חיוב/הסדר ידני לפני אישור')
      return
    }
    setSaving(true)
    setError('')
    setSuccess('')
    try {
      const res = await fetch(`/api/superadmin/client/${client.id}/activation`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'same-origin',
        body: JSON.stringify({
          status,
          notes: notes.trim() || null,
          seedTicketsHubNav: status === 'active' ? seedNav : false,
        }),
      })
      const json = (await res.json()) as { error?: string }
      if (!res.ok) throw new Error(json.error || 'שמירה נכשלה')
      setSuccess('נשמר')
      onSaved()
    } catch (e) {
      setError(e instanceof Error ? e.message : 'שגיאה')
    } finally {
      setSaving(false)
    }
  }

  if (!isPending) {
    return (
      <p className="sa-hint">
        לקוח פעיל
        {client.activated_at
          ? ` מאז ${new Date(client.activated_at).toLocaleString(uiIntlLocale())}`
          : ''}
        .
      </p>
    )
  }

  return (
    <div className="sa-form-stack">
      <p className="sa-hint">
        מצב נוכחי: <strong>{client.activation_status}</strong>
        {client.signup_intent ? ` · כוונת הרשמה: ${client.signup_intent}` : ''}
      </p>
      <label className="sa-field">
        <span>סטטוס הפעלה</span>
        <select className="sa-input" value={status} onChange={(e) => setStatus(e.target.value as typeof status)}>
          <option value="active">active — אישור והפעלה</option>
          <option value="needs_info">needs_info — חסר מידע</option>
          <option value="rejected">rejected — דחייה</option>
        </select>
      </label>
      <label className="sa-field">
        <span>הערות פנימיות / למנהל</span>
        <textarea
          className="sa-input"
          rows={3}
          value={notes}
          onChange={(e) => setNotes(e.target.value)}
          placeholder="יוצגו למנהל במסך אונבורדינג כשצריך מידע"
        />
      </label>
      {status === 'active' ? (
        <>
          <label className="sa-toggle-row">
            <input type="checkbox" checked={seedNav} onChange={(e) => setSeedNav(e.target.checked)} />
            <span>זריעת תפריט מוקד תקלות (getTicketsHubNavFeatures)</span>
          </label>
          <label className="sa-toggle-row">
            <input
              type="checkbox"
              checked={manualBillOk}
              onChange={(e) => setManualBillOk(e.target.checked)}
            />
            <span>אישרתי חיוב ידני / הסדר מסחרי מול הלקוח</span>
          </label>
        </>
      ) : null}
      {error ? <p className="sa-error">{error}</p> : null}
      {success ? <p className="sa-hint">{success}</p> : null}
      <LoadingButton onClick={save} loading={saving} loadingText="שומר…">
        שמירת סטטוס הפעלה
      </LoadingButton>
    </div>
  )
}