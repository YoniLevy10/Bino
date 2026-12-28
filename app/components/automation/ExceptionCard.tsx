'use client'

import { useState } from 'react'
import Link from 'next/link'
import { Button, theme } from '@/app/components/ui'
import { managerV2 } from '@/app/components/ui/manager-v2-surface'
import { EXPENSE_CATEGORY_RULES } from '@/lib/automation/expense-extract'
import type { AutomationException, ExceptionKind } from '@/lib/automation/store'
import { payerKey } from '@/lib/bank-match/known-payers'
import { toast } from '@/lib/errors/error-handler'
import { automationPost, errorText, formatWhen } from './automation-api'
import { ui } from './automation-styles'

export type OpenCharge = {
  id: string
  project_id: string
  amount: number
  paid_amount?: number | null
  period_label: string | null
  residents?: { full_name?: string | null; apartment_number?: string | null } | Array<{ full_name?: string | null; apartment_number?: string | null }> | null
}

const KIND_LABEL: Record<ExceptionKind, string> = {
  ticket_assign: 'שיוך תקלה',
  ticket_stalled: 'תקלה תקועה',
  collection_cycle: 'מחזור גבייה',
  collection_reminder: 'תזכורת תשלום',
  collection_debt: 'חוב פתוח',
  bank_unmatched: 'העברה בנקאית',
  expense_review: 'הוצאה',
  expense_reconcile: 'התאמת הוצאה',
  accounting_sync: 'הנהלת חשבונות',
  ticket_vendor: 'ספק חיצוני',
  ticket_quote: 'הצעת מחיר',
  ticket_schedule: 'תיאום ביקור',
  ticket_reopened: 'אימות תיקון',
  ticket_prevent: 'תחזוקה מונעת',
  bank_stale: 'נתוני בנק',
  collection_setup: 'הגדרת גבייה',
  expense_missing: 'חשבונית חסרה',
  expense_link: 'חשבונית בקישור',
  standing_order: 'הוראת קבע',
}

export type OpenExpense = { id: string; project_id: string; amount: number; vendor_name: string | null; expense_date: string }

const CHANNEL_LABEL: Record<string, string> = { email: 'מייל', whatsapp: 'WhatsApp', upload: 'העלאה' }

function chargeLabel(c: OpenCharge): string {
  const r = Array.isArray(c.residents) ? c.residents[0] : c.residents
  return [r?.full_name, r?.apartment_number ? `דירה ${r.apartment_number}` : null, c.period_label, `₪${Number(c.amount) - Number(c.paid_amount ?? 0)}`]
    .filter(Boolean)
    .join(' · ')
}

function str(v: unknown): string {
  return v == null ? '' : String(v)
}

export function ExceptionCard({
  item,
  projectName,
  workers,
  charges,
  document,
  canWrite,
  onDone,
  projects = [],
  professionals = [],
  openExpenses = [],
  onOpenBuilding,
}: {
  projects?: Array<{ id: string; name: string }>
  professionals?: Array<{ id: string; full_name: string; trade: string | null }>
  openExpenses?: OpenExpense[]
  onOpenBuilding?: (projectId: string) => void
  item: AutomationException
  projectName?: string
  workers: Array<{ id: string; full_name: string }>
  charges: OpenCharge[]
  document?: { url: string | null; channel: string }
  canWrite: boolean
  onDone: () => void
}) {
  const p = item.payload ?? {}
  const [busy, setBusy] = useState(false)
  const [workerId, setWorkerId] = useState(str(p.worker_id))
  const [chargeId, setChargeId] = useState(str(p.charge_id))
  const [remember, setRemember] = useState(Boolean(p.payer_name))
  const [payer, setPayer] = useState(str(p.payer_name))
  const [amount, setAmount] = useState(str(p.amount))
  const [vendor, setVendor] = useState(str(p.vendor_name))
  const [date, setDate] = useState(str(p.expense_date))
  const [category, setCategory] = useState(str(p.category_key))
  const [projectId, setProjectId] = useState(item.project_id ?? '')
  const [proId, setProId] = useState(str(p.professional_id))
  const [picked, setPicked] = useState<string[]>(Array.isArray(p.expense_ids) ? (p.expense_ids as string[]) : p.expense_id ? [str(p.expense_id)] : [])

  const acknowledge =
    item.kind === 'collection_debt' ||
    (item.kind === 'ticket_stalled' && !p.followup) ||
    (item.kind === 'accounting_sync' && !p.expense && !p.retry && !p.receipt_charge_id) ||
    (item.kind === 'standing_order' && !p.retry) ||
    (item.kind === 'ticket_schedule' && !p.visit_id) ||
    (item.kind === 'ticket_reopened' && !p.verify) ||
    item.kind === 'bank_stale' ||
    item.kind === 'collection_setup' ||
    item.kind === 'expense_link' ||
    (item.kind === 'expense_missing' && !picked.length)

  const approveLabel: Partial<Record<ExceptionKind, string>> = {
    ticket_assign: 'שייך',
    ticket_stalled: 'שלח תזכורת לעובד',
    collection_cycle: 'פתח מחזור',
    collection_reminder: 'שלח תזכורת',
    bank_unmatched: 'שייך לחיוב',
    expense_review: 'רשום הוצאה',
    expense_reconcile: 'סמן כשולם',
    accounting_sync: p.retry ? 'נסה שוב' : p.receipt_charge_id ? 'שלח קבלה' : 'העבר',
    standing_order: 'נסה שוב',
    ticket_vendor: 'העבר לספק',
    ticket_quote: 'אשר הצעה',
    ticket_schedule: 'שלח לדייר',
    ticket_reopened: 'שלח לדייר',
    ticket_prevent: 'צור משימה',
    expense_missing: 'שייך להוצאות',
  }

  function overrides(): Record<string, unknown> | string {
    if (item.kind === 'ticket_assign') return workerId ? { worker_id: workerId } : 'צריך לבחור עובד'
    if (item.kind === 'ticket_vendor') return proId ? { professional_id: proId } : 'צריך לבחור ספק'
    if ((item.kind === 'expense_reconcile' || item.kind === 'expense_missing') && picked.length) return { expense_ids: picked }
    if (item.kind === 'bank_unmatched') {
      if (!chargeId) return 'צריך לבחור חיוב'
      if (remember && !payerKey(payer)) return 'שם המשלם קצר מדי'
      return remember ? { charge_id: chargeId, remember_payer: true, payer_name: payer.trim() } : { charge_id: chargeId }
    }
    if (item.kind === 'expense_review') {
      const n = Number(amount)
      if (!projectId) return 'צריך לבחור בניין'
      if (!(n > 0)) return 'צריך להזין סכום'
      return {
        project_id: projectId,
        amount: n,
        ...(vendor.trim() ? { vendor_name: vendor.trim() } : {}),
        ...(date ? { expense_date: date } : {}),
        ...(category ? { category_key: category } : {}),
      }
    }
    return {}
  }

  async function decide(decision: 'approve' | 'dismiss', extra?: Record<string, unknown>) {
    const o = extra ?? (decision === 'approve' ? overrides() : {})
    if (typeof o === 'string') {
      toast.error(o)
      return
    }
    setBusy(true)
    try {
      await automationPost('/api/automation/exceptions', { exception_id: item.id, decision, overrides: o }, 120_000)
      toast.success(decision === 'approve' ? 'בוצע' : 'הוסר מהתור')
      onDone()
    } catch (e) {
      toast.error(errorText(e))
    } finally {
      setBusy(false)
    }
  }

  const projectCharges = charges.filter((c) => c.project_id === item.project_id)
  const expenses = openExpenses
    .filter((e) => e.project_id === item.project_id)
    .sort((a, b) => Number(picked.includes(b.id)) - Number(picked.includes(a.id)))
    .slice(0, 12)
  const ticketId = item.entity_type === 'ticket' ? item.entity_id : str(p.ticket_id)

  return (
    <article style={{ ...managerV2.entityCard, display: 'flex', flexDirection: 'column', gap: 12 }}>
      <div style={ui.between}>
        <div style={ui.row}>
          <span style={{ ...ui.chip, background: theme.colors.warningMuted, color: theme.colors.warning }}>{KIND_LABEL[item.kind]}</span>
          {projectName ? <span style={ui.muted}>{projectName}</span> : null}
        </div>
        <span style={ui.muted}>{formatWhen(item.created_at)}</span>
      </div>
      <div>
        <h3 style={ui.title}>{item.title}</h3>
        {item.detail ? <p style={{ ...ui.muted, marginTop: 4, whiteSpace: 'pre-line' }}>{item.detail}</p> : null}
      </div>

      {item.kind === 'ticket_assign' ? (
        <label style={ui.label}>
          עובד
          <select style={ui.input} value={workerId} onChange={(e) => setWorkerId(e.target.value)} disabled={!canWrite}>
            <option value="">בחרו עובד</option>
            {workers.map((w) => (
              <option key={w.id} value={w.id}>{w.full_name}</option>
            ))}
          </select>
        </label>
      ) : null}

      {item.kind === 'ticket_vendor' ? (
        <label style={ui.label}>
          ספק
          <select style={ui.input} value={proId} onChange={(e) => setProId(e.target.value)} disabled={!canWrite}>
            <option value="">בחרו ספק</option>
            {professionals.map((v) => (
              <option key={v.id} value={v.id}>{v.full_name}{v.trade ? ` · ${v.trade}` : ''}</option>
            ))}
          </select>
        </label>
      ) : null}

      {(item.kind === 'expense_reconcile' || item.kind === 'expense_missing') && expenses.length ? (
        <fieldset style={{ border: 0, padding: 0, margin: 0, display: 'flex', flexDirection: 'column', gap: 6 }}>
          <legend style={{ ...ui.label, marginBottom: 6 }}>הוצאות ששולמו בתנועה הזו</legend>
          {expenses.map((e) => (
            <label key={e.id} style={ui.check}>
              <input
                type="checkbox"
                checked={picked.includes(e.id)}
                disabled={!canWrite}
                onChange={(ev) => setPicked((cur) => (ev.target.checked ? [...cur, e.id] : cur.filter((x) => x !== e.id)))}
              />
              {[e.vendor_name || 'הוצאה', `₪${Number(e.amount)}`, e.expense_date].join(' · ')}
            </label>
          ))}
        </fieldset>
      ) : null}

      {item.kind === 'expense_link' && str(p.url).startsWith('https://') ? (
        <a href={str(p.url)} target="_blank" rel="noopener noreferrer" style={ui.link}>פתיחת הקישור לחשבונית</a>
      ) : null}

      {item.kind === 'bank_unmatched' ? (
        <>
          <label style={ui.label}>
            חיוב
            <select style={ui.input} value={chargeId} onChange={(e) => setChargeId(e.target.value)} disabled={!canWrite}>
              <option value="">בחרו חיוב</option>
              {projectCharges.map((c) => (
                <option key={c.id} value={c.id}>{chargeLabel(c)}</option>
              ))}
            </select>
          </label>
          <label style={ui.check}>
            <input type="checkbox" checked={remember} onChange={(e) => setRemember(e.target.checked)} disabled={!canWrite} />
            לזכור את המשלם לפעם הבאה
          </label>
          {remember ? (
            <input aria-label="שם המשלם" style={ui.input} value={payer} onChange={(e) => setPayer(e.target.value)} disabled={!canWrite} />
          ) : null}
        </>
      ) : null}

      {item.kind === 'expense_review' ? (
        <>
          {document ? (
            <div style={ui.row}>
              <span style={ui.muted}>התקבל דרך {CHANNEL_LABEL[document.channel] ?? document.channel}</span>
              {document.url ? (
                <a href={document.url} target="_blank" rel="noopener noreferrer" style={ui.link}>פתיחת המסמך</a>
              ) : null}
            </div>
          ) : null}
          <div style={ui.grid}>
            <label style={ui.label}>
              בניין
              <select style={ui.input} value={projectId} onChange={(e) => setProjectId(e.target.value)} disabled={!canWrite}>
                <option value="">בחרו בניין</option>
                {projects.map((b) => (
                  <option key={b.id} value={b.id}>{b.name}</option>
                ))}
              </select>
            </label>
            <label style={ui.label}>
              ספק
              <input style={ui.input} value={vendor} onChange={(e) => setVendor(e.target.value)} disabled={!canWrite} />
            </label>
            <label style={ui.label}>
              סכום (₪)
              <input style={ui.input} type="number" min="0" step="0.01" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} disabled={!canWrite} />
            </label>
            <label style={ui.label}>
              תאריך
              <input style={ui.input} type="date" value={date} onChange={(e) => setDate(e.target.value)} disabled={!canWrite} />
            </label>
            <label style={ui.label}>
              קטגוריה
              <select style={ui.input} value={category} onChange={(e) => setCategory(e.target.value)} disabled={!canWrite}>
                <option value="">ללא</option>
                {EXPENSE_CATEGORY_RULES.map((c) => (
                  <option key={c.key} value={c.key}>{c.name_he}</option>
                ))}
                <option value="management">ניהול</option>
                <option value="other">אחר</option>
              </select>
            </label>
          </div>
        </>
      ) : null}

      <div style={ui.row}>
        {canWrite ? (
          <>
            <Button variant="primary" size="sm" loading={busy} disabled={busy} onClick={() => void decide('approve')}>
              {acknowledge ? 'טיפלתי' : approveLabel[item.kind] ?? 'אשר'}
            </Button>
            {!acknowledge ? (
              <Button variant="ghost" size="sm" disabled={busy} onClick={() => void decide('dismiss')}>
                דחה
              </Button>
            ) : null}
          </>
        ) : null}
        {canWrite && item.kind === 'expense_missing' ? (
          <>
            <Button variant="ghost" size="sm" disabled={busy} onClick={() => void decide('approve', { ignore_reason: 'fee' })}>זו עמלה קבועה</Button>
            <Button variant="ghost" size="sm" disabled={busy} onClick={() => void decide('approve', { ignore_reason: 'internal' })}>זו העברה פנימית</Button>
          </>
        ) : null}
        {ticketId ? (
          <Link href={`/tickets?ticket=${ticketId}`} style={ui.link}>פתיחת התקלה</Link>
        ) : null}
        {onOpenBuilding && item.project_id && ['bank_stale', 'collection_setup', 'expense_missing', 'expense_link', 'standing_order'].includes(item.kind) ? (
          <Button variant="ghost" size="sm" onClick={() => onOpenBuilding(item.project_id!)}>להגדרות הבניין</Button>
        ) : null}
        {item.kind === 'collection_setup' ? <Link href="/residents" style={ui.link}>לדיירים</Link> : null}
        {item.kind === 'collection_debt' ? <Link href="/collections" style={ui.link}>לגבייה</Link> : null}
      </div>
    </article>
  )
}
