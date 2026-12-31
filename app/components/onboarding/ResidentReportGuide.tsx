'use client'

import { isPasswordPromptQueued, PASSWORD_PROMPT_EVENT } from '@/lib/account/login-link'
import { MARKETING_WA_DEMO_PHONE_DEFAULT } from '@/lib/marketing/marketing-copy'
import { useEffect, useId, useRef, useState } from 'react'
import { tx } from '@/lib/i18n/runtime'
import Link from 'next/link'
import { GUIDE_SCENES } from './GuideIllustrations'
import s from './guide.module.css'

const STEPS = [
  { title: 'מעתיקים את קישור הדיווח', body: 'לכל בניין יש קישור משלו. הדיירים מדווחים דרכו בלי להוריד אפליקציה.', bg: '#EFF6FF' },
  { title: 'שולחים לקבוצת הדיירים', body: 'שלחו את הקישור לקבוצת הוואטסאפ של הבניין והצמידו את ההודעה, כדי שכולם ימצאו אותה.', bg: '#F0FDFA' },
  { title: 'תולים QR בלובי', body: 'הדפיסו את הקוד ותלו אותו בלובי. הדייר סורק, כותב מה קרה ושולח.', bg: '#EEF2FF' },
  { title: 'דיווח גם בוואטסאפ', body: 'רוצים שדיירים יפתחו תקלה בהודעת וואטסאפ? שלחו לנו הודעה ונחבר את המספר.', bg: '#F0FDFA' },
] as const

export function residentReportShareText(reportLink: string, buildingName?: string) {
  const place = buildingName?.trim()
  const intro = tx(place ? `שלום, לדיווח תקלה בבניין ${place}:` : 'שלום, לדיווח תקלה:')
  return `${intro}\n${reportLink}\n${tx('אפשר גם לסרוק את הקוד בלובי.')}`
}

export function connectWhatsAppHref(companyName?: string) {
  const who = companyName?.trim()
  const text = tx(
    who
      ? `שלום, פתחתי חשבון ב-BINO עבור ${who} ואשמח לחבר מספר וואטסאפ לדיירים.`
      : 'שלום, פתחתי חשבון ב-BINO ואשמח לחבר מספר וואטסאפ לדיירים.'
  )
  return `https://wa.me/${MARKETING_WA_DEMO_PHONE_DEFAULT}?text=${encodeURIComponent(text)}`
}

export function shareReportHref(reportLink: string, buildingName?: string) {
  return `https://wa.me/?text=${encodeURIComponent(residentReportShareText(reportLink, buildingName))}`
}


const seenKey = (scope?: string) => `bino:resident-guide-seen:${scope || 'default'}`

/** Whether this browser already closed the guide. */
export function wasResidentGuideSeen(scope?: string): boolean {
  try {
    return window.localStorage.getItem(seenKey(scope)) === '1'
  } catch {
    return false
  }
}

export function ResidentReportGuide({
  reportLink,
  buildingName,
  companyName,
  scope,
  onClose,
}: {
  reportLink?: string
  buildingName?: string
  companyName?: string
  scope?: string
  onClose: () => void
}) {
  const ref = useRef<HTMLDialogElement>(null)
  const titleId = useId()
  const [step, setStep] = useState(0)
  const [copied, setCopied] = useState(false)
  const last = step === STEPS.length - 1
  const current = STEPS[step]
  const Scene = GUIDE_SCENES[step]

  useEffect(() => {
    const dialog = ref.current
    const open = () => {
      if (dialog && !dialog.open) dialog.showModal()
    }
    // Let the first-login password prompt finish before the guide appears.
    if (isPasswordPromptQueued()) window.addEventListener(PASSWORD_PROMPT_EVENT, open, { once: true })
    else open()
    return () => {
      window.removeEventListener(PASSWORD_PROMPT_EVENT, open)
      dialog?.close()
    }
  }, [])

  const close = () => {
    try {
      window.localStorage.setItem(seenKey(scope), '1')
    } catch { /* private mode */ }
    onClose()
  }
  const go = (delta: number) => setStep((n) => Math.min(STEPS.length - 1, Math.max(0, n + delta)))

  const copy = async () => {
    if (!reportLink) return
    try {
      await navigator.clipboard.writeText(reportLink)
      setCopied(true)
    } catch { /* the QR page remains available on step 3 */ }
  }

  const qrLink = (label: string) => (
    <Link href="/qr" className={s.action} onClick={close}>{label}</Link>
  )
  const actions = [
    reportLink ? (
      <button type="button" className={s.action} onClick={() => void copy()}>{copied ? 'הקישור הועתק ✓' : 'העתקת הקישור'}</button>
    ) : qrLink('לקישור הדיווח'),
    reportLink ? (
      <a href={shareReportHref(reportLink, buildingName)} target="_blank" rel="noreferrer" className={s.action}>שליחה לקבוצת וואטסאפ</a>
    ) : qrLink('לקישור הדיווח'),
    qrLink('הדפסה או הורדה של QR'),
    <a key="wa" href={connectWhatsAppHref(companyName)} target="_blank" rel="noreferrer" className={s.action}>חיבור מספר וואטסאפ</a>,
  ]

  return (
    <dialog
      ref={ref}
      dir="rtl"
      className={s.dialog}
      aria-labelledby={titleId}
      onCancel={(e) => { e.preventDefault(); close() }}
      onKeyDown={(e) => {
        if (e.key === 'ArrowLeft') go(1)
        if (e.key === 'ArrowRight') go(-1)
      }}
    >
      <div className={s.card}>
        <button type="button" className={s.close} aria-label="סגירת המדריך" onClick={close}>
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round"><path d="M6 6l12 12M18 6 6 18" /></svg>
        </button>
        <div className={s.stage} style={{ background: current.bg }}>
          <div key={step} className={s.scene}><Scene /></div>
        </div>
        <div aria-live="polite">
        <div key={step} className={s.content}>
          <p className={s.kicker}>איך הדיירים מדווחים · {step + 1} מתוך {STEPS.length}</p>
          <h2 id={titleId} className={s.title}>{current.title}</h2>
          <p className={s.body}>{current.body}</p>
          {actions[step]}
        </div>
        </div>
        <div className={s.footer}>
          <button type="button" className={s.arrow} aria-label="השלב הקודם" disabled={step === 0} onClick={() => go(-1)}>
            <Arrow flip />
          </button>
          <div className={s.dots}>
            {STEPS.map((item, i) => (
              <button
                key={item.title}
                type="button"
                className={s.dot}
                aria-label={`שלב ${i + 1}: ${item.title}`}
                aria-current={i === step ? 'step' : undefined}
                onClick={() => setStep(i)}
              />
            ))}
          </div>
          <button
            type="button"
            className={last ? s.done : `${s.arrow} ${s.next}`}
            aria-label={last ? 'סיום' : 'השלב הבא'}
            onClick={() => (last ? close() : go(1))}
          >
            {last ? 'סיום' : <Arrow />}
          </button>
        </div>
      </div>
    </dialog>
  )
}

function Arrow({ flip }: { flip?: boolean }) {
  return (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" style={flip ? { transform: 'scaleX(-1)' } : undefined} aria-hidden>
      <path d="M19 12H5m6-6-6 6 6 6" />
    </svg>
  )
}
