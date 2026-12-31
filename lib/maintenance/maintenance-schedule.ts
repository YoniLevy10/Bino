import { uiIntlLocale } from '@/lib/i18n/runtime'
import type { MaintenanceCadence } from '@/lib/maintenance/maintenance-cadence'

export const WEEKDAY_OPTIONS = [
  { value: '0', label: 'יום ראשון' },
  { value: '1', label: 'יום שני' },
  { value: '2', label: 'יום שלישי' },
  { value: '3', label: 'יום רביעי' },
  { value: '4', label: 'יום חמישי' },
  { value: '5', label: 'יום שישי' },
  { value: '6', label: 'יום שבת' },
] as const

export const MONTH_DAY_OPTIONS = Array.from({ length: 28 }, (_, i) => ({
  value: String(i + 1),
  label: String(i + 1),
}))

export type MaintenanceSchedule = {
  weekday: string
  monthDay: string
  time: string
  date: string
}

function pad(n: number): string {
  return String(n).padStart(2, '0')
}

function parseTime(time: string): { hours: number; minutes: number } {
  const match = /^(\d{1,2}):(\d{2})$/.exec(time.trim())
  const hours = match ? Number(match[1]) : 9
  const minutes = match ? Number(match[2]) : 0
  return {
    hours: Number.isFinite(hours) ? Math.min(23, Math.max(0, hours)) : 9,
    minutes: Number.isFinite(minutes) ? Math.min(59, Math.max(0, minutes)) : 0,
  }
}

export function scheduleFromDueAt(iso: string | null | undefined, now = new Date()): MaintenanceSchedule {
  const due = iso ? new Date(iso) : null
  const base = due && !Number.isNaN(due.getTime()) ? due : now
  return {
    weekday: String(base.getDay()),
    monthDay: String(Math.min(28, Math.max(1, base.getDate()))),
    time: `${pad(base.getHours())}:${pad(base.getMinutes())}`,
    date: `${base.getFullYear()}-${pad(base.getMonth() + 1)}-${pad(base.getDate())}`,
  }
}

function atLocal(year: number, month: number, day: number, time: string): Date {
  const { hours, minutes } = parseTime(time)
  return new Date(year, month, day, hours, minutes, 0, 0)
}

/** Next local due date for a simple building / name / cadence / day / time form. */
export function dueAtFromSchedule(
  cadence: MaintenanceCadence,
  schedule: MaintenanceSchedule,
  now = new Date()
): string {
  const { hours, minutes } = parseTime(schedule.time)

  if (cadence === 'one_off') {
    const date = schedule.date || scheduleFromDueAt(null, now).date
    const [year, month, day] = date.split('-').map(Number)
    return atLocal(year, (month || 1) - 1, day || 1, schedule.time).toISOString()
  }

  if (cadence === 'weekly') {
    const weekday = Number(schedule.weekday)
    const next = new Date(now)
    next.setHours(hours, minutes, 0, 0)
    const delta = (weekday - next.getDay() + 7) % 7
    next.setDate(next.getDate() + delta)
    if (next.getTime() <= now.getTime()) next.setDate(next.getDate() + 7)
    return next.toISOString()
  }

  const monthDay = Math.min(28, Math.max(1, Number(schedule.monthDay) || 1))
  const candidate = atLocal(now.getFullYear(), now.getMonth(), monthDay, schedule.time)
  if (candidate.getTime() > now.getTime()) return candidate.toISOString()

  const step = cadence === 'quarterly' ? 3 : cadence === 'yearly' ? 12 : 1
  const next = atLocal(now.getFullYear(), now.getMonth() + step, monthDay, schedule.time)
  return next.toISOString()
}

export function scheduleSummary(cadence: MaintenanceCadence, iso: string | null | undefined): string {
  if (!iso) return ''
  const due = new Date(iso)
  if (Number.isNaN(due.getTime())) return ''
  const time = due.toLocaleTimeString(uiIntlLocale(), { hour: '2-digit', minute: '2-digit' })
  if (cadence === 'weekly') {
    return `${WEEKDAY_OPTIONS[due.getDay()]?.label || ''} · ${time}`
  }
  if (cadence === 'one_off') {
    return due.toLocaleString(uiIntlLocale(), {
      day: 'numeric',
      month: 'short',
      hour: '2-digit',
      minute: '2-digit',
    })
  }
  return `ב־${due.getDate()} לחודש · ${time}`
}
