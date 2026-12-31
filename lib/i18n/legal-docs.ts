import { readFile } from 'fs/promises'
import path from 'path'
import type { AppLocale } from '@/lib/i18n/locales'
import { resolveRequestLocale } from '@/lib/i18n/request-locale'

export async function legalLocale(): Promise<AppLocale> {
  return (await resolveRequestLocale()).locale
}

/** Literal path prefixes keep build tracing scoped to the legal documents. */
export function readLegalDoc(locale: AppLocale, kind: 'terms' | 'privacy'): Promise<string> {
  if (kind === 'terms') {
    return locale === 'he'
      ? readFile(path.join(process.cwd(), 'TERMS_OF_SERVICE.md'), 'utf8')
      : readFile(path.join(process.cwd(), 'legal', `TERMS_OF_SERVICE.${locale}.md`), 'utf8')
  }
  return locale === 'he'
    ? readFile(path.join(process.cwd(), 'PRIVACY_POLICY_TEMPLATE.md'), 'utf8')
    : readFile(path.join(process.cwd(), 'legal', `PRIVACY_POLICY.${locale}.md`), 'utf8')
}
