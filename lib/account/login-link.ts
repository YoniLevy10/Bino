/** Helpers shared by the login-link email, /auth/magic and the password form. */

export const MIN_ACCOUNT_PASSWORD_LENGTH = 8

export function safeNextPath(raw: string | null | undefined, fallback = '/dashboard'): string {
  if (!raw || !raw.startsWith('/') || raw.startsWith('//') || raw.includes('\\')) return fallback
  return raw
}

/** The token stays in the fragment so it never reaches server logs or Referer headers. */
export function buildLoginLink(origin: string, tokenHash: string, next: string): string {
  const base = origin.replace(/\/$/, '')
  return `${base}/auth/magic?next=${encodeURIComponent(safeNextPath(next))}#token_hash=${encodeURIComponent(tokenHash)}`
}

export function validateNewPassword(password: string, confirm: string): string | null {
  if (password.length < MIN_ACCOUNT_PASSWORD_LENGTH) {
    return `הסיסמה צריכה להכיל לפחות ${MIN_ACCOUNT_PASSWORD_LENGTH} תווים`
  }
  if (password.length > 72) return 'הסיסמה ארוכה מדי'
  if (password !== confirm) return 'הסיסמאות לא תואמות'
  return null
}

export function passwordUpdateErrorHe(error: { code?: string; message?: string }): string {
  const text = `${error.code || ''} ${error.message || ''}`.toLowerCase()
  if (text.includes('same_password') || text.includes('different from the old')) {
    return 'זו הסיסמה הנוכחית שלכם. בחרו סיסמה אחרת.'
  }
  if (text.includes('reauth')) {
    return 'מטעמי אבטחה צריך להתחבר מחדש. התנתקו, היכנסו עם קישור למייל ואז קבעו סיסמה.'
  }
  if (text.includes('weak') || text.includes('password should')) {
    return 'הסיסמה חלשה מדי. נסו סיסמה ארוכה יותר עם אותיות ומספרים.'
  }
  return 'לא הצלחנו לשמור את הסיסמה. נסו שוב.'
}

const PROMPT_KEY = 'bino:password-prompt'
export const PASSWORD_PROMPT_EVENT = 'bino:password-prompt-done'

/** Self-serve signups start without a password; other managers were given one or use Google/Apple. */
export function needsPasswordPrompt(metadata: Record<string, unknown> | null | undefined): boolean {
  return metadata?.signup_flow === 'self_serve' && metadata.password_set !== true
}

export function queuePasswordPrompt(metadata: Record<string, unknown> | null | undefined): void {
  rememberPendingSignup(null)
  try {
    if (needsPasswordPrompt(metadata)) window.sessionStorage.setItem(PROMPT_KEY, '1')
    else window.sessionStorage.removeItem(PROMPT_KEY)
  } catch { /* storage unavailable */ }
}

export function isPasswordPromptQueued(): boolean {
  try {
    return window.sessionStorage.getItem(PROMPT_KEY) === '1'
  } catch {
    return false
  }
}

export function clearPasswordPrompt(): void {
  try {
    window.sessionStorage.removeItem(PROMPT_KEY)
  } catch { /* storage unavailable */ }
  window.dispatchEvent(new Event(PASSWORD_PROMPT_EVENT))
}

const PENDING_SIGNUP_KEY = 'bino:pending-signup'
const PENDING_SIGNUP_TTL_MS = 60 * 60 * 1000

/** Remembers the address awaiting a code, in case iOS reloads the app while the user reads mail. */
export function rememberPendingSignup(email: string | null): void {
  try {
    if (email) window.localStorage.setItem(PENDING_SIGNUP_KEY, JSON.stringify({ email, at: Date.now() }))
    else window.localStorage.removeItem(PENDING_SIGNUP_KEY)
  } catch { /* storage unavailable */ }
}

export function readPendingSignup(now = Date.now()): string {
  try {
    const saved = JSON.parse(window.localStorage.getItem(PENDING_SIGNUP_KEY) || 'null') as { email?: string; at?: number } | null
    return saved?.email && now - (saved.at ?? 0) < PENDING_SIGNUP_TTL_MS ? saved.email : ''
  } catch {
    return ''
  }
}
