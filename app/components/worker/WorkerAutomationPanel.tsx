'use client'

import { useCallback, useEffect, useState } from 'react'
import { automationGet, automationPost, errorText, formatWhen, toBase64 } from '@/app/components/automation/automation-api'
import { job, QUOTE_STATUS, QuoteForm, VisitForm } from '@/app/components/automation/JobActions'
import { toast } from '@/lib/errors/error-handler'

type State = {
  enabled: boolean
  features?: { offer: boolean; quote: boolean; visit: boolean; expense: boolean }
  quote?: { amount: number; status: string } | null
  visit?: { status: string; chosen_at: string | null } | null
}

type Panel = 'quote' | 'visit' | 'expense' | null

/** Phone photos are often larger than the upload limit. */
async function shrink(file: File): Promise<File> {
  if (!file.type.startsWith('image/') || file.size < 1_500_000) return file
  try {
    const bitmap = await createImageBitmap(file)
    const scale = Math.min(1, 2000 / Math.max(bitmap.width, bitmap.height))
    const canvas = document.createElement('canvas')
    canvas.width = Math.round(bitmap.width * scale)
    canvas.height = Math.round(bitmap.height * scale)
    canvas.getContext('2d')?.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
    bitmap.close()
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.85))
    return blob ? new File([blob], `${file.name.replace(/\.[^.]+$/, '')}.jpg`, { type: 'image/jpeg' }) : file
  } catch {
    return file
  }
}

export function WorkerAutomationPanel({ token, ticketId, onChanged }: { token: string; ticketId: string; onChanged: () => void }) {
  const [state, setState] = useState<State | null>(null)
  const [panel, setPanel] = useState<Panel>(null)
  const [busy, setBusy] = useState(false)
  const [vendor, setVendor] = useState('')
  const [file, setFile] = useState<File | null>(null)

  const load = useCallback(async () => {
    const qs = new URLSearchParams({ token, ticket_id: ticketId })
    setState(await automationGet<State>(`/api/worker/automation?${qs}`).catch(() => null))
  }, [token, ticketId])
  useEffect(() => {
    void load()
  }, [load])

  async function act(body: Record<string, unknown>, message: string) {
    setBusy(true)
    try {
      const res = await automationPost<{ message?: string; status?: string }>('/api/worker/automation', { token, ticket_id: ticketId, ...body }, 60_000)
      const quote = body.action === 'quote' && res.status ? `ההצעה ${QUOTE_STATUS[res.status] ?? 'נשלחה'}` : null
      toast.success(res.message ?? quote ?? (res.status === 'duplicate' ? 'המסמך הזה כבר נקלט' : message))
      setPanel(null)
      if (body.action === 'accept' || body.action === 'decline') onChanged()
      if (body.action !== 'decline') await load()
      return true
    } catch (e) {
      toast.error(errorText(e))
      return false
    } finally {
      setBusy(false)
    }
  }

  async function upload() {
    if (!file) return
    const ready = await shrink(file)
    if (ready.size > 3_000_000) {
      toast.error('הקובץ גדול מדי (עד 3MB)')
      return
    }
    const name = vendor.trim()
    const ok = await act(
      { action: 'expense', filename: ready.name, vendor_name: name.length >= 2 ? name : undefined, content_base64: await toBase64(ready) },
      'ההוצאה נקלטה'
    )
    if (ok) {
      setFile(null)
      setVendor('')
    }
  }

  const f = state?.features
  if (!state?.enabled || !f) return null
  const toggle = (p: Panel) => setPanel(panel === p ? null : p)

  return (
    <section aria-label="פעולות נוספות לתקלה" style={{ ...job.section, margin: '12px 0' }}>
      {f.offer ? (
        <div style={job.stack}>
          <p style={job.heading}>התקלה הוצעה לך</p>
          <div style={job.row}>
            <button type="button" style={job.primary} disabled={busy} onClick={() => void act({ action: 'accept' }, 'התקלה אושרה')}>אני לוקח</button>
            <button type="button" style={job.secondary} disabled={busy} onClick={() => void act({ action: 'decline' }, 'התקלה הועברה')}>לא יכול</button>
          </div>
        </div>
      ) : null}
      {state.visit ? <p style={job.muted}>{state.visit.chosen_at ? `ביקור מתואם: ${formatWhen(state.visit.chosen_at)}` : 'ממתין לבחירת מועד של הדייר'}</p> : null}
      {state.quote ? <p style={job.muted}>הצעת מחיר ₪{Number(state.quote.amount)} · {QUOTE_STATUS[state.quote.status]}</p> : null}
      <div style={job.row}>
        {f.visit ? <button type="button" style={job.secondary} aria-expanded={panel === 'visit'} onClick={() => toggle('visit')}>תיאום ביקור</button> : null}
        {f.quote ? <button type="button" style={job.secondary} aria-expanded={panel === 'quote'} onClick={() => toggle('quote')}>הצעת מחיר</button> : null}
        {f.expense ? <button type="button" style={job.secondary} aria-expanded={panel === 'expense'} onClick={() => toggle('expense')}>צירוף הוצאה</button> : null}
      </div>
      {panel === 'visit' ? <VisitForm busy={busy} onSubmit={(slots) => act({ action: 'visit', slots }, 'המועדים נשלחו לתיאום')} /> : null}
      {panel === 'quote' ? <QuoteForm busy={busy} onSubmit={(amount, description) => act({ action: 'quote', amount, description: description || undefined }, 'ההצעה נשלחה')} /> : null}
      {panel === 'expense' ? (
        <div style={job.stack}>
          <input style={job.input} aria-label="שם הספק" placeholder="שם הספק (לא חובה)" maxLength={200} value={vendor} onChange={(e) => setVendor(e.target.value)} />
          <input type="file" aria-label="קובץ החשבונית" accept="image/*,application/pdf" onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
          <button type="button" style={job.secondary} disabled={busy || !file} onClick={() => void upload()}>{busy ? 'שולח…' : 'שליחת החשבונית'}</button>
        </div>
      ) : null}
    </section>
  )
}
