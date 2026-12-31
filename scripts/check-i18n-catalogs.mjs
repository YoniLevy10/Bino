#!/usr/bin/env node
/**
 * Fail CI when message catalogs drift: missing keys, extra keys, or empty values.
 */
import { existsSync, readFileSync } from 'node:fs'
import { extractAll, HEBREW, norm } from './i18n/extract.mjs'
import { extraStrings, glossary } from './i18n/glossary.mjs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const locales = ['he', 'en', 'fr', 'es', 'ru']

function flatten(tree, prefix = '') {
  const keys = []
  for (const [key, value] of Object.entries(tree)) {
    const path = prefix ? `${prefix}.${key}` : key
    if (value && typeof value === 'object' && !Array.isArray(value)) {
      keys.push(...flatten(value, path))
    } else if (typeof value === 'string') {
      if (!value.trim()) {
        throw new Error(`Empty i18n value at ${path}`)
      }
      keys.push(path)
    } else {
      throw new Error(`Invalid i18n value at ${path}`)
    }
  }
  return keys.sort()
}

const catalogs = Object.fromEntries(
  locales.map((locale) => {
    const raw = readFileSync(join(root, 'messages', `${locale}.json`), 'utf8')
    return [locale, JSON.parse(raw)]
  })
)

const baseline = flatten(catalogs.he)
let failed = false
for (const locale of locales) {
  const keys = flatten(catalogs[locale])
  const missing = baseline.filter((k) => !keys.includes(k))
  const extra = keys.filter((k) => !baseline.includes(k))
  if (missing.length || extra.length) {
    failed = true
    console.error(`[i18n] ${locale} key mismatch`)
    if (missing.length) console.error('  missing:', missing.join(', '))
    if (extra.length) console.error('  extra:', extra.join(', '))
  }
}

const fail = (msg, items) => {
  if (!items.length) return
  failed = true
  console.error(`[i18n] ${msg} (${items.length})`)
  for (const i of items.slice(0, 15)) console.error(`  - ${i.slice(0, 120)}`)
}
const vars = (s) => (s.match(/\{\{?\w+\}?\}/g) || []).sort().join(',')
const pick = (tree, path) => path.split('.').reduce((o, k) => o?.[k], tree)

for (const locale of locales) {
  fail(`${locale} placeholder mismatch`, baseline.filter((k) => typeof pick(catalogs[locale], k) === 'string' && vars(pick(catalogs.he, k)) !== vars(pick(catalogs[locale], k))))
  if (locale !== 'he') fail(`${locale} contains Hebrew`, baseline.filter((k) => k !== 'language.he' && HEBREW.test(pick(catalogs[locale], k) ?? '')))
}

const heGettext = JSON.parse(readFileSync(join(root, 'messages/gettext/he.json'), 'utf8'))
const sourceKeys = Object.keys(heGettext)

// Every Hebrew UI string in the source tree must be in the catalog.
const { exact, patterns } = extractAll()
fail('source strings missing from the catalog — run `npm run i18n:sync`', [...exact, ...patterns, ...extraStrings.map(norm), ...Object.keys(glossary).map(norm)].filter((k) => !(k in heGettext)))

for (const locale of locales.slice(1)) {
  const dict = JSON.parse(readFileSync(join(root, 'messages/gettext', `${locale}.json`), 'utf8'))
  fail(`gettext ${locale} missing keys`, sourceKeys.filter((k) => typeof dict[k] !== 'string' || !dict[k].trim()))
  fail(`gettext ${locale} stale keys`, Object.keys(dict).filter((k) => !(k in heGettext)))
  const present = sourceKeys.filter((k) => typeof dict[k] === 'string')
  fail(`gettext ${locale} leftover Hebrew`, present.filter((k) => HEBREW.test(dict[k].replace(/\{\{[^}]+\}\}/g, ''))))
  fail(`gettext ${locale} placeholder mismatch`, present.filter((k) => vars(k) !== vars(dict[k])))
  for (const doc of ['TERMS_OF_SERVICE', 'PRIVACY_POLICY']) {
    const f = join(root, 'legal', `${doc}.${locale}.md`)
    const src = readFileSync(join(root, doc === 'PRIVACY_POLICY' ? 'PRIVACY_POLICY_TEMPLATE.md' : 'TERMS_OF_SERVICE.md'), 'utf8')
    const shape = (t) => `${(t.match(/^#/gm) || []).length}/${(t.match(/^- /gm) || []).length}`
    if (!existsSync(f)) fail('missing legal document', [f])
    else if (shape(readFileSync(f, 'utf8')) !== shape(src)) fail('legal document structure differs from the Hebrew source', [f])
  }
}

const iosKeys = (l) => [...readFileSync(join(root, `ios/BINO/${l}.lproj/Localizable.strings`), 'utf8').matchAll(/^"([^"]+)"/gm)].map((m) => m[1]).sort().join(',')
fail('iOS strings mismatch', locales.filter((l) => iosKeys(l) !== iosKeys('he')))

if (failed) process.exit(1)
console.log(`[i18n] ${baseline.length} keys × ${locales.length} locales OK`)
console.log(`[i18n] gettext ${sourceKeys.length} source strings × ${locales.length} locales OK`)
