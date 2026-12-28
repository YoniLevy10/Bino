import { AUTOMATION_TEMPLATES, approvedTemplateName, type AutomationTemplateKey } from '@/lib/automation/message-templates'
import { fetchWithTimeout } from '@/lib/shared/fetch-timeout'

/** Phone numbers whose business account carries the submitted automation templates. */
const WABA_BY_PHONE: Record<string, string> = { '1114529741736592': '1310695487595011' }
const TTL_MS = 10 * 60_000

type MetaTemplate = { name?: string; status?: string; category?: string; language?: string }
const cache = new Map<string, { at: number; names: Set<string> }>()

export function usableTemplates(rows: MetaTemplate[]): Set<string> {
  return new Set(
    rows
      .filter((r) => r.name && r.status === 'APPROVED' && r.category === 'UTILITY' && r.language === 'he')
      .map((r) => r.name!)
  )
}

async function liveApproved(waba: string, token: string): Promise<Set<string>> {
  const hit = cache.get(waba)
  if (hit && Date.now() - hit.at < TTL_MS) return hit.names
  let names = hit?.names ?? new Set<string>()
  try {
    const res = await fetchWithTimeout(
      `https://graph.facebook.com/v23.0/${waba}/message_templates?fields=name,status,category,language&limit=200`,
      { headers: { Authorization: `Bearer ${token}` }, quiet: true },
      5_000
    )
    if (res?.ok) names = usableTemplates(((await res.json()) as { data?: MetaTemplate[] }).data ?? [])
  } catch {
    // Keep the last known state; SMS remains the fallback.
  }
  cache.set(waba, { at: Date.now(), names })
  return names
}

/** Template to send outside the session window, only once Meta approved it as Utility. */
export async function resolveTemplateName(key: AutomationTemplateKey, phoneNumberId: string, token: string): Promise<string | null> {
  const configured = approvedTemplateName(key)
  if (configured) return configured
  const waba = WABA_BY_PHONE[phoneNumberId]
  if (!waba) return null
  const name = AUTOMATION_TEMPLATES[key].name
  return (await liveApproved(waba, token)).has(name) ? name : null
}
