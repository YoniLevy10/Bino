#!/usr/bin/env node
/**
 * Rebuilds messages/gettext/* from the source tree.
 * Existing translations are kept; only new strings are machine-drafted.
 * Curated wording lives in scripts/i18n/glossary.mjs and always wins.
 *
 *   npm run i18n:sync            # extract + draft missing translations
 *   npm run i18n:sync -- --no-translate
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { extractAll, HEBREW, norm, root } from './extract.mjs'
import { glossary, polish, extraStrings, keepPipes } from './glossary.mjs'

const dir = join(root, 'messages/gettext')
const TARGETS = ['en', 'fr', 'es', 'ru']
const read = (f) => (existsSync(f) ? JSON.parse(readFileSync(f, 'utf8')) : {})
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const placeholders = (s) => (s.match(/\{\{?\w+\}?\}/g) || []).sort().join(',')

async function translateBatch(list, tl) {
  const body = new URLSearchParams()
  for (const q of list) body.append('q', q)
  for (let attempt = 0; attempt < 5; attempt++) {
    try {
      const res = await fetch(`https://clients5.google.com/translate_a/t?client=dict-chrome-ex&sl=iw&tl=${tl}`, {
        method: 'POST',
        body,
        headers: { 'User-Agent': 'Mozilla/5.0' },
        signal: AbortSignal.timeout(12000),
      })
      if (res.ok) {
        const data = await res.json()
        const out = data.map((x) => (Array.isArray(x) ? x[0] : x))
        if (out.length === list.length) return out
      }
      console.warn(`[i18n] translate status ${res.status}`)
    } catch (e) {
      console.warn(String(e))
    }
    await sleep(3000 * (attempt + 1))
  }
  return null
}

async function runBatch(batch, tl, onEach, depth = 0) {
  const out = await translateBatch(batch.map((b) => b.q), tl)
  if (!out) return
  const empty = []
  batch.forEach((b, j) => (out[j] ? onEach(b.key, out[j]) : empty.push(b)))
  // The endpoint drops part of a batch under load; retry the dropped items smaller.
  if (empty.length && depth < 2 && batch.length > 1) {
    await sleep(800)
    const size = Math.max(1, Math.ceil(empty.length / 3))
    for (let i = 0; i < empty.length; i += size) await runBatch(empty.slice(i, i + size), tl, onEach, depth + 1)
  }
}

async function translateAll(list, tl, onEach, checkpoint) {
  let i = 0
  while (i < list.length) {
    const batch = []
    let size = 0
    while (i < list.length && batch.length < 30 && size < 2500) {
      batch.push(list[i])
      size += list[i++].q.length
    }
    await runBatch(batch, tl, onEach)
    checkpoint?.()
    await sleep(150)
  }
}

/** Swap placeholders for opaque tokens the translator leaves alone. */
function protect(key) {
  const tokens = []
  const q = key.replace(/\{\{[\w\u05d0-\u05ea]+\}\}|\{\w+\}/g, (m) => {
    tokens.push(m)
    return `{${tokens.length - 1}}`
  })
  return { q, restore: (s) => s.replace(/\{\s*(\d+)\s*\}/g, (m, n) => tokens[Number(n)] ?? m) }
}

const { exact, patterns } = extractAll()
const keys = [...new Set([...exact, ...patterns, ...extraStrings.map(norm), ...Object.keys(glossary).map(norm)])].sort()
const valid = (k, v) => typeof v === 'string' && v.trim() && !HEBREW.test(v.replace(/\{\{[^}]+\}\}/g, '')) && placeholders(k) === placeholders(v)

mkdirSync(dir, { recursive: true })
writeFileSync(join(dir, 'he.json'), JSON.stringify(Object.fromEntries(keys.map((k) => [k, k])), null, 1) + '\n')

await Promise.all(TARGETS.map(async (locale, idx) => {
  const file = join(dir, `${locale}.json`)
  const prev = read(file)
  const next = {}
  const missing = []
  for (const k of keys) {
    const curated = glossary[k]?.[idx]
    if (curated) next[k] = curated
    else if (valid(k, prev[k])) next[k] = keepPipes(k, prev[k])
    else missing.push(k)
  }
  if (missing.length && !process.argv.includes('--no-translate')) {
    console.log(`[i18n] ${locale}: drafting ${missing.length} strings`)
    const guards = new Map(missing.map((k) => [k, protect(k)]))
    await translateAll(missing.map((k) => ({ key: k, q: guards.get(k).q })), locale, (k, v) => {
      const out = polish(locale, k, norm(guards.get(k).restore(v)))
      if (valid(k, out)) next[k] = out
    }, () => writeFileSync(file, JSON.stringify({ ...prev, ...next }, null, 1) + '\n'))
    // Fallback: translate each fragment between placeholders separately.
    const failed = missing.filter((k) => !next[k])
    if (failed.length) console.log(`[i18n] ${locale}: retrying ${failed.length} by fragment`)
    const pieces = new Set()
    const split = (k) => k.split(/(\{\{[\w\u05d0-\u05ea]+\}\}|\{\w+\})/)
    for (const k of failed) for (const p of split(k)) if (HEBREW.test(p) && !p.startsWith('{{')) pieces.add(norm(p))
    const done = new Map()
    await translateAll([...pieces].map((p) => ({ key: p, q: p })), locale, (k, v) => done.set(k, norm(v)))
    for (const k of failed) {
      const joined = split(k)
        .map((p) => (HEBREW.test(p) && !p.startsWith('{{') ? p.replace(p.trim(), () => done.get(norm(p)) ?? p.trim()) : p))
        .join('')
      const out = polish(locale, k, norm(joined))
      if (valid(k, out)) next[k] = out
      else console.warn(`[i18n] ${locale}: could not draft "${k.slice(0, 80)}"`)
    }
  }
  const sorted = Object.fromEntries(keys.filter((k) => next[k]).map((k) => [k, next[k]]))
  writeFileSync(file, JSON.stringify(sorted, null, 1) + '\n')
  console.log(`[i18n] ${locale}: ${Object.keys(sorted).length}/${keys.length}`)
}))
