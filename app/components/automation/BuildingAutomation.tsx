'use client'

import { useCallback, useEffect, useState } from 'react'
import { Button, Card, LoadingSpinner } from '@/app/components/ui'
import { toast } from '@/lib/errors/error-handler'
import { automationGet, automationPost, errorText, formatWhen, toBase64 } from './automation-api'
import { BankAccountForm, StandingOrdersCard, UnitRatesCard, type BankAccount, type StandingOrder, type UnitRow } from './BuildingFinance'
import { ui } from './automation-styles'

type Inbox = { address: string | null; allowed_senders: string[]; match_keywords: string[]; is_active: boolean }
type Building = {
  bank_accounts: Array<{ id: string; display_name: string | null; account_type: string | null; linked_project_id: string | null }>
  expense_inbox: Inbox | null
  expense_items: Array<{ id: string; vendor_name: string | null; amount: number | null; status: string; channel: string; created_at: string; subject: string | null }>
  collection_plan: { default_amount: number; billing_day: number; due_days: number; is_active: boolean } | null
  bank_account: BankAccount | null
  units: UnitRow[]
  missing_units: string[]
  standing_orders: StandingOrder[]
  ignore_rules: Array<{ id: string; label: string; reason: string }>
}

const STATUS: Record<string, string> = { pending_review: 'ממתין לאישור', recorded: 'נרשם', rejected: 'נדחה' }

function splitList(v: string): string[] {
  return v.split(/[,\n]/).map((s) => s.trim()).filter(Boolean)
}

export function BuildingAutomation({
  projects,
  canWrite,
  collections,
  initialProject,
}: {
  initialProject?: string
  projects: Array<{ id: string; name: string }>
  canWrite: boolean
  collections: boolean
}) {
  const [projectId, setProjectId] = useState(initialProject ?? projects[0]?.id ?? '')
  if (!projects.length) return <p style={ui.muted}>אין בניינים פעילים.</p>
  return (
    <div style={ui.stack}>
      <label style={{ ...ui.label, maxWidth: 360 }}>
        בניין
        <select style={ui.input} value={projectId} onChange={(e) => setProjectId(e.target.value)}>
          {projects.map((p) => (
            <option key={p.id} value={p.id}>{p.name}</option>
          ))}
        </select>
      </label>
      <BuildingSettings key={projectId} projectId={projectId} canWrite={canWrite} collections={collections} />
    </div>
  )
}

function BuildingSettings({ projectId, canWrite, collections }: { projectId: string; canWrite: boolean; collections: boolean }) {
  const [data, setData] = useState<Building | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [senders, setSenders] = useState('')
  const [keywords, setKeywords] = useState('')
  const [amount, setAmount] = useState('')
  const [billingDay, setBillingDay] = useState('1')
  const [dueDays, setDueDays] = useState('10')
  const [planActive, setPlanActive] = useState(true)
  const [account, setAccount] = useState('')

  const load = useCallback(async () => {
    try {
      const d = await automationGet<Building>(`/api/automation/building?project_id=${projectId}`)
      setData(d)
      setError(null)
      setSenders(d.expense_inbox?.allowed_senders.join(', ') ?? '')
      setKeywords(d.expense_inbox?.match_keywords.join(', ') ?? '')
      if (d.collection_plan) {
        setAmount(String(Number(d.collection_plan.default_amount)))
        setBillingDay(String(d.collection_plan.billing_day))
        setDueDays(String(d.collection_plan.due_days))
        setPlanActive(d.collection_plan.is_active)
      }
    } catch (e) {
      setError(errorText(e))
    }
  }, [projectId])

  useEffect(() => {
    void load()
  }, [load])

  async function save(body: Record<string, unknown>, done = 'נשמר') {
    setBusy(true)
    try {
      await automationPost('/api/automation/building', { ...body, project_id: projectId }, 120_000)
      toast.success(done)
      await load()
    } catch (e) {
      toast.error(errorText(e))
    } finally {
      setBusy(false)
    }
  }

  async function upload(file: File) {
    if (file.size > 3_000_000) {
      toast.error('אפשר להעלות קובץ עד 3MB')
      return
    }
    setBusy(true)
    try {
      const res = await automationPost<{ result: { status: string } }>(
        '/api/automation/expenses',
        { project_id: projectId, filename: file.name, subject: file.name, content_base64: await toBase64(file) },
        60_000
      )
      toast.success(res.result.status === 'duplicate' ? 'המסמך כבר התקבל' : 'המסמך נקלט')
      await load()
    } catch (e) {
      toast.error(errorText(e))
    } finally {
      setBusy(false)
    }
  }

  if (error) return <p style={ui.muted}>{error}</p>
  if (!data) return <LoadingSpinner />

  const inbox = data.expense_inbox
  const linked = data.bank_accounts.filter((a) => a.linked_project_id === projectId)
  const free = data.bank_accounts.filter((a) => !a.linked_project_id)
  const disabled = !canWrite || busy

  return (
    <div style={ui.stack}>
      <Card title="הוצאות הבניין" subtitle="חשבוניות שמגיעות לכאן נקראות ונרשמות אוטומטית">
        <div style={ui.stack}>
          {inbox ? (
            <>
              {inbox.address ? (
                <div style={ui.stack}>
                  <p style={ui.muted}>כתובת המייל של הבניין. אפשר למסור אותה לספקים או להעביר אליה חשבוניות.</p>
                  <div style={ui.code}>{inbox.address}</div>
                  <div>
                    <Button size="sm" onClick={() => void navigator.clipboard.writeText(inbox.address!).then(() => toast.success('הכתובת הועתקה'))}>
                      העתקת הכתובת
                    </Button>
                  </div>
                </div>
              ) : (
                <p style={ui.muted}>חברו תיבת מייל בלשונית החיבורים כדי לקבל כתובת ייעודית לבניין.</p>
              )}
              <label style={ui.label}>
                מילות זיהוי (שם הבניין, מספר לקוח בחשבון החשמל או המים)
                <input style={ui.input} value={keywords} onChange={(e) => setKeywords(e.target.value)} disabled={!canWrite} placeholder="הרצל 10, 340123456" />
              </label>
              <label style={ui.label}>
                שולחים מורשים (מייל או @domain, מופרדים בפסיק)
                <input style={ui.input} dir="ltr" value={senders} onChange={(e) => setSenders(e.target.value)} disabled={!canWrite} placeholder="@iec.co.il" />
              </label>
              <div style={ui.row}>
                <Button variant="primary" size="sm" disabled={disabled} onClick={() => void save({ action: 'expense_inbox', allowed_senders: splitList(senders), match_keywords: splitList(keywords) })}>
                  שמירה
                </Button>
                <Button size="sm" variant="ghost" disabled={disabled} onClick={() => void save({ action: 'expense_inbox', is_active: !inbox.is_active })}>
                  {inbox.is_active ? 'השהיית קליטה' : 'הפעלת קליטה'}
                </Button>
              </div>
            </>
          ) : (
            <div>
              <Button variant="primary" disabled={disabled} onClick={() => void save({ action: 'expense_inbox' }, 'קליטת ההוצאות הופעלה')}>
                הפעלת קליטת הוצאות לבניין
              </Button>
            </div>
          )}
          {canWrite ? (
            <label style={ui.label}>
              העלאת חשבונית ידנית
              <input
                type="file"
                accept="application/pdf,image/jpeg,image/png,image/webp"
                disabled={busy}
                onChange={(e) => {
                  const f = e.target.files?.[0]
                  if (f) void upload(f)
                  e.target.value = ''
                }}
              />
            </label>
          ) : null}
          {data.expense_items.length ? (
            <ul style={ui.list}>
              {data.expense_items.slice(0, 10).map((i) => (
                <li key={i.id} style={{ ...ui.item, ...ui.between }}>
                  <span style={{ fontSize: 14 }}>{i.vendor_name || i.subject || 'מסמך'}</span>
                  <span style={ui.muted}>
                    {i.amount != null ? `₪${Number(i.amount)} · ` : ''}
                    {STATUS[i.status] ?? i.status} · {formatWhen(i.created_at)}
                  </span>
                </li>
              ))}
            </ul>
          ) : null}
        </div>
      </Card>

      <Card title="חשבון בנק" subtitle="פרטי החשבון מוצגים לדיירים, והתנועות משויכות לבניין">
        <div style={ui.stack}>
          {linked.map((a) => (
            <div key={a.id} style={ui.between}>
              <span style={{ fontSize: 14 }}>{a.display_name || a.account_type || 'חשבון'}</span>
              <Button size="sm" variant="ghost" disabled={disabled} onClick={() => void save({ action: 'unlink_bank', bank_account_id: a.id }, 'החשבון נותק')}>
                ניתוק
              </Button>
            </div>
          ))}
          {free.length ? (
            <div style={ui.row}>
              <select aria-label="חשבון בנק" style={{ ...ui.input, flex: 1, minWidth: 200 }} value={account} onChange={(e) => setAccount(e.target.value)} disabled={!canWrite}>
                <option value="">בחרו חשבון</option>
                {free.map((a) => (
                  <option key={a.id} value={a.id}>{a.display_name || a.account_type || 'חשבון'}</option>
                ))}
              </select>
              <Button size="sm" variant="primary" disabled={disabled || !account} onClick={() => void save({ action: 'link_bank', bank_account_id: account }, 'החשבון קושר').then(() => setAccount(''))}>
                קישור
              </Button>
            </div>
          ) : !linked.length ? (
            <p style={ui.muted}>אין חיבור בנקאות פתוחה. אפשר לייבא קובץ תנועות מהבנק.</p>
          ) : null}
          <BankAccountForm key={JSON.stringify(data.bank_account)} projectId={projectId} account={data.bank_account} rules={data.ignore_rules} canWrite={canWrite} save={save} reload={load} />
        </div>
      </Card>

      {collections ? (
        <Card title="גבייה חודשית" subtitle="חיוב אחד לכל דירה בכל חודש">
          <div style={ui.stack}>
            <div style={ui.grid}>
              <label style={ui.label}>
                סכום ברירת מחדל לדירה (₪)
                <input style={ui.input} type="number" min="1" value={amount} onChange={(e) => setAmount(e.target.value)} disabled={!canWrite} />
              </label>
              <label style={ui.label}>
                יום בחודש
                <input style={ui.input} type="number" min="1" max="28" value={billingDay} onChange={(e) => setBillingDay(e.target.value)} disabled={!canWrite} />
              </label>
              <label style={ui.label}>
                ימים לתשלום
                <input style={ui.input} type="number" min="1" max="28" value={dueDays} onChange={(e) => setDueDays(e.target.value)} disabled={!canWrite} />
              </label>
            </div>
            <label style={ui.check}>
              <input type="checkbox" checked={planActive} onChange={(e) => setPlanActive(e.target.checked)} disabled={!canWrite} />
              פעיל
            </label>
            <div>
              <Button
                variant="primary"
                size="sm"
                disabled={disabled || !(Number(amount) > 0)}
                onClick={() =>
                  void save({
                    action: 'collection_plan',
                    default_amount: Number(amount),
                    billing_day: Number(billingDay),
                    due_days: Number(dueDays),
                    is_active: planActive,
                  })
                }
              >
                שמירה
              </Button>
            </div>
          </div>
        </Card>
      ) : null}
      {collections ? (
        <>
          <UnitRatesCard
            key={JSON.stringify(data.units)}
            units={data.units}
            missing={data.missing_units}
            defaultAmount={data.collection_plan ? Number(data.collection_plan.default_amount) : null}
            canWrite={!disabled}
            save={save}
          />
          <StandingOrdersCard orders={data.standing_orders} canWrite={!disabled} save={save} />
        </>
      ) : null}
    </div>
  )
}
