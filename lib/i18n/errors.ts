import type { AppLocale } from './locales'
import { translate } from './messages'
import { currentState, localizeWith } from './runtime'
import { hasHebrew } from './translator'

const ENGLISH: [RegExp, string][] = [
  [/unauthori[sz]ed|not authenticated|auth session missing|jwt expired/i, 'errors.unauthorized'],
  [/forbidden|access denied|permission denied/i, 'errors.forbidden'],
  [/too many|rate.?limit/i, 'errors.rateLimited'],
  [/not found/i, 'errors.notFound'],
  [/no fields to update/i, 'errors.noFields'],
  [/configuration|not configured|environment variables/i, 'errors.config'],
  [/invalid|required|missing|bad request|expected/i, 'errors.invalidBody'],
  [/time(d)? ?out|aborted/i, 'errors.timeout'],
  [/server error|internal|failed to fetch|load failed|network|fetch failed/i, 'errors.server'],
]

/** Map a raw API/runtime error onto the viewer's language. */
export function localizeError(message: string, locale?: AppLocale): string {
  const state = currentState()
  const lang = locale ?? state?.locale ?? 'he'
  if (!message || typeof message !== 'string') return message
  if (hasHebrew(message)) {
    if (lang === 'he') return message
    const out = localizeWith(state, message)
    // Drop an untranslated technical tail rather than mix languages.
    if (hasHebrew(out)) {
      const head = out.split(/:\s|\s[—–-]\s/)[0]
      return head && !hasHebrew(head) ? head : translate(lang, 'errors.generic')
    }
    return out
  }
  if (!/[A-Za-z]/.test(message) || /[\u0400-\u04ff]/.test(message)) return message
  const looksTechnical = /error|fail|invalid|not found|unauthori|forbidden|required|missing|denied|limit|time(d)? ?out|fetch|network|cannot|unexpected|violates|undefined|null|internal|duplicate/i.test(message)
  if (lang === 'en' && !/^[a-z_]+$/.test(message)) return message
  if (lang !== 'he' && !looksTechnical) return message
  if (lang !== 'he' && lang !== 'en' && /[àâçéèêëîïôûùüÿœáíóúñ¿¡]/i.test(message)) return message
  for (const [re, key] of ENGLISH) if (re.test(message)) return translate(lang, key)
  return translate(lang, 'errors.generic')
}
