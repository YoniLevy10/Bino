'use client'

import { useCallback, useEffect, useState } from 'react'
import { Button, Card, theme } from '@/app/components/ui'
import { toast } from '@/lib/errors/error-handler'
import { postMailConnectToNativeShell, supportsNativeMailConnect } from '@/lib/native-shell'
import { automationGet, automationPost, errorText, formatWhen } from './automation-api'
import { ui } from './automation-styles'

type Mailbox = { id: string; provider: 'gmail' | 'outlook'; email_address: string | null; status: string; last_synced_at: string | null; last_error: string | null }
type Finance = {
  sync_enabled: boolean
  connections: Array<{ id: string; project_id: string | null; provider: string; external_company_id: string; is_test: boolean; is_active: boolean; card_payments_enabled: boolean; documents_final: boolean; standing_orders_enabled: boolean }>
  outbox: Array<{ id: string; operation: string; status: string; last_error: string | null; created_at: string; result: { url?: string } | null; entity_id: string; label?: string; voided?: boolean }>
}

const MAIL_STATUS: Record<string, string> = { pending: 'ממתין להתחברות', active: 'מחובר', error: 'צריך להתחבר מחדש' }
const OPERATION: Record<string, string> = { expense: 'הוצאה', card_link: 'קישור תשלום', receipt: 'קבלה', cancel: 'ביטול מסמך', card_charge: 'חיוב הוראת קבע' }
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
  const [consent, setConsent] = useState<'gmail' | 'outlook' | null>(null)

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

  const pending = Boolean(isAdmin && mail?.mailboxes.some((b) => b.status === 'pending'))
  useEffect(() => {
    if (!pending) return
    let active = true
    const check = async () => {
      if (document.visibilityState !== 'visible') return
      const r = await automationPost<{ connected: number }>('/api/automation/mailboxes', { action: 'refresh_pending' }).catch(() => null)
      if (active && r?.connected) {
        toast.success('תיבת המייל חוברה')
        void load()
      }
    }
    void check()
    document.addEventListener('visibilitychange', check)
    window.addEventListener('focus', check)
    return () => {
      active = false
      document.removeEventListener('visibilitychange', check)
      window.removeEventListener('focus', check)
    }
  }, [pending, load])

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
      const native = supportsNativeMailConnect()
      const { url } = await automationPost<{ url: string }>('/api/automation/mailboxes', { action: 'connect', provider, native })
      setConsent(null)
      if (!(native && postMailConnectToNativeShell(url))) window.location.assign(url)
    })

  const active = finance?.connections.filter((c) => c.is_active) ?? []
  const own = new Set(active.map((c) => c.project_id).filter(Boolean))
  const shared = active.some((c) => !c.project_id) ? projects.filter((p) => !own.has(p.id)).length : 0
  const companies = active.map((c) => c.external_company_id)
  const duplicateCompany = new Set(companies).size < companies.length
  const update = (id: string, patch: Record<string, boolean>) =>
    void run(async () => {
      await automationPost('/api/automation/finance', { action: 'update', connection_id: id, ...patch })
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
                    <Button variant="primary" size="sm" disabled={busy} onClick={() => setConsent('gmail')}>חיבור Gmail</Button>
                    <Button size="sm" disabled={busy} onClick={() => setConsent('outlook')}>חיבור Outlook</Button>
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
              {consent ? (
                <div role="dialog" aria-label="לפני חיבור תיבת המייל" style={{ ...ui.stack, padding: 14, borderRadius: 10, border: `1px solid ${theme.colors.border}` }}>
                  <p style={ui.title}>מה BINO קוראת בתיבת המייל</p>
                  <ul style={{ ...ui.muted, paddingInlineStart: 18 }}>
                    <li>הגישה היא לקריאה בלבד. BINO לא שולחת, לא מוחקת ולא משנה הודעות.</li>
                    <li>נסרקות הודעות עם קבצים מצורפים או עם נושא של חשבונית או קבלה.</li>
                    <li>נשמרים רק מסמכים שזוהו כהוצאה, יחד עם השולח והנושא.</li>
                    <li>החיבור עובר דרך ספק החיבורים Composio, ואפשר לנתק אותו בכל רגע.</li>
                  </ul>
                  <div style={ui.row}>
                    <Button variant="primary" size="sm" disabled={busy} onClick={() => void connectMail(consent)}>הבנתי, להמשך</Button>
                    <Button variant="ghost" size="sm" disabled={busy} onClick={() => setConsent(null)}>ביטול</Button>
                  </div>
                </div>
              ) : null}
              <p style={ui.muted}>חשבונית שלא זוהה לה בניין תגיע לתור לבחירת בניין.</p>
            </>
          )}
        </div>
      </Card>

      <Card title="הוצאות מ־WhatsApp" subtitle="מנהל או עובד שולח תמונה או PDF למספר ה־WhatsApp של החברה">
        <p style={ui.muted}>
          מוסיפים לקובץ את הכיתוב <b>הוצאה</b> ואחריו שם הבניין, למשל: הוצאה {projects[0]?.name ?? 'הרצל 10'}. אם הבניין לא זוהה, הקובץ נשמר והשולח מקבל רשימת בניינים לבחירה.
        </p>
      </Card>

      <Card title="SUMIT" subtitle="תשלומי אשראי והעברת הוצאות להנהלת החשבונות">
        <div style={ui.stack}>
          {finance && !finance.sync_enabled ? (
            <p style={ui.muted}>הסנכרון מול ספקי תשלום כבוי כרגע בפלטפורמה. אפשר לחבר חשבון, אבל שום דבר לא יישלח עד להפעלה.</p>
          ) : null}
          {shared > 1 || duplicateCompany ? (
            <p role="note" style={{ ...ui.muted, color: theme.colors.warning }}>
              {shared > 1 ? `${shared} בניינים חולקים חשבון SUMIT אחד.` : 'כמה בניינים מחוברים לאותו חשבון SUMIT.'} אם לכל בניין יש ישות משלו, מומלץ לחבר חשבון נפרד לכל בניין.
            </p>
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
              <label style={ui.check}>
                <input type="checkbox" checked={c.standing_orders_enabled} disabled={!isAdmin || busy || !c.card_payments_enabled}
                  onChange={(e) => update(c.id, { standing_orders_enabled: e.target.checked })} />
                לאפשר הוראת קבע באשראי
              </label>
              <label style={ui.check}>
                <input type="checkbox" checked={c.documents_final} disabled={!isAdmin || busy}
                  onChange={(e) => update(c.id, { documents_final: e.target.checked })} />
                לשמור מסמכים כמסמך סופי (כבוי = טיוטה)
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
                  <span style={{ fontSize: 14 }}>{o.label ?? OPERATION[o.operation] ?? o.operation}{o.voided ? ' (בוטלה)' : ''}</span>
                  <div style={ui.row}>
                    <span style={ui.muted}>{OUTBOX_STATUS[o.status] ?? o.status} · {formatWhen(o.created_at)}</span>
                    {canWrite && o.operation !== 'card_link' && (o.status === 'failed' || o.status === 'uncertain') ? (
                      <Button size="sm" variant="ghost" disabled={busy} onClick={() => void run(async () => { await automationPost('/api/automation/finance', { action: 'retry', outbox_id: o.id }, 60_000) })}>
                        ניסיון נוסף
                      </Button>
                    ) : null}
                    {canWrite && o.label && !o.voided ? (
                      <Button size="sm" variant="ghost" disabled={busy} onClick={() => window.confirm('לבטל את ההוצאה ב־BINO וב־SUMIT?') && void run(async () => { await automationPost('/api/automation/finance', { action: 'void_expense', expense_id: o.entity_id }, 60_000) })}>
                        ביטול הוצאה
                      </Button>
                    ) : null}
                  </div>
                </li>
              ))}
            </ul>
          ) : null}
        </div>
      </Card>
    </div>
  )
}
