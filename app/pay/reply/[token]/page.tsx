'use client'

import { useEffect, useState } from 'react'
import { useParams } from 'next/navigation'
import { automationGet, automationPost, errorText } from '@/app/components/automation/automation-api'
import { job, PublicShell } from '@/app/components/automation/JobActions'

type View = { body: string; options: Array<{ key: string; label: string }>; replied: boolean; can_opt_out: boolean }

export default function ReplyPage() {
  const params = useParams()
  const token = typeof params?.token === 'string' ? decodeURIComponent(params.token) : ''
  const path = `/api/public/automation-reply/${encodeURIComponent(token)}`
  const [view, setView] = useState<View | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [done, setDone] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    automationGet<View>(path).then(setView, (e) => setError(errorText(e)))
  }, [path])

  async function send(body: Record<string, string>) {
    setBusy(true)
    setError(null)
    try {
      setDone((await automationPost<{ message: string }>(path, body, 60_000)).message)
    } catch (e) {
      setError(errorText(e))
    } finally {
      setBusy(false)
    }
  }

  return (
    <PublicShell>
      {!view && !error ? <p style={job.muted}>טוען…</p> : null}
      {view ? <p style={job.text}>{view.body}</p> : null}
      {done ? (
        <p role="status" style={job.ok}>{done}</p>
      ) : view ? (
        <div style={job.stack}>
          {view.options.map((o, i) => (
            <button key={o.key} type="button" style={i === 0 ? job.primary : job.secondary} disabled={busy} onClick={() => void send({ action: 'reply', choice: o.key })}>
              {o.label}
            </button>
          ))}
          {busy ? <p role="status" style={job.muted}>שולח…</p> : null}
          {!view.options.length ? <p style={job.muted}>{view.replied ? 'כבר קיבלנו את התשובה שלך.' : 'פג תוקף ההודעה הזו.'}</p> : null}
        </div>
      ) : null}
      {error ? <p role="alert" style={job.error}>{error}</p> : null}
      {view?.can_opt_out ? (
        <button type="button" style={job.link} disabled={busy} onClick={() => window.confirm('להסיר אתכם מהודעות אוטומטיות של הבניין?') && void send({ action: 'opt_out' })}>
          הסרה מהודעות אוטומטיות
        </button>
      ) : null}
    </PublicShell>
  )
}
