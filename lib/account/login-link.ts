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
