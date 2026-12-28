'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { Button, Card, EmptyState, FilterTabs, KpiCard, KpiRow, LoadingSpinner, MobileHeader, PageHeader, theme, useMobileMenu } from '@/app/components/ui'
import { managerV2 } from '@/app/components/ui/manager-v2-surface'
import type { AutomationAction, AutomationConfig, AutomationMode, AutomationPolicy } from '@/lib/automation/policy'
import type { AutomationException } from '@/lib/automation/store'
import { toast } from '@/lib/errors/error-handler'
import { useIsMobile } from '@/lib/hooks/use-is-mobile'
import { fetchWithTimeout, MUTATION_FETCH_TIMEOUT_MS } from '@/lib/shared/fetch-with-timeout'
import { AutomationConnections } from './AutomationConnections'
import { BuildingAutomation } from './BuildingAutomation'
import { ExceptionCard, type OpenCharge } from './ExceptionCard'
import { automationPost, errorText, formatMinutes, formatWhen } from './automation-api'
import { chipStyle, ui } from './automation-styles'

type Policy = AutomationPolicy & { label: string; available: boolean; config: Required<AutomationConfig> }
type Overview = {
  policies: Policy[]
  exceptions: AutomationException[]
  activity: Array<{ id: string; project_id: string | null; summary: string; actor: string; created_at: string }>
  last_30_days: { automatic_actions: number; minutes_saved: number }
  projects: Array<{ id: string; name: string }>
  workers: Array<{ id: string; full_name: string }>
  charges: OpenCharge[]
  documents: Record<string, { url: string | null; channel: string }>
  access: { write: boolean; admin: boolean; collections: boolean }
}

const MODES: Array<{ value: AutomationMode; label: string }> = [
  { value: 'off', label: 'כבוי' },
  { value: 'approve', label: 'באישורי' },
  { value: 'auto', label: 'אוטומטי' },
]

const CONFIG_FIELDS: Partial<Record<AutomationAction, Array<{ key: keyof AutomationConfig; label: string; min: number; max: number }>>> = {
  ticket_followup: [{ key: 'followup_hours', label: 'שעות עד תזכורת', min: 1, max: 168 }],
  collection_reminders: [
    { key: 'max_reminders', label: 'מספר תזכורות', min: 1, max: 6 },
    { key: 'reminder_gap_days', label: 'ימים בין תזכורות', min: 2, max: 30 },
  ],
  expense_intake: [{ key: 'max_amount', label: 'תקרה לרישום אוטומטי (₪)', min: 1, max: 1_000_000 }],
  accounting_sync: [{ key: 'max_amount', label: 'תקרה להעברה אוטומטית (₪)', min: 1, max: 1_000_000 }],
}

const HINTS: Record<AutomationAction, string> = {
  ticket_assign: 'בוחרת עובד לפי מי שטיפל בתקלות דומות בבניין.',
  ticket_followup: 'מזכירה לעובד על תקלה שלא התקדמה, ואז מעבירה אליכם.',
  collection_cycle: 'פותחת חיוב חודשי לכל דירה לפי הגדרות הבניין.',
  collection_reminders: 'שולחת SMS לחייבים אחרי מועד התשלום.',
  bank_match: 'משייכת העברות בנקאיות לחיובים, כולל משלמים מוכרים.',
  expense_intake: 'קולטת חשבוניות ממייל ומ־WhatsApp ולומדת את הספקים.',
  expense_reconcile: 'מסמנת הוצאות כשולמו כשהחיוב מופיע בבנק.',
  accounting_sync: 'מעבירה הוצאות שנרשמו ל־SUMIT כטיוטה.',
}

export function AutomationCenter() {
  const isMobile = useIsMobile()
  const { openMenu } = useMobileMenu()
  const [data, setData] = useState<Overview | null>(null)
  const [state, setState] = useState<'loading' | 'ready' | 'disabled' | 'error'>('loading')
  const [tab, setTab] = useState('queue')
  const [running, setRunning] = useState(false)
  const mailboxHandled = useRef(false)

  const load = useCallback(async () => {
    try {
      const res = await fetchWithTimeout('/api/automation', { method: 'GET' }, MUTATION_FETCH_TIMEOUT_MS)
      const json = await res.json().catch(() => ({}))
      if (json.code === 'AUTOMATION_DISABLED') return setState('disabled')
      if (!res.ok) return setState('error')
      setData(json as Overview)
      setState('ready')
    } catch {
      setState('error')
    }
  }, [])

  useEffect(() => {
    const mailbox = new URLSearchParams(window.location.search).get('mailbox')
    if (mailbox && !mailboxHandled.current) {
      mailboxHandled.current = true
      window.history.replaceState(null, '', '/automation')
      setTab('connections')
      void automationPost<{ status: string }>('/api/automation/mailboxes', { action: 'refresh', mailbox_id: mailbox })
        .then((r) => (r.status === 'active' ? toast.success('תיבת המייל חוברה') : toast.error('החיבור לתיבת המייל לא הושלם')))
        .catch((e) => toast.error(errorText(e)))
        .finally(() => void load())
      return
    }
    void load()
  }, [load])

  async function runNow() {
    setRunning(true)
    try {
      await automationPost('/api/automation/run', {}, 300_000)
      toast.success('האוטומציה רצה')
      await load()
    } catch (e) {
      toast.error(errorText(e))
    } finally {
      setRunning(false)
    }
  }

  const tabs = [
    { value: 'queue', label: `לטיפול (${data?.exceptions.length ?? 0})` },
    { value: 'policies', label: 'הגדרות' },
    { value: 'buildings', label: 'בניינים' },
    { value: 'connections', label: 'חיבורים' },
    { value: 'activity', label: 'פעילות' },
  ]
  const names = new Map(data?.projects.map((p) => [p.id, p.name]) ?? [])
  const runBtn = data?.access.write ? (
    <Button onClick={() => void runNow()} loading={running} disabled={running}>הרצה עכשיו</Button>
  ) : null

  return (
    <>
      {isMobile ? <MobileHeader title="אוטומציה" subtitle="BINO עובדת בשבילכם" onMenuClick={openMenu} /> : null}
      <div dir="rtl" style={isMobile ? managerV2.contentMobile : managerV2.contentNarrow}>
        {!isMobile ? <PageHeader title="אוטומציה" subtitle="המערכת מטפלת בשגרה ומעבירה אליכם רק חריגים" actions={runBtn} /> : null}
        {state === 'loading' ? <LoadingSpinner /> : null}
        {state === 'disabled' ? <EmptyState title="האוטומציה עדיין כבויה" description="מנוע האוטומציה לא הופעל בפלטפורמה." /> : null}
        {state === 'error' ? <EmptyState title="לא הצלחנו לטעון את האוטומציה" action={{ label: 'נסו שוב', onClick: () => void load() }} /> : null}
        {state === 'ready' && data ? (
          <div style={managerV2.sectionGap}>
            {isMobile && runBtn ? <div>{runBtn}</div> : null}
            <KpiRow columns={3} isMobile={isMobile}>
              <KpiCard label="ממתין להחלטה" value={data.exceptions.length} accent={data.exceptions.length ? 'warning' : 'success'} onClick={() => setTab('queue')} />
              <KpiCard label="בוצע אוטומטית" value={data.last_30_days.automatic_actions} hint="30 ימים אחרונים" onClick={() => setTab('activity')} />
              <KpiCard
                label="זמן שנחסך"
                value={data.last_30_days.minutes_saved >= 60 ? `${Math.round(data.last_30_days.minutes_saved / 6) / 10} שע׳` : formatMinutes(data.last_30_days.minutes_saved)}
                hint="הערכה, 30 ימים"
                accent="success"
              />
            </KpiRow>
            {isMobile ? (
              <div style={ui.row}>
                {tabs.map((t) => (
                  <button key={t.value} type="button" aria-pressed={tab === t.value} onClick={() => setTab(t.value)}
                    style={chipStyle(tab === t.value)}>
                    {t.label}
                  </button>
                ))}
              </div>
            ) : (
              <FilterTabs value={tab} onChange={setTab} options={tabs} />
            )}

            {tab === 'queue' ? (
              data.exceptions.length ? (
                <div style={ui.stack}>
                  {data.exceptions.map((e) => (
                    <ExceptionCard
                      key={e.id}
                      item={e}
                      projectName={e.project_id ? names.get(e.project_id) : undefined}
                      workers={data.workers}
                      charges={data.charges}
                      document={e.entity_id ? data.documents[e.entity_id] : undefined}
                      canWrite={data.access.write}
                      onDone={() => void load()}
                    />
                  ))}
                </div>
              ) : (
                <EmptyState
                  title="אין חריגים שממתינים לכם"
                  description={data.policies.some((p) => p.mode !== 'off') ? 'כל מה שהמערכת זיהתה טופל.' : 'הפעילו פעולות בלשונית ההגדרות כדי להתחיל.'}
                />
              )
            ) : null}

            {tab === 'policies' ? (
              <Card title="מה המערכת עושה לבד" subtitle="גם במצב אוטומטי, מקרה לא ודאי יגיע אליכם">
                {data.policies.map((p) => (
                  <PolicyRow key={p.action} policy={p} canWrite={data.access.write} onSaved={() => void load()} />
                ))}
              </Card>
            ) : null}

            {tab === 'buildings' ? <BuildingAutomation projects={data.projects} canWrite={data.access.write} collections={data.access.collections} /> : null}
            {tab === 'connections' ? <AutomationConnections projects={data.projects} isAdmin={data.access.admin} canWrite={data.access.write} /> : null}

            {tab === 'activity' ? (
              <Card title="פעילות אחרונה">
                {data.activity.length ? (
                  <ul style={ui.list}>
                    {data.activity.map((a) => (
                      <li key={a.id} style={{ ...ui.item, ...ui.between }}>
                        <div style={ui.row}>
                          <span style={{ ...ui.chip, ...(a.actor === 'system' ? { background: theme.colors.successMuted, color: theme.colors.success } : {}) }}>
                            {a.actor === 'system' ? 'אוטומטי' : 'מנהל'}
                          </span>
                          <span style={{ fontSize: 14 }}>{a.summary}</span>
                        </div>
                        <span style={ui.muted}>
                          {a.project_id && names.get(a.project_id) ? `${names.get(a.project_id)} · ` : ''}
                          {formatWhen(a.created_at)}
                        </span>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p style={ui.muted}>עדיין אין פעילות.</p>
                )}
              </Card>
            ) : null}
          </div>
        ) : null}
      </div>
    </>
  )
}

function PolicyRow({ policy, canWrite, onSaved }: { policy: Policy; canWrite: boolean; onSaved: () => void }) {
  const fields = CONFIG_FIELDS[policy.action] ?? []
  const [config, setConfig] = useState(policy.config)
  const [busy, setBusy] = useState(false)

  async function save(mode: AutomationMode) {
    setBusy(true)
    try {
      const payload = Object.fromEntries(fields.map((f) => [f.key, config[f.key]]))
      await automationPost('/api/automation', { action: policy.action, mode, config: payload })
      onSaved()
    } catch (e) {
      toast.error(errorText(e))
    } finally {
      setBusy(false)
    }
  }

  const dirty = fields.some((f) => config[f.key] !== policy.config[f.key])
  return (
    <div style={{ ...ui.item, display: 'flex', flexDirection: 'column', gap: 10 }}>
      <div style={ui.between}>
        <div style={{ flex: 1, minWidth: 220 }}>
          <p style={ui.title}>{policy.label}</p>
          <p style={ui.muted}>{policy.available ? HINTS[policy.action] : 'דורש את תוסף הגבייה'}</p>
        </div>
        <div role="group" aria-label={policy.label} style={ui.row}>
          {MODES.map((m) => (
            <button
              key={m.value}
              type="button"
              aria-pressed={policy.mode === m.value}
              disabled={!canWrite || busy || (!policy.available && m.value !== 'off')}
              onClick={() => policy.mode !== m.value && void save(m.value)}
              style={{ ...chipStyle(policy.mode === m.value), opacity: policy.available || m.value === 'off' ? 1 : 0.5 }}
            >
              {m.label}
            </button>
          ))}
        </div>
      </div>
      {policy.mode !== 'off' && fields.length ? (
        <div style={{ ...ui.row, alignItems: 'flex-end' }}>
          {fields.map((f) => (
            <label key={f.key} style={{ ...ui.label, width: 180 }}>
              {f.label}
              <input
                style={ui.input}
                type="number"
                min={f.min}
                max={f.max}
                value={config[f.key]}
                disabled={!canWrite}
                onChange={(e) => setConfig({ ...config, [f.key]: Number(e.target.value) })}
              />
            </label>
          ))}
          {dirty ? <Button size="sm" variant="primary" disabled={busy} onClick={() => void save(policy.mode)}>שמירה</Button> : null}
        </div>
      ) : null}
    </div>
  )
}
