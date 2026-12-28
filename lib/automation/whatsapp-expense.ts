import type { SupabaseClient } from '@supabase/supabase-js'
import { isBuildingFinancePlatformEnabled } from '@/lib/building-finance/platform-gate'
import { normalizePhone019 } from '@/lib/sms/sms-019-core'
import { downloadWhatsAppMedia } from '@/lib/whatsapp/whatsapp-media'
import type { ParsedWhatsAppMessage } from '@/lib/whatsapp/whatsapp-parser'
import { collectWorkerPhones } from '@/lib/worker/worker-phones'
import { ingestExpenseDocument } from '@/lib/automation/expense-inbox'
import { isAutomationEnabled } from '@/lib/automation/flags'
import { loadPolicies } from '@/lib/automation/store'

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

async function isStaff(admin: SupabaseClient, clientId: string, from: string, managerPhone: string | null) {
  const phone = normalizePhone019(from)
  if (!phone) return false
  if (managerPhone && normalizePhone019(managerPhone) === phone) return true
  const { data } = await admin
    .from('workers')
    .select('phone, extra_phones')
    .eq('client_id', clientId)
    .eq('is_active', true)
    .is('deleted_at', null)
    .limit(300)
  return (data ?? []).some((w) => collectWorkerPhones(w).some((p) => normalizePhone019(p) === phone))
}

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

  const policies = await loadPolicies(admin, clientId)
  if (policies.expense_intake.mode === 'off') return null
  if (!(await isStaff(admin, clientId, message.from, input.managerPhone))) return null

  const { data: projects } = await admin
    .from('projects')
    .select('id, name, project_code, is_active')
    .eq('client_id', clientId)
    .limit(500)
  const building = findExpenseBuilding(
    hint,
    (projects ?? []).filter((p) => p.is_active !== false)
  )
  if (!building) return 'לא זיהיתי את הבניין. שלחו שוב את הקובץ עם הכיתוב: הוצאה <שם הבניין>'

  const media = await downloadWhatsAppMedia(message.mediaId, kind, input.accessToken)
  if (!media) return 'לא הצלחתי להוריד את הקובץ. נסו לשלוח שוב.'
  const res = await ingestExpenseDocument(admin, {
    clientId,
    projectId: building.id,
    channel: 'whatsapp',
    bytes: media.buffer,
    fileName: message.documentName ?? null,
    subject: `הוצאה מ־WhatsApp · ${building.name}`,
  }).catch(() => null)
  if (!res) return 'קליטת ההוצאה נכשלה. נסו לשלוח שוב.'
  if (res.status === 'recorded') return `ההוצאה נרשמה בבניין ${building.name}.`
  if (res.status === 'pending_review') return `ההוצאה התקבלה עבור ${building.name} וממתינה לאישור.`
  if (res.status === 'duplicate') return 'ההוצאה הזו כבר התקבלה.'
  return 'אפשר לשלוח רק PDF או תמונה עד 10MB.'
}
