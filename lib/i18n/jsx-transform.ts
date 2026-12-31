/**
 * Presentation-layer localization for host JSX elements.
 * Application logic keeps canonical Hebrew; only what reaches the DOM changes.
 */
import { currentState, localizeWith, txHtml, type LocaleState } from './runtime'
import { hasHebrew } from './translator'

/* eslint-disable @typescript-eslint/no-explicit-any */
type Props = Record<string, any>

const TEXT_ATTRS = ['placeholder', 'title', 'alt', 'aria-label', 'aria-description', 'aria-valuetext', 'aria-roledescription', 'label']
const RAW_TAGS = new Set(['script', 'style', 'textarea', 'code', 'pre'])

/** "סגור" means "Close" on a control and "Closed" on a badge. */
const ACTION_LABELS: Record<string, Record<string, string>> = {
  סגור: { en: 'Close', fr: 'Fermer', es: 'Cerrar', ru: 'Закрыть' },
  פתח: { en: 'Open', fr: 'Ouvrir', es: 'Abrir', ru: 'Открыть' },
  כניסה: { en: 'Sign in', fr: 'Connexion', es: 'Entrar', ru: 'Войти' },
  יציאה: { en: 'Sign out', fr: 'Quitter', es: 'Salir', ru: 'Выйти' },
}

const isPrimitive = (v: unknown) => typeof v === 'string' || typeof v === 'number'

function actionText(state: LocaleState, text: string, isAction: boolean): string {
  if (isAction && state.t) {
    const hit = ACTION_LABELS[text.trim()]?.[state.locale]
    if (hit) return hit
  }
  return localizeWith(state, text)
}

function transformChildren(state: LocaleState, children: any, isAction: boolean): any {
  if (typeof children === 'string') return actionText(state, children, isAction)
  if (!Array.isArray(children)) return children
  if (!children.some((c) => (typeof c === 'string' && (hasHebrew(c) || c.includes('₪'))) || Array.isArray(c))) return children

  // Translate each run of adjacent primitives as one sentence.
  const out: any[] = []
  let i = 0
  while (i < children.length) {
    const c = children[i]
    if (Array.isArray(c)) {
      out.push(transformChildren(state, c, isAction))
      i++
      continue
    }
    if (!isPrimitive(c)) {
      out.push(c)
      i++
      continue
    }
    let j = i
    while (j < children.length && isPrimitive(children[j])) j++
    const run = children.slice(i, j)
    if (run.length === 1) out.push(typeof c === 'string' ? actionText(state, c, isAction) : c)
    else {
      const joined = run.join('')
      const whole = state.t && hasHebrew(joined) ? state.t.lookup(joined) : null
      if (whole !== null) {
        const lead = /^\s*/.exec(joined)![0]
        const trail = /\s*$/.exec(joined)![0]
        out.push(localizeWith(state, lead + whole + trail))
      } else {
        for (const part of run) out.push(typeof part === 'string' ? localizeWith(state, part) : part)
      }
    }
    i = j
  }
  return out
}

const MIRROR: [string, string][] = [
  ['marginLeft', 'marginRight'],
  ['paddingLeft', 'paddingRight'],
  ['borderLeft', 'borderRight'],
  ['borderLeftWidth', 'borderRightWidth'],
  ['borderLeftColor', 'borderRightColor'],
  ['borderLeftStyle', 'borderRightStyle'],
  ['borderTopLeftRadius', 'borderTopRightRadius'],
  ['borderBottomLeftRadius', 'borderBottomRightRadius'],
  ['left', 'right'],
]

const isZero = (v: unknown) => v === 0 || v === '0' || v === '0px' || v === 'auto' || v === 'none'

/** Styles were authored for RTL; mirror the directional ones for LTR. */
export function mirrorStyle(style: Props): Props {
  let next: Props | null = null
  const edit = () => (next ??= { ...style })
  if (style.direction === 'ltr') return style
  if (style.direction === 'rtl') edit().direction = 'ltr'
  for (const k of ['padding', 'margin']) {
    const v = style[k]
    if (typeof v === 'string') {
      const p = v.trim().split(/\s+(?![^(]*\))/)
      if (p.length === 4 && p[1] !== p[3]) edit()[k] = [p[0], p[3], p[2], p[1]].join(' ')
    }
  }
  if (style.textAlign === 'right') edit().textAlign = 'left'
  else if (style.textAlign === 'left') edit().textAlign = 'right'
  if (style.float === 'right') edit().float = 'left'
  else if (style.float === 'left') edit().float = 'right'
  for (const [a, b] of MIRROR) {
    const hasA = style[a] !== undefined
    const hasB = style[b] !== undefined
    if (!hasA && !hasB) continue
    if (hasA && hasB && (style[a] === style[b] || (a === 'left' && !isZero(style[a]) && !isZero(style[b])))) continue
    if (a === 'left' && (style.left === '50%' || style.right === '50%' || style.transform)) continue
    const s = edit()
    delete s[a]
    delete s[b]
    if (hasA) s[b] = style[a]
    if (hasB) s[a] = style[b]
  }
  return next ?? style
}

const CLASS_MIRROR: Record<string, string> = {
  'text-right': 'text-left',
  'text-left': 'text-right',
  'float-right': 'float-left',
  'float-left': 'float-right',
  'rounded-l': 'rounded-r',
  'rounded-r': 'rounded-l',
  'border-l': 'border-r',
  'border-r': 'border-l',
  ml: 'mr',
  mr: 'ml',
  pl: 'pr',
  pr: 'pl',
  left: 'right',
  right: 'left',
}
const CLASS_RE = /(^|[\s:])(-?)(text-right|text-left|float-right|float-left|rounded-l|rounded-r|border-l|border-r|ml|mr|pl|pr|left|right)(?=$|[\s-])/g

export function mirrorClassName(cls: string): string {
  if (/\bleft-/.test(cls) && /\bright-/.test(cls)) cls = cls.replace(/(^|[\s:])(left|right)-/g, '$1\u0000$2-')
  return cls
    .replace(CLASS_RE, (m, pre, neg, token, offset: number, full: string) => {
      const after = full[offset + m.length]
      if ((token === 'left' || token === 'right' || token.length === 2) && after !== '-') return m
      if (token === 'left' && full.startsWith('-1/2', offset + m.length)) return m
      return pre + neg + CLASS_MIRROR[token]
    })
    .replace(/\u0000/g, '')
}

const hostTags = new WeakMap<object, string | null>()

/**
 * next/link and next/image render their host element outside this runtime.
 * Importing them here would be circular, so they are recognized by props only they read.
 */
function libraryHostTag(type: any, props: Props): string | null {
  if ((typeof type !== 'function' && typeof type !== 'object') || type === null) return null
  if (props.href === undefined && props.alt === undefined) return null
  let tag = hostTags.get(type)
  if (tag === undefined) {
    const id = typeof type.$$id === 'string' ? type.$$id : ''
    const fn = typeof type === 'function' ? type : type.render
    const src = !id && typeof fn === 'function' ? Function.prototype.toString.call(fn) : ''
    if (/next\/dist\/.*link/.test(id) || src.includes('legacyBehavior')) tag = 'a'
    else if (/next\/dist\/.*image/.test(id) || src.includes('onLoadingComplete')) tag = 'img'
    else tag = null
    hostTags.set(type, tag)
  }
  return tag
}

export function transformProps(type: unknown, props: Props): Props {
  if (!props) return props
  const isHost = typeof type === 'string'
  const hostTag = isHost ? null : libraryHostTag(type, props)
  const isLink = hostTag !== null
  if (!isHost && !isLink && !(typeof type === 'symbol' && props.children !== undefined)) return props
  let state = currentState()
  if (!state) return props
  const ltr = state.locale !== 'he'
  if (!ltr && state.tenant.currency !== 'USD' && state.tenant.country === 'IL') return props
  if (props.translate === 'no' || props['data-i18n'] === 'off') return props
  if (props['data-currency'] === 'ILS' && state.tenant.currency !== 'ILS') state = { ...state, tenant: { ...state.tenant, currency: 'ILS' } }

  let next: Props | null = null
  const set = (k: string, v: any) => {
    if (v !== props[k]) (next ??= { ...props })[k] = v
  }

  if (!isHost && !isLink) {
    set('children', transformChildren(state, props.children, false))
    return next ?? props
  }

  const tag = hostTag ?? (type as string)
  if (tag === 'script' || tag === 'style') return props
  const isAction = tag === 'button' || tag === 'a' || props.role === 'button'

  if (props.children !== undefined && !RAW_TAGS.has(tag)) {
    const kids = transformChildren(state, props.children, isAction)
    if (kids !== props.children) {
      // An <option> without value submits its text; keep the canonical value.
      if (tag === 'option' && props.value === undefined) {
        set('value', Array.isArray(props.children) ? props.children.join('') : String(props.children))
      }
      set('children', kids)
    }
  }
  for (const attr of TEXT_ATTRS) {
    const v = props[attr]
    if (typeof v === 'string') set(attr, actionText(state, v, attr === 'aria-label' || attr === 'title'))
  }
  if (tag === 'input' && (props.type === 'submit' || props.type === 'button') && typeof props.value === 'string') {
    set('value', actionText(state, props.value, true))
  }
  const html = props.dangerouslySetInnerHTML?.__html
  if (typeof html === 'string') set('dangerouslySetInnerHTML', { __html: txHtml(html) })

  if (ltr && tag !== 'html' && tag !== 'body') {
    if (props.dir === 'rtl') set('dir', 'ltr')
    if (props.lang === 'he') set('lang', state.locale)
    if (props.dir !== 'ltr') {
      if (props.style && typeof props.style === 'object') set('style', mirrorStyle(props.style))
      if (typeof props.className === 'string' && props.className) set('className', mirrorClassName(props.className))
    }
  }
  return next ?? props
}
