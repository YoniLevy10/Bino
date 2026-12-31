'use client'
import { navigateAfterSignIn } from '@/lib/i18n/client-locale'

import { useEffect, useState, type FormEvent } from 'react'
import Image from 'next/image'
import Link from 'next/link'
import styles from './login.module.css'
import { useRouter, useSearchParams } from 'next/navigation'
import { createClient } from '@/utils/supabase/client'
import { getClientPublicOrigin } from '@/lib/shared/public-origin'
import {
  isBinoIosShell,
  isIosWebClient,
  oauthRedirect,
  postOAuthURLToNativeShell,
} from '@/lib/native-shell'
import { fetchWithTimeout, MUTATION_FETCH_TIMEOUT_MS } from '@/lib/shared/fetch-with-timeout'
import { queuePasswordPrompt, readPendingSignup } from '@/lib/account/login-link'
import { clearTenantBrowserCaches } from '@/lib/tenant/tenant-browser-cache'
import { unsubscribeManagerPushBestEffort } from '@/lib/manager-push-client'
import { TENANT_MULTI_CLIENT_DENIED_HE } from '@/lib/tenant/tenant-access'
import { LanguageSwitcher } from '@/app/components/LanguageSwitcher'
import { useLocale, useTranslations } from 'next-intl'
import { dirForLocale, normalizeAppLocale } from '@/lib/i18n/locales'

function GoogleIcon() {
  return (
    <svg width="20" height="20" viewBox="0 0 24 24" aria-hidden>
      <path
        fill="#4285F4"
        d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"
      />
      <path
        fill="#34A853"
        d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"
      />
      <path
        fill="#FBBC05"
        d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z"
      />
      <path
        fill="#EA4335"
        d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z"
      />
    </svg>
  )
}

function AppleIcon() {
  return (
    <svg width="20" height="20" viewBox="0 0 24 24" aria-hidden>
      <path
        fill="currentColor"
        d="M16.365 1.43c0 1.14-.42 2.2-1.18 3.02-.8.88-2.12 1.56-3.3 1.46-.14-1.1.44-2.26 1.18-3.04.8-.86 2.2-1.5 3.3-1.44zM20.9 17.2c-.56 1.28-.82 1.84-1.54 2.96-1 1.56-2.4 3.5-4.14 3.52-1.54.02-1.94-.98-4.04-.96-2.1.02-2.54.98-4.08.96-1.74-.02-3.08-1.78-4.08-3.34C1.4 17.1.4 12.74 2.5 9.7c1.06-1.54 2.74-2.52 4.36-2.52 1.62 0 2.64.98 4 0.98 1.32 0 2.12-.98 4.04-.98 1.44 0 2.96.78 4.02 2.14-3.52 1.92-2.94 6.94.98 8.08z"
      />
    </svg>
  )
}

type OAuthProvider = 'google' | 'apple'

export function LoginClient() {
  const router = useRouter()
  const searchParams = useSearchParams()
  const locale = normalizeAppLocale(useLocale())
  const tAuth = useTranslations('auth')

  const authError = searchParams.get('error')
  const redirectTo = searchParams.get('redirectTo') || '/dashboard'

  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [loading, setLoading] = useState(false)
  const [linkSentTo, setLinkSentTo] = useState('')
  const [code, setCode] = useState('')
  // App Store 4.8: SIWA with equal prominence on iOS shell / iOS web. Desktop keeps Google + password.
  // Start false so SSR HTML matches the first client paint, then reveal after mount.
  const [showApple, setShowApple] = useState(false)
  const [error, setError] = useState(
    authError === 'auth'
      ? 'ההתחברות נכשלה. נסו שוב.'
      : authError === 'multi_tenant'
        ? TENANT_MULTI_CLIENT_DENIED_HE
        : authError === 'no_access'
          ? 'עדיין אין חשבון BINO לכתובת הזו. אפשר לפתוח חשבון חדש, או לבקש הזמנה ממנהל המשרד.'
          : ''
  )

  useEffect(() => {
    setShowApple(isBinoIosShell() || isIosWebClient())
    // iOS may relaunch the app while a new user fetches the signup code from Mail.
    if (isBinoIosShell() && !authError && readPendingSignup()) router.replace('/signup')
  }, [authError, router])

  // iOS PWA: if session cookies survived, skip the login form instead of
  // forcing Google/password again (signIn* also called signOut and wiped them).
  useEffect(() => {
    const hardBlock =
      authError === 'no_access' || authError === 'multi_tenant' || authError === 'auth'
    if (hardBlock) return

    let cancelled = false
    const supabase = createClient()
    const next =
      redirectTo.startsWith('/') && !redirectTo.startsWith('//') ? redirectTo : '/dashboard'
    const goIfSession = (session: unknown) => {
      if (cancelled || !session) return
      navigateAfterSignIn(router, next)
    }
    const { data: authSub } = supabase.auth.onAuthStateChange((_event, session) => {
      goIfSession(session)
    })
    void supabase.auth.getSession().then(({ data }) => {
      goIfSession(data.session)
    })
    return () => {
      cancelled = true
      authSub.subscription.unsubscribe()
    }
  }, [authError, redirectTo, router])

  async function signInWithProvider(provider: OAuthProvider) {
    setError('')
    setLoading(true)
    const label = provider === 'apple' ? 'Apple' : 'Google'
    try {
      const supabase = createClient()
      // Prevent stale sessions from a previous tenant showing after a failed login attempt.
      await unsubscribeManagerPushBestEffort()
      await supabase.auth.signOut()
      clearTenantBrowserCaches()
      const next =
        redirectTo.startsWith('/') && !redirectTo.startsWith('//') ? redirectTo : '/dashboard'
      const shell = isBinoIosShell()
      const { redirectTo: oauthRedirectTo, skipBrowserRedirect } = oauthRedirect(
        next,
        getClientPublicOrigin(),
        shell,
      )
      const { data, error: oauthError } = await supabase.auth.signInWithOAuth({
        provider,
        options: {
          // Explicit next keeps post-login landings stable; callback attaches cookies
          // onto the redirect response (see app/auth/callback/route.ts).
          redirectTo: oauthRedirectTo,
          skipBrowserRedirect,
        },
      })
      if (oauthError) throw oauthError
      if (skipBrowserRedirect && !postOAuthURLToNativeShell(data?.url ?? '')) {
        throw new Error(`לא הצלחנו לפתוח את ההתחברות עם ${label}`)
      }
    } catch (err) {
      const msg =
        err && typeof err === 'object' && 'message' in err
          ? String((err as { message?: unknown }).message || '')
          : 'התחברות נכשלה'
      setError(msg || 'התחברות נכשלה')
      setLoading(false)
    }
  }

  async function signInWithPassword(e: FormEvent) {
    e.preventDefault()
    setError('')
    const trimmedEmail = email.trim().toLowerCase()
    if (!trimmedEmail || !password) {
      setError('נא להזין אימייל וסיסמה')
      return
    }
    setLoading(true)
    try {
      const supabase = createClient()
      await unsubscribeManagerPushBestEffort()
      await supabase.auth.signOut()
      clearTenantBrowserCaches()
      const { error: pwError } = await supabase.auth.signInWithPassword({
        email: trimmedEmail,
        password,
      })
      if (pwError) {
        const msg = pwError.message || ''
        if (/invalid login credentials/i.test(msg)) {
          throw new Error('אימייל או סיסמה שגויים')
        }
        if (/email not confirmed/i.test(msg)) {
          throw new Error('יש לאשר את כתובת האימייל לפני הכניסה')
        }
        throw new Error(msg || 'התחברות נכשלה')
      }
      const next =
        redirectTo.startsWith('/') && !redirectTo.startsWith('//') ? redirectTo : '/dashboard'
      navigateAfterSignIn(router, next)
    } catch (err) {
      const msg =
        err && typeof err === 'object' && 'message' in err
          ? String((err as { message?: unknown }).message || '')
          : 'התחברות נכשלה'
      setError(msg || 'התחברות נכשלה')
      setLoading(false)
    }
  }

  async function requestLoginLink() {
    setError('')
    const trimmedEmail = email.trim().toLowerCase()
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmedEmail)) {
      setError('הזינו קודם את כתובת האימייל שלכם')
      document.querySelector<HTMLInputElement>('input[name="email"]')?.focus()
      return
    }
    setLoading(true)
    try {
      const next =
        redirectTo.startsWith('/') && !redirectTo.startsWith('//') ? redirectTo : '/dashboard'
      const res = await fetchWithTimeout(
        '/api/public/login-link',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ email: trimmedEmail, next }),
        },
        MUTATION_FETCH_TIMEOUT_MS
      )
      if (!res.ok) {
        const body = (await res.json().catch(() => ({}))) as { error?: string }
        throw new Error(body.error || 'לא הצלחנו לשלוח את המייל. נסו שוב.')
      }
      setCode('')
      setLinkSentTo(trimmedEmail)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'לא הצלחנו לשלוח את המייל. נסו שוב.')
    } finally {
      setLoading(false)
    }
  }

  async function signInWithCode(e: FormEvent) {
    e.preventDefault()
    setError('')
    const token = code.replace(/\D/g, '')
    if (token.length < 6) {
      setError('הזינו את הקוד שקיבלתם במייל')
      return
    }
    setLoading(true)
    const supabase = createClient()
    await unsubscribeManagerPushBestEffort()
    clearTenantBrowserCaches()
    const { data: signedIn, error: otpError } = await supabase.auth.verifyOtp({ email: linkSentTo, token, type: 'email' })
    if (otpError) {
      setError('הקוד שגוי או שפג תוקפו. נסו שוב או בקשו קוד חדש.')
      setLoading(false)
      return
    }
    queuePasswordPrompt(signedIn.user?.user_metadata)
    const next =
      redirectTo.startsWith('/') && !redirectTo.startsWith('//') ? redirectTo : '/dashboard'
    navigateAfterSignIn(router, next)
  }

  return (
    <main className={styles.page} dir={dirForLocale(locale)}>
      <div className={styles.shell}>
        <section className={styles.formPanel} aria-labelledby="login-title">
          <div className={styles.formContent}>
            <div style={{ display: 'flex', justifyContent: 'flex-end', marginBottom: 12 }}>
              <LanguageSwitcher />
            </div>
            <div className={styles.formHeading}>
              <p className={styles.eyebrow}>{tAuth('subtitle')}</p>
              <h1 id="login-title" className={styles.formTitle}>שמחים לראות אותך שוב</h1>
              <p className={styles.formDescription}>התחברו לחשבון הניהול כדי להמשיך.</p>
              {linkSentTo ? null : (
                <div className={styles.signupHint}>
                  <span>עדיין אין לכם חשבון?</span>
                  <Link href="/signup" className={styles.signupLink}>
                    פתיחת חשבון חדש
                  </Link>
                </div>
              )}
            </div>

            {linkSentTo ? (
              <form className={styles.form} onSubmit={(e) => void signInWithCode(e)} aria-busy={loading}>
                <p className={styles.notice} role="status">
                  אם קיים חשבון עבור <bdi dir="ltr">{linkSentTo}</bdi>, שלחנו אליו מייל. הקלידו כאן את
                  הקוד או לחצו על הקישור שבמייל.
                </p>
                <label className={styles.field}>
                  <span>קוד מהמייל</span>
                  <input
                    name="code"
                    dir="ltr"
                    inputMode="numeric"
                    autoComplete="one-time-code"
                    maxLength={12}
                    autoFocus
                    value={code}
                    onChange={(e) => setCode(e.target.value)}
                    disabled={loading}
                    className={`${styles.input} ${styles.codeInput}`}
                  />
                </label>
                <button type="submit" disabled={loading} className={styles.submitButton}>
                  {loading ? 'רגע…' : 'כניסה'}
                </button>
                <div className={styles.linkRow}>
                  <button type="button" className={styles.textButton} disabled={loading} onClick={() => void requestLoginLink()}>
                    שליחה חוזרת
                  </button>
                  <button
                    type="button"
                    className={styles.textButton}
                    disabled={loading}
                    onClick={() => {
                      setLinkSentTo('')
                      setError('')
                    }}
                  >
                    חזרה
                  </button>
                </div>
              </form>
            ) : (
            <>
            <form
              className={styles.form}
              onSubmit={(e) => void signInWithPassword(e)}
              aria-busy={loading}
              aria-describedby={error ? 'login-error' : undefined}
            >
              <label className={styles.field}>
                <span>כתובת אימייל</span>
                <input
                  type="email"
                  name="email"
                  autoComplete="email"
                  inputMode="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="name@company.com"
                  disabled={loading}
                  className={styles.input}
                />
              </label>

              <label className={styles.field}>
                <span>סיסמה</span>
                <input
                  type="password"
                  name="password"
                  autoComplete="current-password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="••••••••"
                  disabled={loading}
                  className={styles.input}
                />
              </label>

              <button type="submit" disabled={loading} className={styles.submitButton}>
                {loading ? <span className={styles.spinner} aria-hidden="true" /> : null}
                {loading ? 'רגע…' : 'התחברות'}
              </button>
              <button
                type="button"
                className={styles.textButton}
                disabled={loading}
                onClick={() => void requestLoginLink()}
              >
                אין לכם סיסמה או ששכחתם? שלחו לי קישור כניסה למייל
              </button>
            </form>

            <div className={styles.divider} aria-hidden="true">
              <span>או להמשיך באמצעות</span>
            </div>

            <div className={styles.oauthStack}>
              {showApple ? (
                <button
                  type="button"
                  onClick={() => void signInWithProvider('apple')}
                  disabled={loading}
                  className={styles.appleButton}
                >
                  <AppleIcon />
                  {loading ? 'מפנים…' : 'המשך עם Apple'}
                </button>
              ) : null}

              <button
                type="button"
                onClick={() => void signInWithProvider('google')}
                disabled={loading}
                className={styles.googleButton}
              >
                <GoogleIcon />
                {loading ? 'מפנים…' : 'המשך עם Google'}
              </button>
            </div>
            </>
            )}

            {error ? (
              <p id="login-error" className={styles.errorMessage} role="alert">
                {error}
              </p>
            ) : null}

          </div>
        </section>

        <aside className={styles.brandPanel} aria-labelledby="login-brand-title">
          <div className={styles.brandHeader} dir="ltr">
            <Image
              src="/bino-mark.png"
              alt=""
              width={48}
              height={48}
              priority
              className={styles.brandLogo}
            />
            <div className={styles.wordmark}>
              <span className={styles.wordmarkName}>BINO</span>
              <span className={styles.wordmarkTagline}>Building Intelligence &amp; Operations</span>
            </div>
          </div>

          <div className={styles.brandCopy}>
            <p className={styles.brandEyebrow}>ניהול חכם. חיים שקטים.</p>
            <h2 id="login-brand-title" className={styles.brandTitle}>
              הבניין שלך,
              <br />
              <span>בשליטה שלך.</span>
            </h2>
            <p className={styles.brandDescription}>
              קריאות שירות, תחזוקה ועדכונים — כל מה שחשוב לניהול הבניין, במקום אחד.
            </p>
          </div>

          <div className={styles.featurePanel} aria-hidden="true">
            <p className={styles.featureHeading}>כלי עבודה לניהול השוטף</p>
            <div className={styles.featureGrid}>
              <div className={styles.featureTile}>
                <span className={`${styles.featureGlyph} ${styles.glyphBlue}`} />
                <span>קריאות שירות</span>
              </div>
              <div className={styles.featureTile}>
                <span className={`${styles.featureGlyph} ${styles.glyphLight}`} />
                <span>תחזוקה</span>
              </div>
              <div className={styles.featureTile}>
                <span className={`${styles.featureGlyph} ${styles.glyphOutline}`} />
                <span>עדכונים</span>
              </div>
            </div>
          </div>
        </aside>
      </div>
    </main>
  )
}
