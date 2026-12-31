'use client'
import { PageLanguageBar } from '@/app/components/LanguageSwitcher'

import { useEffect, useRef, useState, type CSSProperties, type FormEvent } from 'react'
import Link from 'next/link'
import { useParams } from 'next/navigation'
import { fetchWithTimeout, MUTATION_FETCH_TIMEOUT_MS } from '@/lib/shared/fetch-with-timeout'
import {
  residentSafeDescription,
  residentSafeTitle,
} from '@/lib/residents/resident-safe-description'
import { LanguageSwitcher } from '@/app/components/LanguageSwitcher'
import { useFormatMoney } from '@/app/components/TenantLocaleContext'
import { useLocale } from 'next-intl'
import { formatDate } from '@/lib/i18n/format'
import type { AppLocale } from '@/lib/i18n/locales'

type PayPayload = {
  title: string
  description: string | null
  amount: number
  amount_label: string
  currency: string
  status: string
  can_pay: boolean
  payment_url: string | null
  paid_at: string | null
  receipt_email?: string | null
  receipt_phone?: string | null
  receipt_email_sent?: boolean
  suggested_email?: string | null
  suggested_phone?: string | null
  client: { name: string; logo_url: string | null }
  resident_name: string | null
  apartment_number: string | null
  project_name: string | null
  pay_options?: {
    card: boolean
    bank: { account: string; reference: string | null } | null
    remaining?: number
    standing_order?: { available: boolean; active: boolean; last4: string | null } | null
  }
  receipts?: Array<{ id: string; amount: number; method: string; provider: string; url: string | null; paid_at: string }>
  standing_order?: { active: boolean; last4: string | null; max_amount: number } | null
}

export default function PublicPayPage() {
  const formatMoney = useFormatMoney()
  const locale = useLocale() as AppLocale
  const params = useParams()
  const token = typeof params?.token === 'string' ? params.token : ''
  const [data, setData] = useState<PayPayload | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const [email, setEmail] = useState('')
  const [phone, setPhone] = useState('')
  const [wantReceipt, setWantReceipt] = useState(true)
  const [acceptedTerms, setAcceptedTerms] = useState(false)
  const [saving, setSaving] = useState(false)
  const [formError, setFormError] = useState<string | null>(null)
  const [returnedFromCard, setReturnedFromCard] = useState(false)
  const [saveCard, setSaveCard] = useState(false)
  const cardConfirm = useRef<Promise<unknown> | null>(null)

  useEffect(() => {
    if (!token) {
      setError('קישור לא תקין')
      setLoading(false)
      return
    }
    void (async () => {
      try {
        const paymentId = Number(new URLSearchParams(window.location.search).get('OG-PaymentID'))
        if (Number.isInteger(paymentId) && paymentId > 0) {
          setReturnedFromCard(true)
          cardConfirm.current ??= fetchWithTimeout(
            `/api/public/pay/${encodeURIComponent(token)}/card`,
            {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ action: 'confirm', payment_id: paymentId }),
            },
            MUTATION_FETCH_TIMEOUT_MS
          ).catch(() => null)
          await cardConfirm.current
        }
        const res = await fetchWithTimeout(`/api/public/pay/${encodeURIComponent(token)}`, {
          method: 'GET',
        })
        const json = (await res.json()) as PayPayload & { error?: string }
        if (!res.ok) {
          setError(json.error || 'חיוב לא נמצא')
          return
        }
        setData(json)
        setEmail((json.suggested_email || json.receipt_email || '').trim())
        setPhone((json.suggested_phone || json.receipt_phone || '').trim())
      } catch (e) {
        setError(e instanceof Error ? e.message : 'שגיאת טעינה')
      } finally {
        setLoading(false)
      }
    })()
  }, [token])

  async function saveReceiptContact(): Promise<{ ok: boolean; paymentUrl?: string | null }> {
    if (!token) return { ok: false }
    if (!wantReceipt && !phone.trim()) {
      return { ok: true, paymentUrl: data?.payment_url }
    }
    if (wantReceipt && !email.trim()) {
      setFormError('לקבלת חשבונית רשמית במייל — הזינו כתובת מייל')
      return { ok: false }
    }
    setSaving(true)
    try {
      const res = await fetchWithTimeout(
        `/api/public/pay/${encodeURIComponent(token)}`,
        {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            email: wantReceipt ? email.trim() || null : email.trim() || null,
            phone: phone.trim() || null,
          }),
        },
        MUTATION_FETCH_TIMEOUT_MS
      )
      const json = (await res.json().catch(() => ({}))) as {
        error?: string
        payment_url?: string | null
      }
      if (!res.ok) {
        setFormError(json.error || 'שמירת פרטים נכשלה')
        setSaving(false)
        return { ok: false }
      }
      if (json.payment_url) {
        setData((prev) => (prev ? { ...prev, payment_url: json.payment_url! } : prev))
      }
      setSaving(false)
      return { ok: true, paymentUrl: json.payment_url || data?.payment_url }
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'שמירה נכשלה')
      setSaving(false)
      return { ok: false }
    }
  }

  async function continueToPay(e: FormEvent) {
    e.preventDefault()
    if (!data?.payment_url || !token) return
    setFormError(null)

    if (!acceptedTerms) {
      setFormError('יש לאשר את התקנון לפני המשך לתשלום')
      return
    }

    if (wantReceipt && !email.trim()) {
      setFormError('לקבלת חשבונית רשמית במייל — הזינו כתובת מייל')
      return
    }

    const saved = await saveReceiptContact()
    if (!saved.ok) return

    const payUrl = saved.paymentUrl || data.payment_url
    if (!payUrl) {
      setFormError('קישור התשלום לא מוכן — נסו שוב')
      return
    }
    window.location.href = payUrl
  }

  async function startCard(e: FormEvent) {
    e.preventDefault()
    setFormError(null)
    if (!acceptedTerms) {
      setFormError('יש לאשר את התקנון לפני המשך לתשלום')
      return
    }
    setSaving(true)
    try {
      const res = await fetchWithTimeout(
        `/api/public/pay/${encodeURIComponent(token)}/card`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: 'start', email: email.trim() || null, save_card: saveCard }),
        },
        60_000
      )
      const json = (await res.json().catch(() => ({}))) as { url?: string; error?: string }
      if (!res.ok || !json.url) {
        setFormError(json.error || 'לא הצלחנו לפתוח את דף התשלום')
        setSaving(false)
        return
      }
      window.location.href = json.url
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'לא הצלחנו לפתוח את דף התשלום')
      setSaving(false)
    }
  }

  async function cancelStanding() {
    if (!window.confirm('לבטל את הוראת הקבע?')) return
    setSaving(true)
    try {
      const res = await fetchWithTimeout(
        `/api/public/pay/${encodeURIComponent(token)}/card`,
        { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'cancel_standing_order' }) },
        60_000
      )
      if (res.ok) setData((prev) => (prev ? { ...prev, standing_order: null } : prev))
      else setFormError('ביטול הוראת הקבע נכשל')
    } catch {
      setFormError('ביטול הוראת הקבע נכשל')
    } finally {
      setSaving(false)
    }
  }

  if (loading) {
    return (
      <main dir="rtl" style={styles.shell}>
        <p style={{ color: '#94a3b8' }}>טוען…</p>
      </main>
    )
  }

  if (error || !data) {
    return (
      <main dir="rtl" style={styles.shell}>
        <div style={styles.card}>
<PageLanguageBar center />
          <p style={styles.brandMark}>Bino</p>
          <h1 style={styles.title}>לא ניתן להציג את החיוב</h1>
          <p style={styles.sub}>{error || 'שגיאה'}</p>
        </div>
      </main>
    )
  }

  const showPayForm = Boolean(data.can_pay && data.payment_url)
  const options = data.status === 'paid' ? undefined : data.pay_options
  const description = residentSafeDescription(data.description)
  const title = residentSafeTitle(data.title)
  const clientName = data.client.name || 'ועד הבית'
  const locationLine = [data.project_name, data.apartment_number ? `דירה ${data.apartment_number}` : null]
    .filter(Boolean)
    .join(' · ')

  return (
    <main style={styles.shell}>
      <div style={styles.card}>
        <div style={{ display: 'flex', justifyContent: 'flex-end', padding: '12px 16px 0' }}>
          <LanguageSwitcher compact />
        </div>
        <div style={styles.heroBand}>
          {data.client.logo_url ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={data.client.logo_url} alt="" style={styles.logo} />
          ) : (
            <div style={styles.logoFallback}>{clientName.slice(0, 1)}</div>
          )}
          <p style={styles.brand}>{clientName}</p>
          <h1 style={styles.heroTitle}>{title}</h1>
          <p style={styles.amount}>{data.amount_label}</p>
          {(data.resident_name || locationLine) && (
            <p style={styles.meta}>
              {[data.resident_name, locationLine].filter(Boolean).join(' · ')}
            </p>
          )}
        </div>

        <div style={styles.body}>
          {description ? <p style={styles.sub}>{description}</p> : null}

          {data.status === 'paid' ? (
            <div style={styles.paidBox}>
              <p style={styles.paidTitle}>התשלום התקבל. תודה!</p>
              {data.receipt_email_sent ? (
                <p style={styles.metaDark}>אישור נשלח למייל.</p>
              ) : data.receipt_email && !data.receipts?.length ? (
                <p style={styles.metaDark}>
                  חשבונית רשמית מ-Grow נשלחת בנפרד למייל שהזנתם (אם מופעל בחשבון).
                </p>
              ) : null}
            </div>
          ) : null}

          {options?.remaining != null && options.remaining < Number(data.amount) ? (
            <p style={styles.sub}>יתרה לתשלום: <b>{formatMoney(options.remaining)}</b></p>
          ) : null}

          {data.receipts?.length ? (
            <div style={styles.bankBox}>
              <p style={styles.bankTitle}>אישורי תשלום</p>
              {data.receipts.map((r) => (
                <p key={r.id} style={styles.metaDark}>
                  {formatDate(r.paid_at, locale)} · {formatMoney(r.amount)} ·{' '}
                  {r.method === 'transfer' ? 'העברה בנקאית' : r.method === 'card' ? 'כרטיס אשראי' : 'תשלום'}
                  {r.url ? (
                    <>
                      {' · '}
                      <a href={r.url} target="_blank" rel="noopener noreferrer" style={styles.inlineLink}>
                        לקבלה
                      </a>
                    </>
                  ) : null}
                </p>
              ))}
            </div>
          ) : null}

          {data.standing_order ? (
            <div style={styles.bankBox}>
              <p style={styles.bankTitle}>{data.standing_order.active ? 'הוראת קבע פעילה' : 'הוראת קבע מושהית'}</p>
              <p style={styles.metaDark}>
                {data.standing_order.last4 ? `כרטיס המסתיים ב־${data.standing_order.last4} · ` : ''}
                עד {formatMoney(data.standing_order.max_amount)} בכל חיוב
              </p>
              <button type="button" disabled={saving} style={{ ...styles.inlineLink, background: 'none', border: 0, padding: 0, cursor: 'pointer' }} onClick={() => void cancelStanding()}>
                ביטול הוראת הקבע
              </button>
              {formError && !options?.card ? <p style={styles.formErr}>{formError}</p> : null}
            </div>
          ) : null}

          {options?.bank ? (
            <div style={styles.bankBox}>
              <p style={styles.bankTitle}>העברה בנקאית</p>
              <p style={styles.metaDark}>
                חשבון: <b dir="ltr">{options.bank.account}</b>
              </p>
              {options.bank.reference ? (
                <p style={styles.metaDark}>
                  נא לציין בהעברה: <b dir="ltr">{options.bank.reference}</b>
                </p>
              ) : null}
            </div>
          ) : null}

          {options?.card && returnedFromCard ? (
            <div style={styles.bankBox}>
              <p style={styles.bankTitle}>התשלום עדיין לא אושר</p>
              <p style={styles.metaDark}>אם חויבתם, אל תשלמו שוב. האישור יתעדכן אוטומטית.</p>
              <button type="button" style={{ ...styles.inlineLink, background: 'none', border: 0, padding: 0, cursor: 'pointer' }} onClick={() => setReturnedFromCard(false)}>
                ניסיון תשלום נוסף
              </button>
            </div>
          ) : options?.card ? (
            <form onSubmit={(e) => void startCard(e)} style={styles.form}>
              <label style={styles.fieldLabel}>
                מייל לקבלה (לא חובה)
                <input
                  type="email"
                  value={email}
                  onChange={(ev) => setEmail(ev.target.value)}
                  style={styles.input}
                  placeholder="name@example.com"
                  dir="ltr"
                  autoComplete="email"
                />
              </label>
              <label style={styles.checkLabel}>
                <input
                  type="checkbox"
                  checked={acceptedTerms}
                  onChange={(ev) => setAcceptedTerms(ev.target.checked)}
                  required
                />
                <span>
                  קראתי ואני מאשר/ת את{' '}
                  <Link href="/terms" target="_blank" rel="noopener noreferrer" style={styles.inlineLink}>
                    התקנון
                  </Link>{' '}
                  ואת{' '}
                  <Link href="/privacy" target="_blank" rel="noopener noreferrer" style={styles.inlineLink}>
                    מדיניות הפרטיות
                  </Link>
                </span>
              </label>
              {options.standing_order?.available && !data.standing_order ? (
                <label style={styles.checkLabel}>
                  <input type="checkbox" checked={saveCard} onChange={(ev) => setSaveCard(ev.target.checked)} />
                  <span>
                    אני מאשר/ת לשמור את הכרטיס ולחייב אותו בכל חודש עד {data.amount_label}. אפשר לבטל בכל עת מעמוד זה.
                  </span>
                </label>
              ) : null}
              {formError ? <p style={styles.formErr}>{formError}</p> : null}
              <button type="submit" style={styles.ctaBtn} disabled={saving || !acceptedTerms}>
                {saving ? 'פותח…' : 'תשלום בכרטיס אשראי'}
              </button>
            </form>
          ) : showPayForm ? (
            <form onSubmit={(e) => void continueToPay(e)} style={styles.form}>
              <label style={styles.checkLabel}>
                <input
                  type="checkbox"
                  checked={wantReceipt}
                  onChange={(ev) => setWantReceipt(ev.target.checked)}
                />
                שלחו לי חשבונית רשמית במייל (Grow)
              </label>
              {wantReceipt ? (
                <label style={styles.fieldLabel}>
                  מייל
                  <input
                    type="email"
                    value={email}
                    onChange={(ev) => setEmail(ev.target.value)}
                    style={styles.input}
                    placeholder="name@example.com"
                    dir="ltr"
                    autoComplete="email"
                  />
                </label>
              ) : null}
              <label style={styles.fieldLabel}>
                טלפון
                <input
                  type="tel"
                  value={phone}
                  onChange={(ev) => setPhone(ev.target.value)}
                  style={styles.input}
                  placeholder="05xxxxxxxx"
                  dir="ltr"
                  autoComplete="tel"
                />
              </label>
              <label style={styles.checkLabel}>
                <input
                  type="checkbox"
                  checked={acceptedTerms}
                  onChange={(ev) => setAcceptedTerms(ev.target.checked)}
                  required
                />
                <span>
                  קראתי ואני מאשר/ת את{' '}
                  <Link
                    href="/terms"
                    target="_blank"
                    rel="noopener noreferrer"
                    style={styles.inlineLink}
                  >
                    התקנון
                  </Link>{' '}
                  ואת{' '}
                  <Link
                    href="/privacy"
                    target="_blank"
                    rel="noopener noreferrer"
                    style={styles.inlineLink}
                  >
                    מדיניות הפרטיות
                  </Link>
                </span>
              </label>

              {formError ? <p style={styles.formErr}>{formError}</p> : null}

              <button
                type="submit"
                style={styles.ctaBtn}
                disabled={saving || !acceptedTerms}
              >
                {saving ? 'שומר…' : 'לתשלום מאובטח'}
              </button>

              <p style={styles.legalLinks}>
                <Link href="/contact" style={styles.inlineLink}>
                  יצירת קשר
                </Link>
              </p>
            </form>
          ) : data.status !== 'paid' && !options?.bank ? (
            <p style={styles.sub}>אין אפשרות תשלום פעילה לחיוב זה.</p>
          ) : null}
        </div>
      </div>
    </main>
  )
}

const styles: Record<string, CSSProperties> = {
  shell: {
    minHeight: '100vh',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    padding: 20,
    background:
      'radial-gradient(1200px 560px at 85% -12%, rgba(0,122,255,0.28), transparent 55%), linear-gradient(165deg, #0B64D9 0%, #007AFF 40%, #e8eef7 40%, #f8fafc 100%)',
    fontFamily: 'var(--font-heebo), Heebo, Arial, sans-serif',
  },
  card: {
    width: '100%',
    maxWidth: 420,
    borderRadius: 22,
    overflow: 'hidden',
    background: '#fff',
    boxShadow: '0 18px 50px rgba(0, 80, 180, 0.2)',
  },
  heroBand: {
    padding: '28px 24px 22px',
    textAlign: 'center',
    background: 'linear-gradient(150deg, #0B64D9 0%, #007AFF 100%)',
    color: '#f8fafc',
  },
  body: {
    padding: '20px 22px 24px',
  },
  logo: {
    width: 56,
    height: 56,
    objectFit: 'contain',
    marginBottom: 12,
    borderRadius: 14,
    background: '#fff',
  },
  logoFallback: {
    width: 56,
    height: 56,
    borderRadius: 14,
    margin: '0 auto 12px',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    background: 'rgba(255,255,255,0.12)',
    color: '#fff',
    fontWeight: 800,
    fontSize: 22,
  },
  brandMark: {
    margin: '0 0 8px',
    fontSize: 14,
    fontWeight: 700,
    color: '#007AFF',
    textAlign: 'center',
  },
  brand: {
    margin: '0 0 8px',
    fontSize: 14,
    fontWeight: 700,
    letterSpacing: '0.02em',
    opacity: 0.9,
  },
  heroTitle: {
    margin: '0 0 10px',
    fontSize: 24,
    fontWeight: 700,
    lineHeight: 1.3,
  },
  title: {
    margin: '0 0 12px',
    fontSize: 24,
    color: '#0f172a',
    textAlign: 'center',
  },
  amount: {
    margin: '0 0 8px',
    fontSize: 40,
    fontWeight: 800,
    letterSpacing: '-0.02em',
  },
  meta: {
    margin: 0,
    fontSize: 14,
    opacity: 0.8,
  },
  metaDark: {
    margin: '6px 0 0',
    fontSize: 14,
    color: '#475569',
  },
  sub: {
    margin: '0 0 14px',
    fontSize: 15,
    color: '#64748b',
    lineHeight: 1.55,
    textAlign: 'center',
  },
  paidBox: {
    textAlign: 'center',
    padding: '8px 0 4px',
  },
  paidTitle: {
    margin: 0,
    color: '#15803d',
    fontWeight: 700,
    fontSize: 17,
  },
  bankBox: {
    padding: '14px 16px',
    marginBottom: 16,
    borderRadius: 12,
    border: '1px solid #cbd5e1',
    background: '#f8fafc',
  },
  bankTitle: { margin: 0, fontSize: 15, fontWeight: 700, color: '#0f172a' },
  form: {
    textAlign: 'right',
    display: 'flex',
    flexDirection: 'column',
    gap: 12,
  },
  checkLabel: {
    display: 'flex',
    alignItems: 'flex-start',
    gap: 8,
    fontSize: 14,
    color: '#0f172a',
    fontWeight: 600,
    lineHeight: 1.4,
  },
  fieldLabel: {
    display: 'flex',
    flexDirection: 'column',
    gap: 6,
    fontSize: 13,
    color: '#475569',
    fontWeight: 600,
  },
  input: {
    padding: '12px 14px',
    borderRadius: 12,
    border: '1px solid #cbd5e1',
    fontSize: 16,
    fontFamily: 'inherit',
    background: '#f8fafc',
  },
  formErr: {
    margin: 0,
    color: '#b91c1c',
    fontSize: 13,
    textAlign: 'center',
  },
  inlineLink: {
    color: '#007AFF',
    fontWeight: 700,
    textDecoration: 'underline',
  },
  legalLinks: {
    margin: '4px 0 0',
    fontSize: 13,
    textAlign: 'center',
    color: '#64748b',
  },
  ctaBtn: {
    display: 'block',
    width: '100%',
    padding: '15px 28px',
    background: '#007AFF',
    color: '#fff',
    borderRadius: 14,
    fontWeight: 700,
    fontSize: 17,
    border: 'none',
    cursor: 'pointer',
    marginTop: 4,
  },
}
