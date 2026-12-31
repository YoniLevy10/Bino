'use client'
import { uiIntlLocale } from '@/lib/i18n/runtime'

import { useCallback, useEffect, useState, type FormEvent } from 'react'
import Link from 'next/link'
import { fetchWithTimeout, MUTATION_FETCH_TIMEOUT_MS } from '@/lib/shared/fetch-with-timeout'
import styles from './onboarding.module.css'
import { LanguageSwitcher } from '@/app/components/LanguageSwitcher'

type DocRow = {
  id: string
  doc_type: string
  storage_path: string
  created_at: string
}

type Payload = {
  activationStatus: string
  activationNotes: string | null
  signupIntent: string | null
  activatedAt: string | null
  documents: DocRow[]
  error?: string
}

const DOC_LABELS: Record<string, string> = {
  company_registration: 'רישום חברה / עוסק',
  id_card: 'תעודה מזהה',
  contract: 'הסכם / ייפוי כוח',
  other: 'אחר',
}

const STATUS_COPY: Record<string, { title: string; body: string }> = {
  pending: {
    title: 'ממתינים לאימות',
    body: 'העלו מסמכים לזיהוי. לאחר בדיקה ידנית נפתח את החשבון ונשלח עדכון במייל.',
  },
  needs_info: {
    title: 'נדרש מידע נוסף',
    body: 'בדקו את ההערות למטה והעלו מסמכים מעודכנים.',
  },
  rejected: {
    title: 'הבקשה נדחתה',
    body: 'לפרטים נוספים פנו אלינו דרך יצירת קשר.',
  },
  active: {
    title: 'החשבון פעיל',
    body: 'אפשר להמשיך ללוח הבקרה.',
  },
}

export function OnboardingClient() {
  const [data, setData] = useState<Payload | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [uploading, setUploading] = useState(false)
  const [docType, setDocType] = useState('company_registration')
  const [file, setFile] = useState<File | null>(null)

  const load = useCallback(async () => {
    setLoading(true)
    setError('')
    try {
      const res = await fetchWithTimeout('/api/onboarding/documents')
      const json = (await res.json()) as Payload
      if (!res.ok) throw new Error(json.error || 'טעינה נכשלה')
      setData(json)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'שגיאה')
      setData(null)
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void load()
  }, [load])

  async function upload(e: FormEvent) {
    e.preventDefault()
    if (!file) {
      setError('בחרו קובץ להעלאה')
      return
    }
    setUploading(true)
    setError('')
    try {
      const form = new FormData()
      form.set('file', file)
      form.set('doc_type', docType)
      const res = await fetchWithTimeout(
        '/api/onboarding/documents',
        { method: 'POST', body: form },
        MUTATION_FETCH_TIMEOUT_MS
      )
      const json = (await res.json()) as { error?: string }
      if (!res.ok) throw new Error(json.error || 'העלאה נכשלה')
      setFile(null)
      await load()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'שגיאה')
    } finally {
      setUploading(false)
    }
  }

  const status = data?.activationStatus ?? 'pending'
  const copy = STATUS_COPY[status] ?? STATUS_COPY.pending

  return (
    <main className={styles.page}>
      <div className={styles.card}>
        <div style={{ display: 'flex', justifyContent: 'flex-end', marginBottom: 12 }}>
          <LanguageSwitcher compact />
        </div>
        <header className={styles.header}>
          <h1>השלמת הרשמה</h1>
          <p className={styles.statusPill} data-status={status}>
            {copy.title}
          </p>
        </header>
        <p className={styles.body}>{copy.body}</p>
        {data?.activationNotes ? (
          <div className={styles.notes}>
            <strong>הערת הצוות:</strong> {data.activationNotes}
          </div>
        ) : null}

        {status === 'active' ? (
          <Link href="/dashboard" className={styles.primaryLink}>
            מעבר ללוח הבקרה
          </Link>
        ) : (
          <>
            <section className={styles.section}>
              <h2>מסמכים נדרשים</h2>
              <p className={styles.hint}>PDF או תמונה, עד 10MB לקובץ.</p>
              <form className={styles.uploadForm} onSubmit={upload}>
                <label className={styles.field}>
                  <span>סוג מסמך</span>
                  <select
                    value={docType}
                    onChange={(e) => setDocType(e.target.value)}
                    className={styles.select}
                  >
                    {Object.entries(DOC_LABELS).map(([k, label]) => (
                      <option key={k} value={k}>
                        {label}
                      </option>
                    ))}
                  </select>
                </label>
                <label className={styles.field}>
                  <span>קובץ</span>
                  <input
                    type="file"
                    accept="application/pdf,image/jpeg,image/png,image/webp"
                    onChange={(e) => setFile(e.target.files?.[0] ?? null)}
                  />
                </label>
                <button type="submit" className={styles.submit} disabled={uploading}>
                  {uploading ? 'מעלה…' : 'העלאה'}
                </button>
              </form>
            </section>

            <section className={styles.section}>
              <h2>מסמכים שהועלו</h2>
              {loading ? (
                <p>טוען…</p>
              ) : (data?.documents.length ?? 0) === 0 ? (
                <p className={styles.muted}>עדיין לא הועלו מסמכים</p>
              ) : (
                <ul className={styles.docList}>
                  {data?.documents.map((d) => (
                    <li key={d.id}>
                      <span>{DOC_LABELS[d.doc_type] ?? d.doc_type}</span>
                      <time dateTime={d.created_at}>
                        {new Date(d.created_at).toLocaleString(uiIntlLocale())}
                      </time>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          </>
        )}

        {error ? <p className={styles.error}>{error}</p> : null}
        <p className={styles.footer}>
          <Link href="/contact">צריכים עזרה? יצירת קשר</Link>
        </p>
      </div>
    </main>
  )
}