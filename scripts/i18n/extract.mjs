/**
 * Collects every user-visible Hebrew string in the source tree.
 * Static strings become exact keys; template literals and mixed JSX become
 * patterns with {0}, {1}… placeholders.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, extname, relative, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'

export const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..')
export const HEBREW = /[\u05d0-\u05ea]/

/** Internal corpora, keyword lists, and already-localized copy. */
const SKIP = [
  'lib/i18n/',
  'lib/whatsapp-ai-eval/',
  'lib/whatsapp-ai-lab/',
  'lib/marketing/marketing-copy',
  'lib/marketing/og-card',
  'lib/seo/seo-guides-he',
  'lib/recommendations/topic-keywords',
  'lib/sales-leads/discovery-mapping',
  'lib/database.types.ts',
  'app/components/LanguageSwitcher.tsx',
  'app/components/LocaleDocumentSync.tsx',
  'app/opengraph-image',
  'app/twitter-image',
]

export const norm = (s) => String(s ?? '').replace(/\s+/g, ' ').trim()

export function walk(dir, out = []) {
  for (const name of readdirSync(dir)) {
    if (name === 'node_modules' || name === '.next') continue
    const p = join(dir, name)
    if (statSync(p).isDirectory()) walk(p, out)
    else if (['.ts', '.tsx'].includes(extname(p)) && !/\.(test|spec|d)\.tsx?$/.test(p)) out.push(p)
  }
  return out
}

const ENTITIES = { quot: '"', apos: "'", amp: '&', lt: '<', gt: '>', nbsp: ' ', '#39': "'", middot: '·', rarr: '→', larr: '←', hellip: '…', ndash: '–', mdash: '—', times: '×', bull: '•' }
export function decodeEntities(s) {
  return s.replace(/&(#x[0-9a-f]+|#\d+|\w+);/gi, (m, e) => {
    if (ENTITIES[e]) return ENTITIES[e]
    if (e[0] === '#') return String.fromCodePoint(e[1] === 'x' ? parseInt(e.slice(2), 16) : Number(e.slice(1)))
    return m
  })
}

/** React's JSX whitespace rules. */
export function jsxText(raw) {
  const lines = raw.split(/\r\n|\n|\r/)
  let last = 0
  lines.forEach((l, i) => { if (/[^ \t]/.test(l)) last = i })
  let out = ''
  lines.forEach((line, i) => {
    let t = line.replace(/\t/g, ' ')
    if (i !== 0) t = t.replace(/^ +/, '')
    if (i !== lines.length - 1) t = t.replace(/ +$/, '')
    if (t) out += i !== last ? t + ' ' : t
  })
  return decodeEntities(out)
}

const isRegexish = (s) => /\\[sdwb.]|\(\?[:=!<]|\[\^/.test(s) || (/\|/.test(s) && !/ \| /.test(s) && (s.match(/\|/g) || []).length > 1)
const isHtml = (s) => /<\/?[a-z][a-z0-9]*[\s>/]/i.test(s) || /^[^<]*"[^<]*>/.test(s) || /<\/[a-z]+>/i.test(s)
const hebrewCount = (s) => (s.match(/[\u05d0-\u05ea]/g) || []).length

function inSkippedContext(node) {
  for (let cur = node.parent, depth = 0; cur && depth < 8; cur = cur.parent, depth++) {
    if (ts.isTypeNode(cur) || ts.isImportDeclaration(cur) || ts.isExportDeclaration(cur)) return true
    if (ts.isCaseClause(cur) && cur.expression.pos <= node.pos && cur.expression.end >= node.end) return true
    if (ts.isCallExpression(cur) || ts.isNewExpression(cur)) {
      const callee = cur.expression.getText()
      if (/^(console|logger|log)\.|\.logger\.|getLogger|RegExp$|\.(includes|startsWith|endsWith|indexOf|split|replace|replaceAll|match|test|eq|ilike|like|or|contains)$/.test(callee)) return true
    }
    if (ts.isBinaryExpression(cur) && [ts.SyntaxKind.EqualsEqualsEqualsToken, ts.SyntaxKind.ExclamationEqualsEqualsToken].includes(cur.operatorToken.kind)) return true
    if (ts.isJsxElement(cur) && ['style', 'script'].includes(cur.openingElement.tagName.getText())) return true
    if (ts.isFunctionLike(cur) || ts.isBlock(cur)) break
  }
  return false
}

export function extractAll() {
  const exact = new Set()
  const patterns = new Set()

  const addExact = (s) => {
    const k = norm(s)
    if (!k || !HEBREW.test(k) || isRegexish(k) || k.length > 1500) return
    exact.add(k)
  }
  const addPattern = (s) => {
    let k = norm(s)
    if (!HEBREW.test(k) || isRegexish(k)) return
    // Renumber placeholders left to right.
    let i = 0
    k = k.replace(/\{\d+\}/g, () => `{${i++}}`)
    if (i === 0) return addExact(k)
    const bare = norm(k.replace(/\{\d+\}/g, ''))
    if (k.length > 600 || i > 8 || hebrewCount(bare) < 2) {
      for (const part of k.split(/\{\d+\}/)) addExact(part)
      return
    }
    patterns.add(k)
  }
  const addText = (s, patterned) => {
    if (!HEBREW.test(s)) return
    const add = patterned ? addPattern : addExact
    if (isHtml(s)) {
      for (const m of s.matchAll(/(?:placeholder|title|alt|aria-label)=["']([^"']+)["']/g)) add(decodeEntities(m[1]))
      const body = s.replace(/<style[\s\S]*?(<\/style>|$)/gi, '<x>').replace(/<script[\s\S]*?(<\/script>|$)/gi, '<x>')
      for (const part of body.split(/<[^>]*>|^[^<]*>|<[^>]*$/)) if (part && HEBREW.test(part)) add(decodeEntities(part))
      return
    }
    add(s)
    if (s.trim().includes('\n')) for (const line of s.split('\n')) add(line)
  }

  const collect = (file) => {
    const src = readFileSync(file, 'utf8')
    if (!HEBREW.test(src)) return
    const sf = ts.createSourceFile(file, src, ts.ScriptTarget.Latest, true, file.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS)

    const concatParts = (n, out) => {
      if (ts.isParenthesizedExpression(n) && ts.isBinaryExpression(n.expression)) return concatParts(n.expression, out)
      if (ts.isBinaryExpression(n) && n.operatorToken.kind === ts.SyntaxKind.PlusToken) {
        concatParts(n.left, out)
        concatParts(n.right, out)
      } else if (ts.isStringLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n)) out.push(n.text)
      else if (ts.isTemplateExpression(n)) out.push(templateText(n))
      else out.push('{0}')
      return out
    }
    const templateText = (n) => n.head.text + n.templateSpans.map((s) => '{0}' + s.literal.text).join('')

    const literal = (e) => (ts.isStringLiteral(e) || ts.isNoSubstitutionTemplateLiteral(e) ? e.text : null)
    /** `${n ? 'a' : ''}` renders as whole sentences, so each branch is its own key. */
    const templateVariants = (n) => {
      let outs = [n.head.text]
      let branched = false
      for (const s of n.templateSpans) {
        let e = s.expression
        while (ts.isParenthesizedExpression(e)) e = e.expression
        let opts = ['{0}']
        if (ts.isConditionalExpression(e)) {
          const a = literal(e.whenTrue), b = literal(e.whenFalse)
          if ((a !== null || b !== null) && outs.length < 8) { opts = [a ?? '{0}', b ?? '{0}']; branched = true }
        }
        outs = outs.flatMap((o) => opts.map((x) => o + x + s.literal.text))
      }
      return branched ? outs : []
    }

    const visit = (node) => {
      if ((ts.isPropertyAssignment(node) || ts.isShorthandPropertyAssignment(node)) && ts.isIdentifier(node.name)) addExact(node.name.text)
      if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) {
        if (HEBREW.test(node.text) && !inSkippedContext(node)) {
          addText(ts.isJsxAttribute(node.parent) ? decodeEntities(node.text) : node.text, false)
        }
        return
      }
      if (ts.isTemplateExpression(node)) {
        if (!inSkippedContext(node) && !ts.isTaggedTemplateExpression(node.parent)) {
          addText(templateText(node), true)
          for (const v of templateVariants(node)) addText(v, true)
        }
      } else if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.PlusToken && !(ts.isBinaryExpression(node.parent) && node.parent.operatorToken.kind === ts.SyntaxKind.PlusToken)) {
        const parts = concatParts(node, [])
        if (parts.some((p) => HEBREW.test(p)) && !inSkippedContext(node)) addText(parts.join(''), true)
      } else if (ts.isJsxElement(node) || ts.isJsxFragment(node)) {
        const tag = ts.isJsxElement(node) ? node.openingElement.tagName.getText() : ''
        if (tag === 'style' || tag === 'script') return
        let run = []
        const flush = () => {
          const joined = run.join('')
          if (HEBREW.test(joined)) {
            if (joined.includes('{0}')) {
              addPattern(joined)
              for (const part of run) if (part !== '{0}') addExact(part)
            } else addExact(joined)
          }
          run = []
        }
        for (const child of node.children) {
          if (ts.isJsxText(child)) {
            const t = jsxText(child.text)
            if (t) run.push(t)
          } else if (ts.isJsxExpression(child)) {
            const e = child.expression
            if (!e) continue
            if (ts.isStringLiteral(e) || ts.isNoSubstitutionTemplateLiteral(e)) run.push(e.text)
            else if (/<[A-Za-z>]/.test(e.getText())) flush()
            else run.push('{0}')
          } else flush()
        }
        flush()
      }
      ts.forEachChild(node, visit)
    }
    visit(sf)
  }

  for (const folder of ['app', 'lib']) {
    for (const file of walk(join(root, folder))) {
      const rel = relative(root, file).replaceAll('\\', '/')
      if (!SKIP.some((p) => rel.startsWith(p))) collect(file)
    }
  }
  collect(join(root, 'middleware.ts'))
  for (const s of JSON.parse(readFileSync(join(root, 'lib/midrag/catalog-sectors.json'), 'utf8'))) addExact(s.label)
  // Catalog copy seeded into the database (add-ons, plans, ledger labels).
  const migrations = join(root, 'supabase/migrations')
  for (const name of readdirSync(migrations)) {
    if (!name.endsWith('.sql') || /template|resident_prompt|whatsapp_templates|018_01|010_/.test(name)) continue
    const sql = readFileSync(join(migrations, name), 'utf8').replace(/--.*$/gm, '').replace(/comment\s+on\s[\s\S]*?';/gi, '')
    for (const m of sql.matchAll(/'((?:[^']|'')*)'/g)) {
      const s = norm(m[1].replace(/''/g, "'").replace(/במקור/g, 'Bino'))
      if (HEBREW.test(s) && !/[%{}\n]|\$\d/.test(s)) exact.add(s)
    }
  }
  return { exact: [...exact].sort(), patterns: [...patterns].sort() }
}
