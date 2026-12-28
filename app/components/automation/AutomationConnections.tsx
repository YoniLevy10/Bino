'use client'

import { useCallback, useEffect, useState } from 'react'
import { Button, Card, theme } from '@/app/components/ui'
import { toast } from '@/lib/errors/error-handler'
import { automationGet, automationPost, errorText, formatWhen } from './automation-api'
import { ui } from './automation-styles'

type Mailbox = { id: string; provider: 'gmail' | 'outlook'; email_address: string | null; status: string; last_synced_at: string | null; last_error: string | null }
type Finance = {
  sync_enabled: boolean
  connections: Array<{ id: string; project_id: string | null; provider: string; external_company_id: string; is_test: boolean; is_active: boolean; card_payments_enabled: boolean }>
  outbox: Array<{ id: string; operation: string; status: string; last_error: string | null; created_at: string; result: { url?: string } | null }>
}

const MAIL_STATUS: Record<string, string> = { pending: 'ממתין להתחברות', active: 'מחובר', error: 'צריך להתחבר מחדש' }
const OUTBOX_STATUS: Record<string, string> = { pending: 'ממתין', in_flight: 'בשליחה', done: 'הושלם', failed: 'נכשל', uncertain: 'לא ודאי' }

export function AutomationConnections({
  projects,
  isAdmin,
  canWrite,
}: {
  projects: Array<{ id: string; name: string }>
  isAdmin: boolean
  canWrite: boolean
}) {
  const [mail, setMail] = useState<{ enabled: boolean; mailboxes: Mailbox[] } | null>(null)
  const [finance, setFinance] = useState<Finance | null>(null)
  const [busy, setBusy] = useState(false)
  const [companyId, setCompanyId] = useState('')
  const [apiKey, setApiKey] = useState('')
  const [scope, setScope] = useState('')

  const load = useCallback(async () => {
    const [m, f] = await Promise.allSettled([
      automationGet<{ enabled: boolean; mailboxes: Mailbox[] }>('/api/automation/mailboxes'),
      automationGet<Finance>('/api/automation/finance'),
    ])
    if (m.status === 'fulfilled') setMail(m.value)
    if (f.status === 'fulfilled') setFinance(f.value)
  }, [])

  useEffect(() => {
    void load()
  }, [load])

  async function run(fn: () => Promise<void>) {
    setBusy(true)
    try {
      await fn()
      await load()
    } catch (e) {
      toast.error(errorText(e))
    } finally {
      setBusy(false)
    }
  }

  const connectMail = (provider: 'gmail' | 'outlook') =>
    run(async () => {
      const { url } = await automationPost<{ url: string }>('/api/automation/mailboxes', { action: 'connect', provider })
      window.location.assign(url)
    })

  const projectName = (id: string | null) => (id ? projects.find((p) => p.id === id)?.name ?? 'בניין' : 'כל החברה')

  return (
    <div style={ui.stack}>
      <Card title="תיבות מייל להוצאות" subtitle="BINO קוראת חשבוניות מצורפות ומשייכת אותן לבניין המתאים">
        <div style={ui.stack}>
          {!mail ? <p style={ui.muted}>טוען…</p> : !mail.enabled ? (
            <p style={ui.muted}>חיבור תיבות מייל עדיין לא הופעל בפלטפורמה.</p>
          ) : (
            <>
              {mail.mailboxes.map((b) => (
                <div key={b.id} style={ui.between}>
                  <div>
                    <p style={ui.title} dir="auto">{b.email_address || (b.provider === 'gmail' ? 'Gmail' : 'Outlook')}</p>
                    <p style={{ ...ui.muted, color: b.status === 'error' ? theme.colors.error : theme.colors.textMuted }}>
                      {MAIL_STATUS[b.status] ?? b.status}
                      {b.last_synced_at ? ` · נבדק ${formatWhen(b.last_synced_at)}` : ''}
                    </p>
                  </div>
                  {isAdmin ? (
                    <div style={ui.row}>
                      {b.status !== 'active' ? (
                        <Button size="sm" disabled={busy} onClick={() => void run(async () => { await automationPost('/api/automation/mailboxes', { action: 'refresh', mailbox_id: b.id }) })}>
                          בדיקת חיבור
                        </Button>
                      ) : null}
                      <Button size="sm" variant="ghost" disabled={busy} onClick={() => void run(async () => { await automationPost('/api/automation/mailboxes', { action: 'disconnect', mailbox_id: b.id }) })}>
                        ניתוק
                      </Button>
                    </div>
                  ) : null}
                </div>
              ))}
              <div style={ui.row}>
                {isAdmin ? (
                  <>
                    <Button variant="primary" size="sm" disabled={busy} onClick={() => void connectMail('gmail')}>חיבור Gmail</Button>
                    <Button size="sm" disabled={busy} onClick={() => void connectMail('outlook')}>חיבור Outlook</Button>
                  </>
                ) : null}
                {canWrite && mail.mailboxes.some((b) => b.status === 'active') ? (
                  <Button size="sm" disabled={busy} onClick={() => void run(async () => {
                    const r = await automationPost<{ ingested: number }>('/api/automation/mailboxes', { action: 'sync' }, 300_000)
                    toast.success(r.ingested ? `נקלטו ${r.ingested} מסמכים` : 'לא נמצאו מסמכים חדשים')
                  })}>
                    בדיקה עכשיו
                  </Button>
                ) : null}
              </div>
              <p style={ui.muted}>רק מסמכים שזוהו כשייכים לבניין שבו הופעלה קליטת הוצאות נשמרים.</p>
            </>
          )}
        </div>
      </Card>

      <Card title="הוצאות מ־WhatsApp" subtitle="מנהל או עובד שולח תמונה או PDF למספר ה־WhatsApp של החברה">
        <p style={ui.muted}>
          מוסיפים לקובץ את הכיתוב <b>הוצאה</b> ואחריו שם הבניין, למשל: הוצאה {projects[0]?.name ?? 'הרצל 10'}.
        </p>
      </Card>

      <Card title="SUMIT" subtitle="תשלומי אשראי והעברת הוצאות להנהלת החשבונות">
        <div style={ui.stack}>
          {finance && !finance.sync_enabled ? (
            <p style={ui.muted}>הסנכרון מול ספקי תשלום כבוי כרגע בפלטפורמה. אפשר לחבר חשבון, אבל שום דבר לא יישלח עד להפעלה.</p>
          ) : null}
          {finance?.connections.map((c) => (
            <div key={c.id} style={{ ...ui.item, ...ui.stack }}>
              <div style={ui.row}>
                <p style={ui.title}>{projectName(c.project_id)}</p>
                <span style={ui.chip}>{c.external_company_id}</span>
                {c.is_test ? <span style={{ ...ui.chip, background: theme.colors.warningMuted, color: theme.colors.warning }}>חשבון בדיקות</span> : null}
              </div>
              <label style={ui.check}>
                <input type="checkbox" checked={c.is_active} disabled={!isAdmin || busy}
                  onChange={(e) => { const v = e.target.checked; void run(async () => { await automationPost('/api/automation/finance', { action: 'update', connection_id: c.id, is_active: v }) }) }} />
                חיבור פעיל
              </label>
              <label style={ui.check}>
                <input type="checkbox" checked={c.card_payments_enabled} disabled={!isAdmin || busy}
                  onChange={(e) => { const v = e.target.checked; void run(async () => { await automationPost('/api/automation/finance', { action: 'update', connection_id: c.id, card_payments_enabled: v }) }) }} />
                לאפשר לדיירים לשלם באשראי
              </label>
            </div>
          ))}
          {isAdmin ? (
            <>
              <div style={ui.grid}>
                <label style={ui.label}>
                  עבור
                  <select style={ui.input} value={scope} onChange={(e) => setScope(e.target.value)}>
                    <option value="">כל החברה</option>
                    {projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
                  </select>
                </label>
                <label style={ui.label}>
                  מזהה חברה
                  <input style={ui.input} dir="ltr" inputMode="numeric" value={companyId} onChange={(e) => setCompanyId(e.target.value.replace(/\D/g, ''))} />
                </label>
                <label style={ui.label}>
                  מפתח API
                  <input style={ui.input} dir="ltr" type="password" autoComplete="off" value={apiKey} onChange={(e) => setApiKey(e.target.value)} />
                </label>
              </div>
              <div>
                <Button variant="primary" size="sm" disabled={busy || !companyId || apiKey.trim().length < 16}
                  onClick={() => void run(async () => {
                    await automationPost('/api/automation/finance', { action: 'connect', provider: 'sumit', project_id: scope || null, company_id: Number(companyId), api_key: apiKey.trim(), is_active: true })
                    setApiKey('')
                    setCompanyId('')
                    toast.success('SUMIT חובר')
                  })}>
                  חיבור SUMIT
                </Button>
              </div>
            </>
          ) : null}
          {finance?.outbox.length ? (
            <ul style={ui.list}>
              {finance.outbox.slice(0, 10).map((o) => (
                <li key={o.id} style={{ ...ui.item, ...ui.between }}>
                  <span style={{ fontSize: 14 }}>{o.operation === 'expense' ? 'הוצאה' : 'קישור תשלום'}</span>
                  <span style={ui.muted}>{OUTBOX_STATUS[o.status] ?? o.status} · {formatWhen(o.created_at)}</span>
                </li>
              ))}
            </ul>
          ) : null}
        </div>
      </Card>
    </div>
  )
}
