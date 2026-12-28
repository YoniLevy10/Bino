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
}

const CHANNEL_LABEL: Record<string, string> = { email: 'מייל', whatsapp: 'WhatsApp', upload: 'העלאה' }

function chargeLabel(c: OpenCharge): string {
  const r = Array.isArray(c.residents) ? c.residents[0] : c.residents
  return [r?.full_name, r?.apartment_number ? `דירה ${r.apartment_number}` : null, c.period_label, `₪${Number(c.amount)}`]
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
}: {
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

  const acknowledge =
    item.kind === 'collection_debt' ||
    (item.kind === 'ticket_stalled' && !p.followup) ||
    (item.kind === 'accounting_sync' && !p.expense)

  const approveLabel: Partial<Record<ExceptionKind, string>> = {
    ticket_assign: 'שייך',
    ticket_stalled: 'שלח תזכורת לעובד',
    collection_cycle: 'פתח מחזור',
    collection_reminder: 'שלח תזכורת',
    bank_unmatched: 'שייך לחיוב',
    expense_review: 'רשום הוצאה',
    expense_reconcile: 'סמן כשולם',
    accounting_sync: 'העבר',
  }

  function overrides(): Record<string, unknown> | string {
    if (item.kind === 'ticket_assign') return workerId ? { worker_id: workerId } : 'צריך לבחור עובד'
    if (item.kind === 'bank_unmatched') {
      if (!chargeId) return 'צריך לבחור חיוב'
      if (remember && !payerKey(payer)) return 'שם המשלם קצר מדי'
      return remember ? { charge_id: chargeId, remember_payer: true, payer_name: payer.trim() } : { charge_id: chargeId }
    }
    if (item.kind === 'expense_review') {
      const n = Number(amount)
      if (!(n > 0)) return 'צריך להזין סכום'
      return {
        amount: n,
        ...(vendor.trim() ? { vendor_name: vendor.trim() } : {}),
        ...(date ? { expense_date: date } : {}),
        ...(category ? { category_key: category } : {}),
      }
    }
    return {}
  }

  async function decide(decision: 'approve' | 'dismiss') {
    const o = decision === 'approve' ? overrides() : {}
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
        {item.detail ? <p style={{ ...ui.muted, marginTop: 4 }}>{item.detail}</p> : null}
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
        {item.entity_type === 'ticket' && item.entity_id ? (
          <Link href={`/tickets?ticket=${item.entity_id}`} style={ui.link}>פתיחת התקלה</Link>
        ) : null}
        {item.kind === 'collection_debt' ? <Link href="/collections" style={ui.link}>לגבייה</Link> : null}
      </div>
    </article>
  )
}
