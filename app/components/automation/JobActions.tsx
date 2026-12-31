'use client'
import { PageLanguageBar } from '@/app/components/LanguageSwitcher'

import { useState, type CSSProperties, type ReactNode } from 'react'

export const job: Record<string, CSSProperties> = {
  shell: {
    minHeight: '100vh',
    display: 'flex',
    alignItems: 'flex-start',
    justifyContent: 'center',
    padding: '32px 16px',
    background: 'linear-gradient(165deg, #0B64D9 0%, #007AFF 30%, #e8eef7 30%, #f8fafc 100%)',
    fontFamily: 'var(--font-heebo), Heebo, Arial, sans-serif',
  },
  card: { width: '100%', maxWidth: 440, borderRadius: 20, background: '#fff', boxShadow: '0 18px 50px rgba(0, 80, 180, 0.2)', padding: 22, display: 'flex', flexDirection: 'column', gap: 14, color: '#0f172a' },
  brand: { margin: 0, fontSize: 14, fontWeight: 700, color: '#007AFF' },
  title: { margin: 0, fontSize: 20, fontWeight: 700 },
  text: { margin: 0, fontSize: 15, lineHeight: 1.55, color: '#334155', whiteSpace: 'pre-line' },
  muted: { margin: 0, fontSize: 13, color: '#64748b' },
  stack: { display: 'flex', flexDirection: 'column', gap: 10 },
  row: { display: 'flex', flexWrap: 'wrap', gap: 8 },
  section: { display: 'flex', flexDirection: 'column', gap: 10, paddingTop: 14, borderTop: '1px solid #e2e8f0' },
  heading: { margin: 0, fontSize: 15, fontWeight: 700 },
  primary: { minHeight: 44, padding: '10px 16px', borderRadius: 12, border: 0, background: '#007AFF', color: '#fff', fontSize: 15, fontWeight: 600, fontFamily: 'inherit', cursor: 'pointer' },
  secondary: { minHeight: 44, padding: '10px 16px', borderRadius: 12, border: '1px solid #cbd5e1', background: '#fff', color: '#0f172a', fontSize: 15, fontWeight: 600, fontFamily: 'inherit', cursor: 'pointer' },
  link: { background: 'none', border: 0, padding: 4, color: '#64748b', fontSize: 13, textDecoration: 'underline', fontFamily: 'inherit', cursor: 'pointer' },
  input: { width: '100%', boxSizing: 'border-box', minHeight: 44, padding: '8px 12px', borderRadius: 10, border: '1px solid #cbd5e1', fontSize: 16, fontFamily: 'inherit', background: '#fff', color: '#0f172a' },
  error: { margin: 0, fontSize: 14, color: '#b91c1c' },
  ok: { margin: 0, fontSize: 14, color: '#15803d' },
}

export function PublicShell({ children }: { children: ReactNode }) {
  return (
    <main dir="rtl" style={job.shell}>
      <div style={job.card}>
<PageLanguageBar center />
        <p style={job.brand}>Bino</p>
        {children}
      </div>
    </main>
  )
}

export const QUOTE_STATUS: Record<string, string> = { pending: 'ממתינה לאישור', approved: 'אושרה', rejected: 'נדחתה' }

export function QuoteForm({ busy, onSubmit }: { busy: boolean; onSubmit: (amount: number, description: string) => Promise<boolean> }) {
  const [amount, setAmount] = useState('')
  const [description, setDescription] = useState('')
  return (
    <form
      style={job.stack}
      onSubmit={(e) => {
        e.preventDefault()
        void onSubmit(Number(amount), description.trim()).then((ok) => {
          if (ok) {
            setAmount('')
            setDescription('')
          }
        })
      }}
    >
      <input style={job.input} aria-label="סכום ההצעה בשקלים" placeholder="סכום (₪)" type="number" min="1" step="0.01" inputMode="decimal" required value={amount} onChange={(e) => setAmount(e.target.value)} />
      <textarea style={job.input} aria-label="פירוט ההצעה" placeholder="מה כולל המחיר" rows={2} maxLength={1000} value={description} onChange={(e) => setDescription(e.target.value)} />
      <button type="submit" style={job.secondary} disabled={busy || !(Number(amount) > 0)}>שליחת הצעת מחיר</button>
    </form>
  )
}

export function VisitForm({ busy, onSubmit }: { busy: boolean; onSubmit: (slots: string[]) => Promise<boolean> }) {
  const [slots, setSlots] = useState(['', '', ''])
  const chosen = slots.filter(Boolean)
  return (
    <form
      style={job.stack}
      onSubmit={(e) => {
        e.preventDefault()
        void onSubmit(chosen.map((s) => new Date(s).toISOString())).then((ok) => ok && setSlots(['', '', '']))
      }}
    >
      {slots.map((s, i) => (
        <input key={i} style={job.input} type="datetime-local" aria-label={`מועד ${i + 1}`} value={s} onChange={(e) => setSlots(slots.map((x, j) => (j === i ? e.target.value : x)))} />
      ))}
      <button type="submit" style={job.secondary} disabled={busy || !chosen.length}>שליחת מועדים לדייר</button>
    </form>
  )
}
