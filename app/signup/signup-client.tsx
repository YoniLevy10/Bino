'use client'

import { useEffect, useState, type FormEvent } from 'react'
import Link from 'next/link'
import Image from 'next/image'
import { fetchWithTimeout, MUTATION_FETCH_TIMEOUT_MS } from '@/lib/shared/fetch-with-timeout'
import { trackMarketingEvent } from '@/lib/marketing/marketing-analytics'
import { createClient } from '@/utils/supabase/client'
import { queuePasswordPrompt, readPendingSignup, rememberPendingSignup } from '@/lib/account/login-link'
import { clearTenantBrowserCaches } from '@/lib/tenant/tenant-browser-cache'
import styles from './signup.module.css'
import { LanguageSwitcher } from '@/app/components/LanguageSwitcher'

const INTENT_OPTIONS = [
  { value: 'management_company', label: 'חברת ניהול ואחזקה' },
  { value: 'building_vaad', label: 'ועד בית / בניין' },
] as const

export function SignupClient() {
  const [companyName, setCompanyName] = useState('')
  const [adminEmail, setAdminEmail] = useState('')
  const [phone, setPhone] = useState('')
  const [signupIntent, setSignupIntent] = useState<'management_company' | 'building_vaad'>(
    'management_company'
  )
  const [consent, setConsent] = useState(false)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [success, setSuccess] = useState('')
  const [sentTo, setSentTo] = useState('')
  const [code, setCode] = useState('')

  useEffect(() => {
    setSentTo(readPendingSignup())
  }, [])

  async function verifyCode(e: FormEvent) {
    e.preventDefault()
    setError('')
    setSuccess('')
    const token = code.replace(/\D/g, '')
    if (token.length < 6) {
      setError('הזינו את הקוד שקיבלתם במייל')
      return
    }
    setLoading(true)
    clearTenantBrowserCaches()
    const { data, error: otpError } = await createClient().auth.verifyOtp({ email: sentTo, token, type: 'email' })
    if (otpError) {
      setError('הקוד שגוי או שפג תוקפו. נסו שוב או בקשו קוד חדש.')
      setLoading(false)
      return
    }
    queuePasswordPrompt(data.user?.user_metadata)
    // Full load keeps the analytics tag from this page out of the product.
    window.location.replace('/setup')
  }

  async function resendCode() {
    setError('')
    setSuccess('')
    setLoading(true)
    try {
      const res = await fetchWithTimeout(
        '/api/public/login-link',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ email: sentTo, next: '/setup' }),
        },
        MUTATION_FETCH_TIMEOUT_MS
      )
      if (!res.ok) {
        const body = (await res.json().catch(() => ({}))) as { error?: string }
        throw new Error(body.error || 'לא הצלחנו לשלוח את המייל. נסו שוב.')
      }
      rememberPendingSignup(sentTo)
      setCode('')
      setSuccess('שלחנו קוד חדש למייל.')
    } catch (err) {
      setError(err instanceof Error ? err.message : 'לא הצלחנו לשלוח את המייל. נסו שוב.')
    } finally {
      setLoading(false)
    }
  }

  function leaveCodeStep() {
    rememberPendingSignup(null)
    setAdminEmail(sentTo)
    setSentTo('')
    setCode('')
    setError('')
    setSuccess('')
  }

  async function onSubmit(e: FormEvent) {
    e.preventDefault()
    setError('')
    setSuccess('')
    if (!consent) {
      setError('יש לאשר את תנאי השימוש ומדיניות הפרטיות')
      return
    }
    setLoading(true)
    try {
      const res = await fetchWithTimeout(
        '/api/signup',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            companyName,
            adminEmail,
            phone: phone.trim() || null,
            signupIntent,
            consent: true,
            companyUrl: '',
          }),
        },
        MUTATION_FETCH_TIMEOUT_MS
      )
      const json = (await res.json()) as { error?: string; message?: string; ok?: boolean }
      if (!res.ok) {
        throw new Error(json.error || 'הרשמה נכשלה')
      }
      trackMarketingEvent('generate_lead', {
        method: 'signup_form',
        signup_intent: signupIntent,
      })
      trackMarketingEvent('signup_complete', {
        method: 'signup_form',
        signup_intent: signupIntent,
      })
      const email = adminEmail.trim().toLowerCase()
      rememberPendingSignup(email)
      setCode('')
      setSentTo(email)
      window.scrollTo({ top: 0 })
    } catch (err) {
      setError(err instanceof Error ? err.message : 'שגיאה')
    } finally {
      setLoading(false)
    }
  }

  return (
    <main className={styles.page}>
      <div className={styles.shell}>
        <div className={styles.formPanel}>
          <div className={styles.formContent}>
            <div style={{ display: 'flex', justifyContent: 'flex-end', marginBottom: 12 }}>
              <LanguageSwitcher compact />
            </div>
            <div className={styles.brandMark}>
              <Image src="/bino-mark.png" alt="" width={40} height={40} priority />
              <span>BINO</span>
            </div>
            <h1 className={styles.title}>{sentTo ? 'בדקו את המייל' : 'פתיחת חשבון'}</h1>
            <p className={styles.subtitle}>
              {sentTo
                ? 'הקלידו את הקוד שקיבלתם, או לחצו על הקישור שבמייל.'
                : 'הרשמה לסביבת ניהול · אימות עם קוד לאימייל'}
            </p>

            {error ? <p className={styles.errorBanner} role="alert">{error}</p> : null}
            {success ? <p className={styles.successBanner} role="status">{success}</p> : null}

            {sentTo ? (
              <form className={styles.form} onSubmit={(e) => void verifyCode(e)} aria-busy={loading}>
                <p className={styles.sentTo}>
                  <bdi dir="ltr">{sentTo}</bdi>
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
                <button type="submit" className={styles.submit} disabled={loading}>
                  {loading ? 'רגע…' : 'כניסה'}
                </button>
                <div className={styles.linkRow}>
                  <button type="button" className={styles.textButton} disabled={loading} onClick={() => void resendCode()}>
                    שליחה חוזרת
                  </button>
                  <button type="button" className={styles.textButton} disabled={loading} onClick={leaveCodeStep}>
                    שינוי כתובת מייל
                  </button>
                </div>
              </form>
            ) : (
            <form className={styles.form} onSubmit={onSubmit} noValidate>
              <label className={styles.field}>
                <span>שם החברה / הבניין</span>
                <input
                  className={styles.input}
                  value={companyName}
                  onChange={(e) => setCompanyName(e.target.value)}
                  required
                  autoComplete="organization"
                />
              </label>
              <label className={styles.field}>
                <span>אימייל מנהל/ת</span>
                <input
                  className={styles.input}
                  type="email"
                  dir="ltr"
                  value={adminEmail}
                  onChange={(e) => setAdminEmail(e.target.value)}
                  required
                  autoComplete="email"
                />
              </label>
              <label className={styles.field}>
                <span>טלפון (אופציונלי)</span>
                <input
                  className={styles.input}
                  type="tel"
                  dir="ltr"
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                  placeholder="05x…"
                  autoComplete="tel"
                />
              </label>
              <fieldset className={styles.intentGroup}>
                <legend>סוג פנייה</legend>
                {INTENT_OPTIONS.map((opt) => (
                  <label key={opt.value} className={styles.radioRow}>
                    <input
                      type="radio"
                      name="signupIntent"
                      value={opt.value}
                      checked={signupIntent === opt.value}
                      onChange={() => setSignupIntent(opt.value)}
                    />
                    <span>{opt.label}</span>
                  </label>
                ))}
              </fieldset>
              <label className={styles.consentRow}>
                <input
                  type="checkbox"
                  checked={consent}
                  onChange={(e) => setConsent(e.target.checked)}
                />
                <span>
                  אני מאשר/ת את{' '}
                  <Link href="/terms" target="_blank" rel="noreferrer" className={styles.inlineLink}>
                    תנאי השימוש
                  </Link>{' '}
                  ו
                  <Link href="/privacy" target="_blank" rel="noreferrer" className={styles.inlineLink}>
                    מדיניות הפרטיות
                  </Link>
                </span>
              </label>
              {/* Honeypot — hidden from users */}
              <label className={styles.honeypot} aria-hidden tabIndex={-1}>
                <span>כתובת אתר</span>
                <input name="companyUrl" autoComplete="off" tabIndex={-1} />
              </label>
              <button type="submit" className={styles.submit} disabled={loading}>
                {loading ? 'שולח…' : 'הרשמה'}
              </button>
            </form>
            )}
            <p className={styles.footerNote}>
              כבר יש לכם חשבון?{' '}
              <Link href="/login" className={styles.inlineLink}>
                התחברות
              </Link>
            </p>
          </div>
        </div>
        <aside className={styles.aside} aria-labelledby="signup-aside-title">
          <div className={styles.asideBrand} dir="ltr">
            <Image src="/bino-mark.png" alt="" width={44} height={44} className={styles.asideLogo} />
            <div>
              <strong>BINO</strong>
              <span>Building Intelligence &amp; Operations</span>
            </div>
          </div>
          <div className={styles.asideCopy}>
            <p className={styles.asideEyebrow}>התחלה תוך דקות</p>
            <h2 id="signup-aside-title">
              בניין אחד.
              <br />
              <span>קישור דיווח.</span>
            </h2>
            <p>אחרי הכניסה מוסיפים כתובת ומקבלים QR. הדיירים מדווחים בטופס, בלי אפליקציה.</p>
          </div>
          <ol className={styles.asideSteps}>
            <li>
              <span>1</span>
              פותחים חשבון ומאמתים במייל
            </li>
            <li>
              <span>2</span>
              מוסיפים את כתובת הבניין
            </li>
            <li>
              <span>3</span>
              שולחים לדיירים קישור או QR
            </li>
          </ol>
        </aside>
      </div>
    </main>
  )
}