/** Server-only catalog access. The browser receives just the active catalog. */
import type { AppLocale } from './locales'
import { installCatalog, registry } from './runtime'
import { translateHtml, type Catalog, type Translator } from './translator'
import en from '@/messages/gettext/en.json'
import fr from '@/messages/gettext/fr.json'
import es from '@/messages/gettext/es.json'
import ru from '@/messages/gettext/ru.json'

const DICTS: Record<Exclude<AppLocale, 'he'>, Catalog> = { en, fr, es, ru }

export function gettextDict(locale: AppLocale): Catalog | null {
  return locale === 'he' ? null : DICTS[locale]
}

export function translatorFor(locale: AppLocale): Translator | null {
  if (locale === 'he') return null
  return registry().translators[locale] ?? installCatalog(locale, DICTS[locale])
}

/** Translate canonical Hebrew into `locale`. Unknown text (user content) is kept as is. */
export function translateSource(locale: AppLocale, source: string): string {
  if (!source || locale === 'he') return source
  return translatorFor(locale)!(source)
}

export function hasTranslation(locale: AppLocale, source: string): boolean {
  return locale === 'he' || translatorFor(locale)!.lookup(source) !== null
}

export function translateHtmlSource(locale: AppLocale, html: string): string {
  if (locale === 'he') return html
  return translateHtml(html, translatorFor(locale)!, locale)
}

let version: string | null = null
/** Cache-busting token for the browser catalog. */
export function catalogVersion(): string {
  if (!version) {
    let h = 5381
    for (const dict of Object.values(DICTS)) {
      const s = JSON.stringify(dict)
      for (let i = 0; i < s.length; i += 7) h = ((h * 33) ^ s.charCodeAt(i)) >>> 0
      h = (h ^ s.length) >>> 0
    }
    version = h.toString(36)
  }
  return version
}

registry().loadTranslator = translatorFor
