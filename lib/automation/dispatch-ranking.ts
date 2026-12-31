import { matchTicketTopic } from '@/lib/recommendations/topic-keywords'
import { isIsraeliHoliday, israelParts } from '@/lib/automation/schedule'
import { uiCountry } from '@/lib/i18n/runtime'
import { tradeMatches } from '@/lib/automation/trades'

export type WorkerProfile = {
  worker_id: string
  trades: string[]
  project_ids: string[]
  work_days: number[]
  start_hour: number
  end_hour: number
  max_open: number
  available: boolean
  on_call: boolean
}

export const PROFILE_SELECT = 'worker_id, trades, project_ids, work_days, start_hour, end_hour, max_open, available, on_call'

export function defaultProfile(workerId: string): WorkerProfile {
  return { worker_id: workerId, trades: [], project_ids: [], work_days: uiCountry() === 'US' ? [1, 2, 3, 4, 5] : [0, 1, 2, 3, 4], start_hour: 8, end_hour: 17, max_open: 10, available: true, on_call: false }
}

export function isOnShift(p: WorkerProfile, now = new Date()): boolean {
  const { weekday, hour } = israelParts(now)
  return p.work_days.includes(weekday) && hour >= p.start_hour && hour < p.end_hour && (uiCountry() === 'US' || !isIsraeliHoliday(now))
}

export type HistoryTicket = {
  project_id: string | null
  description: string | null
  assigned_worker_id: string | null
  status: string
  created_at: string
  closed_at: string | null
}

export type RankedWorker = { workerId: string; name: string; score: number; reason: string; confident: boolean }

/** Rank workers for a ticket by skill, history, load, availability and past speed. */
export function rankWorkers(input: {
  ticket: { project_id: string | null; description: string | null; priority?: string | null }
  workers: Array<{ id: string; full_name: string }>
  profiles: Map<string, WorkerProfile>
  history: HistoryTicket[]
  openLoad: Map<string, number>
  defaultWorkerId?: string | null
  exclude?: Set<string>
  now?: Date
}): RankedWorker[] {
  const topic = matchTicketTopic(input.ticket.description)?.topicKey ?? null
  const urgent = input.ticket.priority === 'URGENT'
  const stats = new Map<string, { topic: number; building: number; hours: number; closed: number }>()
  for (const h of input.history) {
    if (!h.assigned_worker_id) continue
    const s = stats.get(h.assigned_worker_id) ?? { topic: 0, building: 0, hours: 0, closed: 0 }
    if (topic && matchTicketTopic(h.description)?.topicKey === topic) s.topic++
    if (h.project_id === input.ticket.project_id) s.building++
    if (h.status === 'CLOSED' && h.closed_at) {
      s.hours += Math.max(0, (Date.parse(h.closed_at) - Date.parse(h.created_at)) / 3_600_000)
      s.closed++
    }
    stats.set(h.assigned_worker_id, s)
  }

  const out: RankedWorker[] = []
  for (const w of input.workers) {
    if (input.exclude?.has(w.id)) continue
    const p = input.profiles.get(w.id) ?? defaultProfile(w.id)
    if (!p.available) continue
    if (p.project_ids.length && input.ticket.project_id && !p.project_ids.includes(input.ticket.project_id)) continue
    const load = input.openLoad.get(w.id) ?? 0
    if (load >= p.max_open && !urgent) continue
    const skilled = topic ? p.trades.some((t) => tradeMatches(topic, t)) : false
    // A specialist in other trades is not a candidate.
    if (topic && p.trades.length && !skilled) continue
    const onShift = isOnShift(p, input.now)
    if (urgent && !onShift && !p.on_call && input.profiles.has(w.id)) continue

    const s = stats.get(w.id) ?? { topic: 0, building: 0, hours: 0, closed: 0 }
    const reasons: string[] = []
    let score = 0
    if (skilled) {
      score += 40
      reasons.push('התמחות מתאימה')
    }
    if (s.topic) {
      score += Math.min(25, s.topic * 5)
      reasons.push(`טיפל ב־${s.topic} תקלות דומות`)
    }
    if (s.building) {
      score += Math.min(12, s.building * 2)
      if (!s.topic) reasons.push('מכיר את הבניין')
    }
    if (w.id === input.defaultWorkerId) {
      score += 15
      reasons.push('העובד הקבוע של הבניין')
    }
    if (p.project_ids.length) score += 8
    if (s.closed >= 2) {
      const avg = s.hours / s.closed
      score += avg <= 24 ? 10 : avg <= 72 ? 5 : 0
      if (avg <= 24) reasons.push('זמן טיפול מהיר')
    }
    score -= load * 2
    if (onShift) score += 5
    else if (urgent && p.on_call) score += 10
    out.push({
      workerId: w.id,
      name: w.full_name,
      score,
      reason: [...reasons, `${load} תקלות פתוחות`].join(' · '),
      confident: skilled || s.topic > 0 || w.id === input.defaultWorkerId || input.workers.length === 1 || input.profiles.has(w.id),
    })
  }
  return out.sort((a, b) => b.score - a.score || a.name.localeCompare(b.name))
}

export type Vendor = { id: string; full_name: string; trade: string | null; personal_rating: number | null; use_count: number | null }

export function rankVendors(input: {
  description: string | null
  vendors: Vendor[]
  history: Map<string, { completed: number; declined: number }>
  exclude?: Set<string>
}): Array<Vendor & { score: number; reason: string }> {
  const topic = matchTicketTopic(input.description)?.topicKey ?? null
  if (!topic) return []
  return input.vendors
    .filter((v) => !input.exclude?.has(v.id) && tradeMatches(topic, v.trade))
    .map((v) => {
      const h = input.history.get(v.id) ?? { completed: 0, declined: 0 }
      const score = (v.personal_rating ?? 3) * 10 + Math.min(20, (v.use_count ?? 0) * 2) + h.completed * 5 - h.declined * 5
      const reason = [v.trade, v.personal_rating ? `דירוג ${v.personal_rating}/5` : null, v.use_count ? `${v.use_count} פניות קודמות` : null]
        .filter(Boolean)
        .join(' · ')
      return { ...v, score, reason }
    })
    .sort((a, b) => b.score - a.score)
}

/** Hours before a stalled ticket is followed up. */
export function followupHours(base: number, priority: string | null | undefined, slaHours: number | null | undefined, status: string): number {
  const factor = { URGENT: 0.15, HIGH: 0.5, MEDIUM: 1, LOW: 2 }[priority ?? 'MEDIUM'] ?? 1
  let hours = base * factor
  if (slaHours && slaHours > 0) hours = Math.min(hours, slaHours * (priority === 'LOW' ? 1 : 0.75))
  if (status === 'WAITING_PARTS') hours *= 3
  if (status === 'PROFESSIONAL_ESCORT') hours *= 2
  return Math.max(1, Math.round(hours))
}

export function acceptMinutes(base: number, priority: string | null | undefined): number {
  if (priority === 'URGENT') return Math.min(base, 15)
  if (priority === 'HIGH') return Math.min(base, 60)
  return base
}

/** A quote is unusual when it is far above similar past repairs. */
export function isUnusualQuote(amount: number, similar: number[]): boolean {
  if (similar.length < 3) return false
  const sorted = [...similar].sort((a, b) => a - b)
  const median = sorted[Math.floor(sorted.length / 2)]
  return amount > median * 1.8
}
