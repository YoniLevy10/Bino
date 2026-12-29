'use client'

import { useState, type CSSProperties } from 'react'
import { fetchWithTimeout, MUTATION_FETCH_TIMEOUT_MS } from '@/lib/shared/fetch-with-timeout'
import { toast } from '@/lib/errors/error-handler'
import { Button, Card, Select, theme } from '@/app/components/ui'
import {
  MAINTENANCE_CADENCES,
  MAINTENANCE_CADENCE_LABELS,
  type MaintenanceCadence,
} from '@/lib/maintenance/maintenance-cadence'
import {
  MONTH_DAY_OPTIONS,
  WEEKDAY_OPTIONS,
  dueAtFromSchedule,
  scheduleFromDueAt,
} from '@/lib/maintenance/maintenance-schedule'

type ProjectOpt = { id: string; name: string }

type Props = {
  projects: ProjectOpt[]
  onApplied?: () => void
}

export function TasksTemplatesBar({ projects, onApplied }: Props) {
  const initial = scheduleFromDueAt(null)
  const [projectId, setProjectId] = useState(projects[0]?.id || '')
  const [title, setTitle] = useState('')
  const [cadence, setCadence] = useState<MaintenanceCadence>('weekly')
  const [weekday, setWeekday] = useState(initial.weekday)
  const [monthDay, setMonthDay] = useState('1')
  const [time, setTime] = useState('09:00')
  const [date, setDate] = useState(initial.date)
  const [busy, setBusy] = useState(false)

  async function save() {
    if (!projectId) {
      toast.error('בחרו בניין')
      return
    }
    if (!title.trim()) {
      toast.error('כתבו שם משימה')
      return
    }
    setBusy(true)
    try {
      const res = await fetchWithTimeout(
        '/api/maintenance-tasks',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            title: title.trim(),
            project_id: projectId,
            cadence,
            due_at: dueAtFromSchedule(cadence, { weekday, monthDay, time, date }),
            sync_to_calendar: true,
          }),
        },
        MUTATION_FETCH_TIMEOUT_MS
      )
      const json = (await res.json().catch(() => ({}))) as { error?: string }
      if (!res.ok) {
        toast.error(typeof json.error === 'string' ? json.error : 'שמירת המשימה נכשלה')
        return
      }
      toast.success('המשימה נוספה')
      setTitle('')
      onApplied?.()
    } catch {
      toast.error('שגיאת חיבור')
    } finally {
      setBusy(false)
    }
  }

  return (
    <Card title="משימה קבועה לבניין" subtitle="בחרו בניין, שם, תדירות, יום ושעה.">
      <div style={styles.grid}>
        <label style={styles.field}>
          <span style={styles.label}>בניין</span>
          <Select
            value={projectId}
            onChange={setProjectId}
            placeholder="בחירת בניין…"
            options={projects.map((p) => ({ label: p.name, value: p.id }))}
            style={{ width: '100%' }}
          />
        </label>
        <label style={styles.field}>
          <span style={styles.label}>שם המשימה</span>
          <input
            style={styles.input}
            placeholder="למשל: ניקוי חדר מדרגות"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
          />
        </label>
        <label style={styles.field}>
          <span style={styles.label}>תדירות</span>
          <Select
            value={cadence}
            onChange={(value) => setCadence(value as MaintenanceCadence)}
            options={MAINTENANCE_CADENCES.map((c) => ({
              label: MAINTENANCE_CADENCE_LABELS[c],
              value: c,
            }))}
            style={{ width: '100%' }}
          />
        </label>
        {cadence === 'weekly' ? (
          <label style={styles.field}>
            <span style={styles.label}>יום</span>
            <Select
              value={weekday}
              onChange={setWeekday}
              options={[...WEEKDAY_OPTIONS]}
              style={{ width: '100%' }}
            />
          </label>
        ) : cadence === 'one_off' ? (
          <label style={styles.field}>
            <span style={styles.label}>תאריך</span>
            <input
              type="date"
              style={styles.input}
              value={date}
              onChange={(e) => setDate(e.target.value)}
            />
          </label>
        ) : (
          <label style={styles.field}>
            <span style={styles.label}>יום בחודש</span>
            <Select
              value={monthDay}
              onChange={setMonthDay}
              options={MONTH_DAY_OPTIONS}
              style={{ width: '100%' }}
            />
          </label>
        )}
        <label style={styles.field}>
          <span style={styles.label}>שעה</span>
          <input
            type="time"
            style={styles.input}
            value={time}
            onChange={(e) => setTime(e.target.value)}
          />
        </label>
        <div style={styles.saveWrap}>
          <Button type="button" disabled={busy} onClick={() => void save()} style={styles.save}>
            {busy ? 'שומר…' : 'הוספת משימה'}
          </Button>
        </div>
      </div>
    </Card>
  )
}

const styles: Record<string, CSSProperties> = {
  grid: {
    display: 'grid',
    gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))',
    gap: 12,
    alignItems: 'end',
  },
  field: {
    display: 'flex',
    flexDirection: 'column',
    gap: 6,
    minWidth: 0,
  },
  label: {
    fontSize: 13,
    fontWeight: 700,
    color: theme.colors.textSecondary,
  },
  input: {
    width: '100%',
    minHeight: 44,
    padding: '10px 12px',
    borderRadius: theme.radius.md,
    border: `1px solid ${theme.colors.border}`,
    fontFamily: 'inherit',
    fontSize: 16,
    background: theme.colors.surface,
    color: theme.colors.textPrimary,
    boxSizing: 'border-box',
  },
  saveWrap: {
    display: 'flex',
    alignItems: 'end',
  },
  save: {
    width: '100%',
    minHeight: 44,
  },
}
