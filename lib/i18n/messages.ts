import type { AppLocale } from '@/lib/i18n/locales'
import { DEFAULT_LOCALE, isAppLocale } from '@/lib/i18n/locales'
import he from '@/messages/he.json'
import en from '@/messages/en.json'
import fr from '@/messages/fr.json'
import es from '@/messages/es.json'
import ru from '@/messages/ru.json'

export type MessageTree = { [key: string]: string | MessageTree }

const CATALOGS: Record<AppLocale, MessageTree> = {
  he: he as MessageTree,
  en: en as MessageTree,
  fr: fr as MessageTree,
  es: es as MessageTree,
  ru: ru as MessageTree,
}

export function getCatalog(locale: AppLocale): MessageTree {
  return CATALOGS[locale] ?? CATALOGS[DEFAULT_LOCALE]
}

function lookup(tree: MessageTree, path: string): string | null {
  const parts = path.split('.')
  let node: string | MessageTree | undefined = tree
  for (const part of parts) {
    if (!node || typeof node === 'string') return null
    node = node[part]
  }
  return typeof node === 'string' ? node : null
}

/** Server-safe translator. Missing keys throw — no silent fallback to another language. */
export function translate(
  locale: AppLocale,
  key: string,
  vars?: Record<string, string | number>
): string {
  const catalog = getCatalog(isAppLocale(locale) ? locale : DEFAULT_LOCALE)
  const raw = lookup(catalog, key)
  if (raw == null) {
    throw new Error(`Missing i18n key "${key}" for locale "${locale}"`)
  }
  if (!vars) return raw
  return raw.replace(/\{(\w+)\}/g, (_, name: string) =>
    vars[name] == null ? `{${name}}` : String(vars[name])
  )
}

export function flattenKeys(tree: MessageTree, prefix = ''): string[] {
  const keys: string[] = []
  for (const [key, value] of Object.entries(tree)) {
    const path = prefix ? `${prefix}.${key}` : key
    if (typeof value === 'string') keys.push(path)
    else keys.push(...flattenKeys(value, path))
  }
  return keys.sort()
}
