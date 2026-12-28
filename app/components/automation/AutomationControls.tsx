'use client'

import { useCallback, useEffect, useState } from 'react'
import Link from 'next/link'
import { Button, Card, LoadingSpinner, theme } from '@/app/components/ui'
import type { WorkerProfile } from '@/lib/automation/dispatch-ranking'
import type { AutomationAction } from '@/lib/automation/policy'
import type { SetupStatus } from '@/lib/automation/setup'
import { TRADES } from '@/lib/automation/trades'
import { toast } from '@/lib/errors/error-handler'
import { automationGet, automationPost, errorText, formatWhen } from './automation-api'
import { chipStyle, ui } from './automation-styles'

type Step = { key: keyof SetupStatus; label: string; hint: string; tab?: string; href?: string }

const STEPS: Step[] = [
  { key: 'workers', label: 'עובדים', hint: 'הוסיפו עובדים והגדירו התמחויות וזמינות.', tab: 'workers' },
  { key: 'vendors', label: 'ספקים', hint: 'הוסיפו אנשי מקצוע חיצוניים עם תחום.', href: '/professionals' },
  { key: 'bank', label: 'בנק', hint: 'הגדירו חשבון בנק לבניין וייבאו תנועות.', tab: 'buildings' },
  { key: 'collection_plan', label: 'תוכנית גבייה', hint: 'קבעו סכום חודשי ויום חיוב לכל בניין.', tab: 'buildings' },
  { key: 'mail', label: 'תיבת מייל', hint: 'חברו את תיבת המייל שאליה מגיעות חשבוניות.', tab: 'connections' },
  { key: 'finance', label: 'SUMIT', hint: 'חברו את SUMIT להנהלת חשבונות ולתשלום באשראי.', tab: 'connections' },
  { key: 'whatsapp', label: 'WhatsApp', hint: 'בלי WhatsApp ההודעות יישלחו ב־SMS.', href: '/settings' },
]

const NEEDS: Partial<Record<AutomationAction, Array<keyof SetupStatus>>> = {
  ticket_assign: ['workers'],
  ticket_followup: ['workers'],
  ticket_vendor: ['vendors'],
  collection_cycle: ['collection_plan'],
  collection_reminders: ['bank'],
  bank_match: ['bank'],
  expense_intake: ['mail'],
  expense_reconcile: ['bank'],
  accounting_sync: ['finance'],
}

export function missingFor(action: AutomationAction, setup: SetupStatus): string[] {
  return (NEEDS[action] ?? []).filter((k) => !setup[k]).map((k) => STEPS.find((s) => s.key === k)?.label ?? k)
}

export function SetupChecklist({ setup, collections, onGo }: { setup: SetupStatus; collections: boolean; onGo: (tab: string) => void }) {
  const steps = STEPS.filter(
    (s) =>
      (s.key !== 'mail' || setup.mail_available) &&
      (s.key !== 'finance' || setup.finance_available) &&
      (s.key !== 'collection_plan' || collections)
  )
  const done = steps.filter((s) => setup[s.key]).length
  return (
    <Card title={`הקמה מודרכת · ${done} מתוך ${steps.length}`} subtitle="כל חיבור פותח עוד פעולות שהמערכת יכולה לבצע לבד">
      <ul style={ui.list}>
        {steps.map((s) => (
          <li key={s.key} style={{ ...ui.item, ...ui.between }}>
            <div style={{ flex: 1, minWidth: 200 }}>
              <div style={ui.row}>
                <span style={{ ...ui.chip, ...(setup[s.key] ? { background: theme.colors.successMuted, color: theme.colors.success } : {}) }}>
                  {setup[s.key] ? 'מוכן' : 'חסר'}
                </span>
                <span style={ui.title}>{s.label}</span>
              </div>
              <p style={{ ...ui.muted, marginTop: 4 }}>{s.hint}</p>
            </div>
            {s.tab ? (
              <Button size="sm" variant={setup[s.key] ? 'ghost' : undefined} onClick={() => onGo(s.tab!)}>
                {setup[s.key] ? 'עריכה' : 'הגדרה'}
              </Button>
            ) : (
              <Link href={s.href!} style={ui.link}>{setup[s.key] ? 'עריכה' : 'הגדרה'}</Link>
            )}
          </li>
        ))}
      </ul>
    </Card>
  )
}

export type ExpenseAi = { available: boolean; enabled: boolean; quota: number; used: number }

export function ExpenseAiCard({ ai, canWrite, isAdmin, onSaved }: { ai: ExpenseAi; canWrite: boolean; isAdmin: boolean; onSaved: () => void }) {
  const [quota, setQuota] = useState(String(ai.quota))
  const [busy, setBusy] = useState(false)
  async function save(patch: Record<string, unknown>) {
    setBusy(true)
    try {
      await automationPost('/api/automation/settings', { action: 'update', ...patch })
      toast.success('נשמר')
      onSaved()
    } catch (e) {
      toast.error(errorText(e))
    } finally {
      setBusy(false)
    }
  }
  return (
    <Card title="קריאת חשבוניות עם AI" subtitle="קוראת צילומים וסריקות. אחרי שהמכסה נוצלה, המסמכים עוברים לאישור ידני.">
      {!ai.available ? <p style={ui.muted}>הקריאה עם AI עדיין לא הופעלה בפלטפורמה. בינתיים נקראים קובצי PDF עם טקסט.</p> : null}
      <div style={{ ...ui.stack, marginTop: 8 }}>
        <p style={{ margin: 0, fontSize: 14 }}>החודש נקראו {ai.used} מתוך {ai.quota} מסמכים</p>
        <label style={ui.check}>
          <input type="checkbox" checked={ai.enabled} disabled={!canWrite || busy} onChange={(e) => void save({ expense_ai_enabled: e.target.checked })} />
          לאפשר קריאה עם AI
        </label>
        {isAdmin ? (
          <div style={{ ...ui.row, alignItems: 'flex-end' }}>
            <label style={{ ...ui.label, width: 180 }}>
              מכסה חודשית
              <input style={ui.input} type="number" min={0} max={500} value={quota} onChange={(e) => setQuota(e.target.value)} />
            </label>
            {Number(quota) !== ai.quota ? (
              <Button size="sm" variant="primary" disabled={busy} onClick={() => void save({ expense_ai_quota: Number(quota) })}>שמירה</Button>
            ) : null}
          </div>
        ) : null}
      </div>
    </Card>
  )
}

type Allocation = { transaction_id: string; project_id: string; kind: string; amount: number; parts: number; created_at: string; manual: boolean; label: string }

export function AllocationsCard({ names, canWrite, onChanged }: { names: Map<string, string>; canWrite: boolean; onChanged: () => void }) {
  const [rows, setRows] = useState<Allocation[] | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const load = useCallback(async () => {
    try {
      setRows((await automationGet<{ allocations: Allocation[] }>('/api/automation/settings')).allocations)
    } catch (e) {
      toast.error(errorText(e))
      setRows([])
    }
  }, [])
  useEffect(() => {
    void load()
  }, [load])

  async function revoke(a: Allocation) {
    if (!window.confirm(`לבטל את השיוך של ₪${a.amount}?`)) return
    setBusy(a.transaction_id)
    try {
      await automationPost('/api/automation/settings', { action: 'revoke_allocation', transaction_id: a.transaction_id, project_id: a.project_id })
      toast.success('השיוך בוטל')
      await load()
      onChanged()
    } catch (e) {
      toast.error(errorText(e))
    } finally {
      setBusy(null)
    }
  }

  return (
    <Card title="שיוכים כספיים" subtitle="אפשר לבטל שיוך של תנועת בנק לחיובים או להוצאות">
      {rows === null ? <LoadingSpinner /> : rows.length === 0 ? <p style={ui.muted}>אין שיוכים פעילים.</p> : (
        <ul style={ui.list}>
          {rows.map((a) => (
            <li key={a.transaction_id} style={{ ...ui.item, ...ui.between }}>
              <div>
                <p style={{ margin: 0, fontSize: 14, fontWeight: 600 }}>
                  ₪{Math.round(a.amount * 100) / 100} · {a.kind === 'expense' ? 'הוצאות' : 'גבייה'}{a.parts > 1 ? ` · ${a.parts} חלקים` : ''}
                </p>
                <p style={ui.muted}>{[a.label, names.get(a.project_id), formatWhen(a.created_at)].filter(Boolean).join(' · ')}</p>
              </div>
              {canWrite ? (
                <Button size="sm" variant="ghost" loading={busy === a.transaction_id} disabled={Boolean(busy)} onClick={() => void revoke(a)}>ביטול שיוך</Button>
              ) : null}
            </li>
          ))}
        </ul>
      )}
    </Card>
  )
}

type WorkerRow = WorkerProfile & { full_name: string; configured: boolean }
const DAYS = ['א׳', 'ב׳', 'ג׳', 'ד׳', 'ה׳', 'ו׳', 'ש׳']

export function WorkerProfiles({ projects, canWrite }: { projects: Array<{ id: string; name: string }>; canWrite: boolean }) {
  const [rows, setRows] = useState<WorkerRow[] | null>(null)
  const [open, setOpen] = useState<string | null>(null)
  const load = useCallback(async () => {
    try {
      setRows((await automationGet<{ workers: WorkerRow[] }>('/api/automation/workers')).workers)
    } catch (e) {
      toast.error(errorText(e))
      setRows([])
    }
  }, [])
  useEffect(() => {
    void load()
  }, [load])

  return (
    <Card title="פרופיל עובדים" subtitle="השיוך האוטומטי מתחשב בהתמחות, בזמינות ובעומס של כל עובד">
      {rows === null ? <LoadingSpinner /> : rows.length === 0 ? (
        <p style={ui.muted}>אין עובדים פעילים. <Link href="/workers" style={ui.link}>להוספת עובד</Link></p>
      ) : (
        <ul style={ui.list}>
          {rows.map((w) => (
            <li key={w.worker_id} style={ui.item}>
              <div style={ui.between}>
                <div>
                  <p style={ui.title}>{w.full_name}</p>
                  <p style={ui.muted}>
                    {w.configured
                      ? [
                          w.trades.map((t) => TRADES.find((x) => x.key === t)?.label ?? t).join(', ') || 'כל התחומים',
                          w.available ? `עד ${w.max_open} תקלות פתוחות` : 'לא זמין',
                          w.on_call ? 'כונן' : null,
                        ].filter(Boolean).join(' · ')
                      : 'לא הוגדר פרופיל'}
                  </p>
                </div>
                <Button size="sm" variant="ghost" aria-expanded={open === w.worker_id} onClick={() => setOpen(open === w.worker_id ? null : w.worker_id)}>
                  {open === w.worker_id ? 'סגירה' : 'עריכה'}
                </Button>
              </div>
              {open === w.worker_id ? (
                <ProfileForm worker={w} projects={projects} canWrite={canWrite} onSaved={() => { setOpen(null); void load() }} />
              ) : null}
            </li>
          ))}
        </ul>
      )}
    </Card>
  )
}

function toggle<T>(list: T[], v: T) {
  return list.includes(v) ? list.filter((x) => x !== v) : [...list, v]
}

function ProfileForm({ worker, projects, canWrite, onSaved }: { worker: WorkerRow; projects: Array<{ id: string; name: string }>; canWrite: boolean; onSaved: () => void }) {
  const [p, setP] = useState<WorkerProfile>(worker)
  const [busy, setBusy] = useState(false)
  const set = (patch: Partial<WorkerProfile>) => setP((cur) => ({ ...cur, ...patch }))
  async function save() {
    setBusy(true)
    try {
      const { worker_id, trades, project_ids, work_days, start_hour, end_hour, max_open, available, on_call } = p
      await automationPost('/api/automation/workers', { worker_id, trades, project_ids, work_days, start_hour, end_hour, max_open, available, on_call })
      toast.success('הפרופיל נשמר')
      onSaved()
    } catch (e) {
      toast.error(errorText(e))
    } finally {
      setBusy(false)
    }
  }
  const chips = <T extends string | number>(items: Array<{ v: T; l: string }>, value: T[], onChange: (v: T[]) => void) => (
    <div style={ui.row}>
      {items.map((i) => (
        <button key={i.v} type="button" aria-pressed={value.includes(i.v)} disabled={!canWrite} style={chipStyle(value.includes(i.v))} onClick={() => onChange(toggle(value, i.v))}>
          {i.l}
        </button>
      ))}
    </div>
  )
  return (
    <div style={{ ...ui.stack, marginTop: 12 }}>
      <div style={ui.label}>התמחויות (ריק = כל התחומים){chips(TRADES.map((t) => ({ v: t.key, l: t.label })), p.trades, (trades) => set({ trades }))}</div>
      <div style={ui.label}>בניינים (ריק = כל הבניינים){chips(projects.map((b) => ({ v: b.id, l: b.name })), p.project_ids, (project_ids) => set({ project_ids }))}</div>
      <div style={ui.label}>ימי עבודה{chips(DAYS.map((l, v) => ({ v, l })), p.work_days, (work_days) => set({ work_days }))}</div>
      <div style={ui.grid}>
        <label style={ui.label}>משעה<input style={ui.input} type="number" min={0} max={23} value={p.start_hour} disabled={!canWrite} onChange={(e) => set({ start_hour: Number(e.target.value) })} /></label>
        <label style={ui.label}>עד שעה<input style={ui.input} type="number" min={1} max={24} value={p.end_hour} disabled={!canWrite} onChange={(e) => set({ end_hour: Number(e.target.value) })} /></label>
        <label style={ui.label}>מכסת תקלות פתוחות<input style={ui.input} type="number" min={1} max={100} value={p.max_open} disabled={!canWrite} onChange={(e) => set({ max_open: Number(e.target.value) })} /></label>
      </div>
      <div style={ui.row}>
        <label style={ui.check}><input type="checkbox" checked={p.available} disabled={!canWrite} onChange={(e) => set({ available: e.target.checked })} />זמין לשיוך</label>
        <label style={ui.check}><input type="checkbox" checked={p.on_call} disabled={!canWrite} onChange={(e) => set({ on_call: e.target.checked })} />כונן לתקלות דחופות</label>
      </div>
      {canWrite ? <div><Button variant="primary" size="sm" loading={busy} disabled={busy} onClick={() => void save()}>שמירה</Button></div> : null}
    </div>
  )
}
