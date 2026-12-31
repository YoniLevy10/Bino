import type { SupabaseClient } from '@supabase/supabase-js'
import type { WhatsAppTemplateKey } from '@/lib/whatsapp/whatsapp-template-keys'
import { WHATSAPP_TEMPLATE_EDITOR_DEFAULTS, SMS_TEMPLATE_VAR_NAMES } from '@/lib/whatsapp/whatsapp-template-keys'
import {
  BILINGUAL_TEMPLATE_SEPARATOR,
  joinTrilingualTemplate,
  mergeTrilingualWithDefaults,
  resolveMessageForLanguage,
  splitTrilingualTemplate,
  type ResidentLang,
} from '@/lib/whatsapp/whatsapp-bilingual-template'
import { registry, translateIn } from '@/lib/i18n/runtime'

const VAR_NAMES = ['project_name', 'ticket_number', 'description', 'reporter_name', 'building_line', 'list'] as const

const TEMPLATE_CACHE_TTL_MS = 60_000
const templateTextCache = new Map<string, { text: string; expiresAt: number }>()

/** This module is also bundled for the browser, so the catalogs load on demand. */
async function ensureCatalogs() {
  if (typeof window === 'undefined' && !registry().loadTranslator) await import('@/lib/i18n/gettext')
}

/** החלפת משתני {{...}} בטקסט הודעת וואטסאפ */
export function interpolateWhatsAppTemplate(
  text: string,
  vars: Partial<Record<(typeof VAR_NAMES)[number], string>> = {}
): string {
  let out = text
  for (const name of VAR_NAMES) {
    const val = vars[name] ?? ''
    out = out.split(`{{${name}}}`).join(val)
  }
  return out
}

/** Materialize every language before interpolation so the catalog sees the raw template. */
export function withAllLanguages(raw: string, fallback?: string): string {
  const p = splitTrilingualTemplate(raw)
  if (!p.he || (p.fr && p.en && p.es && p.ru)) return raw
  const d = fallback && fallback !== raw ? splitTrilingualTemplate(fallback) : null
  const fill = (l: ResidentLang) => {
    if (p[l]) return p[l]
    const own = translateIn(l, p.he)
    // A custom template with no translation must not reach the resident in Hebrew.
    return own === p.he && d?.he ? d[l] || translateIn(l, d.he) : own
  }
  const es = fill('es')
  const ru = fill('ru')
  if (es === p.he && ru === p.he) return raw
  const or = (l: ResidentLang) => {
    const v = fill(l)
    return v === p.he ? '' : v
  }
  return joinTrilingualTemplate(p.he, or('fr'), or('en'), or('es'), or('ru'))
}

async function loadTemplateTextFromDb(
  admin: SupabaseClient,
  clientId: string,
  templateKey: WhatsAppTemplateKey
): Promise<string | null> {
  try {
    const { data, error } = await admin
      .from('whatsapp_templates')
      .select('template_text')
      .eq('client_id', clientId)
      .eq('template_key', templateKey)
      .maybeSingle()

    if (error) {
      console.warn('[whatsapp_templates]', error.message)
    }

    const fromDb = (data as { template_text?: string } | null)?.template_text
    if (fromDb != null && String(fromDb).trim().length > 0) {
      return String(fromDb)
    }
    return null
  } catch (err) {
    console.warn('[whatsapp_templates] fetch failed, using default:', err instanceof Error ? err.message : String(err))
    return null
  }
}

/**
 * טוען תבנית מ-whatsapp_templates לפי client_id + template_key.
 * אם אין שורה ב-DB — משתמש ב-fallbackText (הטקסט הקשיח מהקוד).
 * Cache בזיכרון ל־60 שניות לשורות שנמצאו ב־DB (מפחית round-trips בשליחות webhook).
 */
export async function resolveWhatsAppTemplateMessage(
  admin: SupabaseClient,
  clientId: string,
  templateKey: WhatsAppTemplateKey,
  fallbackText: string,
  vars: Partial<Record<(typeof VAR_NAMES)[number], string>> = {}
): Promise<string> {
  await ensureCatalogs()
  const cacheKey = `${clientId}:${templateKey}`
  const now = Date.now()
  const hit = templateTextCache.get(cacheKey)
  if (hit && hit.expiresAt > now) {
    return interpolateWhatsAppTemplate(withAllLanguages(hit.text, fallbackText), vars)
  }

  const fromDb = await loadTemplateTextFromDb(admin, clientId, templateKey)
  const raw = fromDb ? mergeTrilingualWithDefaults(fromDb, fallbackText) : fallbackText

  if (fromDb) {
    templateTextCache.set(cacheKey, { text: raw, expiresAt: now + TEMPLATE_CACHE_TTL_MS })
    setTimeout(() => {
      const cur = templateTextCache.get(cacheKey)
      if (cur && cur.expiresAt <= Date.now()) {
        templateTextCache.delete(cacheKey)
      }
    }, TEMPLATE_CACHE_TTL_MS + 50)
  }

  return interpolateWhatsAppTemplate(withAllLanguages(raw, fallbackText), vars)
}

/** החלפת משתני {{...}} בטקסט הודעת SMS */
export function interpolateSmsTemplate(
  text: string,
  vars: Partial<Record<(typeof SMS_TEMPLATE_VAR_NAMES)[number], string>> = {}
): string {
  let out = text
  for (const name of SMS_TEMPLATE_VAR_NAMES) {
    const val = vars[name] ?? ''
    out = out.split(`{{${name}}}`).join(val)
  }
  return out
}

/** טוען תבנית SMS מה-DB עם cache של 60 שניות. Falls back to defaultText. */
export async function resolveSmsTemplateMessage(
  admin: SupabaseClient,
  clientId: string,
  templateKey: string,
  fallbackText: string,
  vars: Partial<Record<(typeof SMS_TEMPLATE_VAR_NAMES)[number], string>> = {},
  lang: ResidentLang = 'he'
): Promise<string> {
  if (lang !== 'he') await ensureCatalogs()
  const cacheKey = `${clientId}:${templateKey}`
  const now = Date.now()
  const hit = templateTextCache.get(cacheKey)
  const localize = (text: string) => {
    if (lang === 'he') {
      return interpolateSmsTemplate(text.includes(BILINGUAL_TEMPLATE_SEPARATOR) ? resolveMessageForLanguage(text, 'he') : text, vars)
    }
    const own = resolveMessageForLanguage(text, lang)
    // A custom template with no translation must not reach the recipient in Hebrew.
    const chosen = /[\u05d0-\u05ea]/.test(own) && text !== fallbackText ? resolveMessageForLanguage(fallbackText, lang) : own
    return interpolateSmsTemplate(chosen, vars)
  }
  if (hit && hit.expiresAt > now) {
    return localize(hit.text)
  }

  try {
    const { data, error } = await admin
      .from('whatsapp_templates')
      .select('template_text')
      .eq('client_id', clientId)
      .eq('template_key', templateKey)
      .maybeSingle()

    if (error) console.warn('[sms_templates]', error.message)

    const fromDb = (data as { template_text?: string } | null)?.template_text
    if (fromDb && String(fromDb).trim()) {
      const text = String(fromDb)
      templateTextCache.set(cacheKey, { text, expiresAt: now + TEMPLATE_CACHE_TTL_MS })
      return localize(text)
    }
  } catch (err) {
    console.warn('[sms_templates] fetch failed, using default:', err instanceof Error ? err.message : String(err))
  }

  return localize(fallbackText)
}

/**
 * Smoke test helper: resolves the 5 core templates and prints to console.
 * Use from any server context (e.g. a one-off API route in dev).
 */
export async function smokeTestWhatsAppTemplates(
  admin: SupabaseClient,
  clientId: string
): Promise<void> {
  const vars = {
    project_name: 'מגדלי הים התיכון',
    ticket_number: '128',
    description: 'נזילה מהצנרת בחדר האמבטיה',
    reporter_name: 'ישראל ישראלי',
    building_line: '\nבניין: ב׳',
    list: '1. מגדלי הים התיכון\n2. בית הכרמל',
  }

  console.log('[whatsapp_templates][smoke] clientId', clientId)
  for (const key of Object.keys(WHATSAPP_TEMPLATE_EDITOR_DEFAULTS) as WhatsAppTemplateKey[]) {
    // eslint-disable-next-line no-await-in-loop
    const msg = await resolveWhatsAppTemplateMessage(admin, clientId, key, WHATSAPP_TEMPLATE_EDITOR_DEFAULTS[key], vars)
    console.log(`\n[whatsapp_templates][smoke] ${key}\n${msg}`)
  }
}
