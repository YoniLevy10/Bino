'use client'

import { useCallback, useEffect, useState } from 'react'
import { useParams } from 'next/navigation'
import { automationGet, automationPost, errorText } from '@/app/components/automation/automation-api'
import { job, PublicShell, QUOTE_STATUS, QuoteForm, VisitForm } from '@/app/components/automation/JobActions'

type View = {
  status: string
  vendor: string
  ticket_number: number
  description: string | null
  building: string
  address: string | null
  reporter_phone: string | null
  quote: { amount: number; status: string; description: string | null } | null
  can_quote: boolean
  can_schedule: boolean
}

export default function VendorJobPage() {
  const params = useParams()
  const token = typeof params?.token === 'string' ? params.token : ''
  const path = `/api/public/vendor-job/${encodeURIComponent(token)}`
  const [view, setView] = useState<View | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [closed, setClosed] = useState(false)
  const [busy, setBusy] = useState(false)
  const [note, setNote] = useState('')

  const load = useCallback(async () => {
    try {
      setView(await automationGet<View>(path))
    } catch (e) {
      setError(errorText(e))
    }
  }, [path])
  useEffect(() => {
    void load()
  }, [load])

  async function act(body: Record<string, unknown>, message: string) {
    setBusy(true)
    setError(null)
    setNotice(null)
    try {
      const res = await automationPost<{ message?: string; status?: string }>(path, body, 60_000)
      setNotice(res.message ?? (res.status ? `ההצעה ${QUOTE_STATUS[res.status] ?? 'נשלחה'}.` : message))
      if (body.action === 'decline') setClosed(true)
      else await load()
      return true
    } catch (e) {
      setError(errorText(e))
      return false
    } finally {
      setBusy(false)
    }
  }

  if (closed) return <PublicShell><p role="status" style={job.ok}>{notice}</p></PublicShell>
  return (
    <PublicShell>
      {!view && !error ? <p style={job.muted}>טוען…</p> : null}
      {view ? (
        <>
          <h1 style={job.title}>תקלה #{view.ticket_number} · {view.building}</h1>
          {view.address ? <p style={job.muted}>{view.address}</p> : null}
          <p style={job.text}>{view.description || 'ללא תיאור'}</p>
          {view.reporter_phone ? <a href={`tel:${view.reporter_phone}`} style={{ color: '#007AFF', fontWeight: 600 }}>התקשרות למדווח</a> : null}
          {notice ? <p role="status" style={job.ok}>{notice}</p> : null}
          {view.status === 'offered' ? (
            <div style={job.stack}>
              <button type="button" style={job.primary} disabled={busy} onClick={() => void act({ action: 'accept' }, 'התקלה אושרה.')}>אני לוקח את התקלה</button>
              <button type="button" style={job.secondary} disabled={busy} onClick={() => void act({ action: 'decline' }, 'תודה על העדכון.')}>לא יכול לטפל</button>
            </div>
          ) : null}
          {view.status === 'completed' ? <p style={job.ok}>התקלה סומנה כטופלה. תודה.</p> : null}
          {view.status === 'accepted' ? (
            <>
              {view.can_quote ? (
                <section style={job.section}>
                  <h2 style={job.heading}>הצעת מחיר</h2>
                  {view.quote ? <p style={job.muted}>₪{Number(view.quote.amount)} · {QUOTE_STATUS[view.quote.status]}</p> : null}
                  {view.quote?.status !== 'approved' ? <QuoteForm busy={busy} onSubmit={(amount, description) => act({ action: 'quote', amount, description: description || undefined }, 'ההצעה נשלחה.')} /> : null}
                </section>
              ) : null}
              {view.can_schedule ? (
                <section style={job.section}>
                  <h2 style={job.heading}>תיאום ביקור</h2>
                  <VisitForm busy={busy} onSubmit={(slots) => act({ action: 'visit', slots }, 'המועדים נשלחו לתיאום.')} />
                </section>
              ) : null}
              <section style={job.section}>
                <h2 style={job.heading}>סיום טיפול</h2>
                <textarea style={job.input} aria-label="מה בוצע" placeholder="מה בוצע" rows={2} maxLength={1000} value={note} onChange={(e) => setNote(e.target.value)} />
                <button type="button" style={job.primary} disabled={busy} onClick={() => void act({ action: 'complete', note: note.trim() || undefined }, 'תודה.')}>סיימתי את הטיפול</button>
              </section>
            </>
          ) : null}
        </>
      ) : null}
      {error ? <p role="alert" style={job.error}>{error}</p> : null}
    </PublicShell>
  )
}
