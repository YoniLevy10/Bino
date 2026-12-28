import type { SupabaseClient } from '@supabase/supabase-js'
import { isBuildingFinancePlatformEnabled } from '@/lib/building-finance/platform-gate'
import { normalizePhone019 } from '@/lib/sms/sms-019-core'
import { downloadWhatsAppMedia } from '@/lib/whatsapp/whatsapp-media'
import type { ParsedWhatsAppMessage } from '@/lib/whatsapp/whatsapp-parser'
import { collectWorkerPhones } from '@/lib/worker/worker-phones'
import { ingestExpenseDocument } from '@/lib/automation/expense-inbox'
import { isAutomationEnabled } from '@/lib/automation/flags'
import { loadActivePolicies } from '@/lib/automation/store'
import { askInSession } from '@/lib/automation/messaging'

/** Only an explicit "הוצאה <building>" caption turns a WhatsApp file into an expense. */
export function parseExpenseCaption(caption: string | null | undefined): string | null {
  const m = (caption ?? '').trim().match(/^(?:הוצאה|חשבונית|expense|invoice)(?:[\s:]+([\s\S]*))?$/i)
  return m ? (m[1] ?? '').trim() : null
}

function norm(s: string): string {
  return s.toLowerCase().replace(/["'׳״]/g, '').replace(/[^\p{L}\p{N}]+/gu, ' ').trim()
}

export function findExpenseBuilding(
  hint: string,
  projects: Array<{ id: string; name: string | null; project_code?: string | null }>
): { id: string; name: string } | null {
  const h = norm(hint)
  if (!h) return null
  const scored = projects
    .map((p) => {
      const name = norm(p.name ?? '')
      const code = norm(p.project_code ?? '')
      let score = 0
      if (name && name === h) score = 1000
      else if (code && code === h) score = 1000
      else if (name.length >= 3 && ` ${h} `.includes(` ${name} `)) score = name.length
      else if (h.length >= 3 && ` ${name} `.includes(` ${h} `)) score = h.length
      return { p, score }
    })
    .filter((s) => s.score > 0)
    .sort((a, b) => b.score - a.score)
  if (!scored.length || (scored[1] && scored[1].score === scored[0].score)) return null
  return { id: scored[0].p.id, name: scored[0].p.name ?? '' }
}

async function findStaff(admin: SupabaseClient, clientId: string, from: string, managerPhone: string | null) {
  const phone = normalizePhone019(from)
  if (!phone) return null
  if (managerPhone && normalizePhone019(managerPhone) === phone) return { workerId: null }
  const { data } = await admin
    .from('workers')
    .select('id, phone, extra_phones')
    .eq('client_id', clientId)
    .eq('is_active', true)
    .is('deleted_at', null)
    .limit(300)
  const w = (data ?? []).find((x) => collectWorkerPhones(x).some((p) => normalizePhone019(p) === phone))
  return w ? { workerId: (w.id as string | undefined) ?? null } : null
}

/** Empty string means the reply was already sent as an interactive prompt. */
export const HANDLED_SILENTLY = ''

/**
 * Returns a reply when the message was handled as an expense, or null to let
 * the normal WhatsApp flow continue.
 */
export async function handleWhatsAppExpense(
  admin: SupabaseClient,
  input: { clientId: string; message: ParsedWhatsAppMessage; managerPhone: string | null; accessToken?: string }
): Promise<string | null> {
  if (!isAutomationEnabled() || !isBuildingFinancePlatformEnabled()) return null
  const { message, clientId } = input
  const kind = message.mediaType
  if (!message.mediaId || (kind !== 'image' && kind !== 'document')) return null
  const hint = parseExpenseCaption(kind === 'document' ? message.documentCaption : message.textBody)
  if (hint === null) return null

  const { policies } = await loadActivePolicies(admin, clientId)
  if (policies.expense_intake.mode === 'off') return null
  const staff = await findStaff(admin, clientId, message.from, input.managerPhone)
  if (!staff) return null

  const { data: projects } = await admin
    .from('projects')
    .select('id, name, project_code, is_active')
    .eq('client_id', clientId)
    .limit(500)
  const active = (projects ?? []).filter((p) => p.is_active !== false)
  const building = findExpenseBuilding(hint, active)

  const media = await downloadWhatsAppMedia(message.mediaId, kind, input.accessToken)
  if (!media) return 'לא הצלחתי להוריד את הקובץ. נסו לשלוח שוב.'
  const res = await ingestExpenseDocument(admin, {
    clientId,
    projectId: building?.id ?? null,
    channel: 'whatsapp',
    bytes: media.buffer,
    fileName: message.documentName ?? null,
    subject: `הוצאה מ־WhatsApp${building ? ` · ${building.name}` : hint ? ` · ${hint.slice(0, 80)}` : ''}`,
    workerId: staff.workerId,
  }).catch(() => null)
  if (!res) return 'קליטת ההוצאה נכשלה. נסו לשלוח שוב.'
  if (res.status === 'duplicate') return 'ההוצאה הזו כבר התקבלה.'
  if (res.status === 'rejected') return 'אפשר לשלוח רק PDF או תמונה עד 10MB.'
  const assigned = building ?? active.find((p) => p.id === res.projectId)
  if (!assigned) {
    let choices = active
    if (staff.workerId) {
      const { data: profile } = await admin.from('worker_dispatch_profiles').select('project_ids').eq('worker_id', staff.workerId).maybeSingle()
      const mine = new Set((profile?.project_ids as string[] | undefined) ?? [])
      choices = [...active].sort((a, b) => Number(mine.has(b.id as string)) - Number(mine.has(a.id as string)))
    }
    choices = choices.slice(0, 10)
    const asked = await askInSession(admin, {
      clientId,
      phone: message.from,
      audience: 'worker',
      body: 'שמרתי את החשבונית. לאיזה בניין היא שייכת?',
      kind: 'expense_building',
      data: { item_id: res.itemId, projects: choices.map((c) => c.id) },
      options: choices.map((c, i) => ({ key: `p${i}`, label: (c.name as string) || 'בניין' })),
    }).catch(() => false)
    return asked ? HANDLED_SILENTLY : 'שמרתי את החשבונית. המנהל ישייך אותה לבניין.'
  }
  if (res.status === 'recorded') return `ההוצאה נרשמה בבניין ${assigned.name}.`
  return `ההוצאה התקבלה עבור ${assigned.name} וממתינה לאישור.`
}
