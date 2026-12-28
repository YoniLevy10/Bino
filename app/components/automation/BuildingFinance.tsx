'use client'

import { useState } from 'react'
import { Button, Card } from '@/app/components/ui'
import { toast } from '@/lib/errors/error-handler'
import { automationPost, errorText, formatWhen, toBase64 } from './automation-api'
import { ui } from './automation-styles'

export type BankAccount = {
  display_name: string | null
  bank_code: string | null
  branch_number: string | null
  account_number: string | null
  iban: string | null
  last_import_at: string | null
  last_sync_at: string | null
}
export type UnitRow = {
  unit_key: string
  unit_label: string
  residents: Array<{ id: string; name: string }>
  amount: number | null
  payer_resident_id: string | null
  exempt: boolean
}
export type StandingOrder = { id: string; resident_name: string; card_last4: string | null; max_amount: number; status: string }
type Save = (body: Record<string, unknown>, done?: string) => Promise<void>

export function BankAccountForm({
  projectId,
  account,
  rules,
  canWrite,
  save,
  reload,
}: {
  projectId: string
  account: BankAccount | null
  rules: Array<{ id: string; label: string; reason: string }>
  canWrite: boolean
  save: Save
  reload: () => Promise<void>
}) {
  const [f, setF] = useState({
    display_name: account?.display_name ?? '',
    bank_code: account?.bank_code ?? '',
    branch_number: account?.branch_number ?? '',
    account_number: account?.account_number ?? '',
  })
  const [busy, setBusy] = useState(false)
  const field = (k: keyof typeof f, label: string, numeric = true) => (
    <label style={ui.label}>
      {label}
      <input style={ui.input} inputMode={numeric ? 'numeric' : undefined} value={f[k]} disabled={!canWrite} onChange={(e) => setF({ ...f, [k]: e.target.value })} />
    </label>
  )
  async function run(fn: () => Promise<string>) {
    setBusy(true)
    try {
      toast.success(await fn())
      await reload()
    } catch (e) {
      toast.error(errorText(e))
    } finally {
      setBusy(false)
    }
  }
  const saveAccount = () =>
    run(async () => {
      await automationPost('/api/building-finance/bank-match/account', { project_id: projectId, ...f, iban: account?.iban ?? null, ingest_source: 'csv' })
      return 'פרטי החשבון נשמרו'
    })
  const importFile = (file: File) => {
    if (file.size > 3_000_000) return toast.error('אפשר לייבא קובץ עד 3MB')
    void run(async () => {
      const res = await automationPost<{ parsed: number }>(
        '/api/building-finance/bank-match/import-csv',
        { project_id: projectId, file_base64: await toBase64(file), file_name: file.name, mime_type: file.type || undefined },
        120_000
      )
      return `יובאו ${res.parsed} תנועות`
    })
  }
  const valid = f.bank_code.trim() && f.branch_number.trim() && f.account_number.trim()
  return (
    <div style={ui.stack}>
      <div style={ui.grid}>
        {field('display_name', 'שם החשבון', false)}
        {field('bank_code', 'מספר בנק')}
        {field('branch_number', 'סניף')}
        {field('account_number', 'מספר חשבון')}
      </div>
      {canWrite ? (
        <div>
          <Button size="sm" variant="primary" disabled={busy || !valid} onClick={() => void saveAccount()}>שמירת פרטי החשבון</Button>
        </div>
      ) : null}
      {canWrite ? (
        <label style={ui.label}>
          ייבוא קובץ תנועות מהבנק (CSV, Excel או PDF)
          <input
            type="file"
            accept=".csv,.xls,.xlsx,.pdf"
            disabled={busy}
            onChange={(e) => {
              const file = e.target.files?.[0]
              if (file) importFile(file)
              e.target.value = ''
            }}
          />
        </label>
      ) : null}
      {account?.last_import_at ? <p style={ui.muted}>ייבוא אחרון: {formatWhen(account.last_import_at)}</p> : null}
      {rules.length ? (
        <div>
          <p style={ui.label}>תנועות קבועות שלא דורשות חשבונית</p>
          <ul style={ui.list}>
            {rules.map((r) => (
              <li key={r.id} style={{ ...ui.item, ...ui.between }}>
                <span style={{ fontSize: 14 }}>{r.label} · {r.reason === 'fee' ? 'עמלה' : r.reason === 'internal' ? 'העברה פנימית' : 'אחר'}</span>
                {canWrite ? <Button size="sm" variant="ghost" onClick={() => void save({ action: 'remove_ignore_rule', rule_id: r.id }, 'הוסר')}>הסרה</Button> : null}
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </div>
  )
}

export function UnitRatesCard({ units, missing, defaultAmount, canWrite, save }: { units: UnitRow[]; missing: string[]; defaultAmount: number | null; canWrite: boolean; save: Save }) {
  const [rows, setRows] = useState(units.map((u) => ({ ...u, text: u.amount == null ? '' : String(u.amount) })))
  const [open, setOpen] = useState(false)
  const patch = (k: string, p: Partial<(typeof rows)[number]>) => setRows((cur) => cur.map((r) => (r.unit_key === k ? { ...r, ...p } : r)))
  async function importCsv(file: File) {
    if (file.size > 100_000) return toast.error('הקובץ גדול מדי')
    await save({ action: 'unit_rates_csv', csv: await file.text() }, 'התעריפים יובאו')
  }
  return (
    <Card title="סכום לכל דירה" subtitle="דירה בלי סכום משלה תחויב לפי ברירת המחדל">
      <div style={ui.stack}>
        {missing.length ? <p style={ui.muted}>דיירים בלי מספר דירה לא יחויבו אוטומטית: {missing.slice(0, 10).join(', ')}</p> : null}
        {canWrite ? (
          <label style={ui.label}>
            ייבוא מקובץ CSV (דירה, סכום או ״פטור״)
            <input type="file" accept=".csv,text/csv" onChange={(e) => { const f = e.target.files?.[0]; if (f) void importCsv(f); e.target.value = '' }} />
          </label>
        ) : null}
        {!rows.length ? <p style={ui.muted}>אין דירות מוגדרות בבניין.</p> : !open ? (
          <div><Button size="sm" onClick={() => setOpen(true)}>עריכת {rows.length} דירות</Button></div>
        ) : (
          <>
            <ul style={ui.list}>
              {rows.map((r) => (
                <li key={r.unit_key} style={{ ...ui.item, ...ui.row, alignItems: 'flex-end' }}>
                  <span style={{ ...ui.title, minWidth: 70, alignSelf: 'center' }}>דירה {r.unit_label}</span>
                  <label style={{ ...ui.label, width: 120 }}>
                    סכום (₪)
                    <input style={ui.input} type="number" min="0" placeholder={defaultAmount ? String(defaultAmount) : ''} value={r.text} disabled={!canWrite || r.exempt} onChange={(e) => patch(r.unit_key, { text: e.target.value })} />
                  </label>
                  <label style={{ ...ui.label, flex: 1, minWidth: 150 }}>
                    משלם
                    <select style={ui.input} value={r.payer_resident_id ?? ''} disabled={!canWrite} onChange={(e) => patch(r.unit_key, { payer_resident_id: e.target.value || null })}>
                      <option value="">אוטומטי</option>
                      {r.residents.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
                    </select>
                  </label>
                  <label style={{ ...ui.check, minHeight: 40 }}>
                    <input type="checkbox" checked={r.exempt} disabled={!canWrite} onChange={(e) => patch(r.unit_key, { exempt: e.target.checked })} />
                    פטור
                  </label>
                </li>
              ))}
            </ul>
            {canWrite ? (
              <div>
                <Button
                  size="sm"
                  variant="primary"
                  onClick={() =>
                    void save({
                      action: 'unit_rates',
                      rates: rows.slice(0, 500).map((r) => ({
                        unit_label: r.unit_label,
                        amount: Number(r.text) > 0 ? Number(r.text) : null,
                        payer_resident_id: r.payer_resident_id,
                        exempt: r.exempt,
                      })),
                    }, 'התעריפים נשמרו')
                  }
                >
                  שמירת התעריפים
                </Button>
              </div>
            ) : null}
          </>
        )}
      </div>
    </Card>
  )
}

export function StandingOrdersCard({ orders, canWrite, save }: { orders: StandingOrder[]; canWrite: boolean; save: Save }) {
  if (!orders.length) return null
  return (
    <Card title="הוראות קבע באשראי">
      <ul style={ui.list}>
        {orders.map((o) => (
          <li key={o.id} style={{ ...ui.item, ...ui.between }}>
            <span style={{ fontSize: 14 }}>
              {o.resident_name || 'דייר'}{o.card_last4 ? ` · •••• ${o.card_last4}` : ''} · עד ₪{Number(o.max_amount)}{o.status === 'paused' ? ' · מושהית' : ''}
            </span>
            {canWrite ? (
              <div style={ui.row}>
                <Button size="sm" variant="ghost" onClick={() => void save({ action: 'standing_order', order_id: o.id, status: o.status === 'paused' ? 'active' : 'paused' })}>
                  {o.status === 'paused' ? 'חידוש' : 'השהיה'}
                </Button>
                <Button size="sm" variant="ghost" onClick={() => window.confirm('לבטל את הוראת הקבע?') && void save({ action: 'standing_order', order_id: o.id, status: 'cancelled' }, 'הוראת הקבע בוטלה')}>
                  ביטול
                </Button>
              </div>
            ) : null}
          </li>
        ))}
      </ul>
    </Card>
  )
}
