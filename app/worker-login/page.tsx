'use client'

import type { CSSProperties } from 'react'
import { LanguageSwitcher } from '@/app/components/LanguageSwitcher'

export default function WorkerLoginPage() {
  return (
    <div style={styles.page}>
      <div style={styles.card}>
        <div style={{ display: 'flex', justifyContent: 'flex-end', marginBottom: 12 }}>
          <LanguageSwitcher compact />
        </div>
        <h1 style={styles.title}>עובדי שטח (קישור)</h1>
        <p style={styles.subtitle}>שולחים לכם SMS עם קישור אישי — מכאן רואים תקלות, מעדכנים סטטוס ושולחים הודעות.</p>
        <p style={styles.note}>
          הכניסה מתבצעת דרך <strong>קישור אישי</strong> (WhatsApp / SMS) מהמשרד. אחרי פתיחה ראשונה — שמרו את הדף במסך הבית.
        </p>
        <p style={styles.noteMuted}>
          כניסה באימייל בלבד אינה פעילה מטעמי אבטחה.
        </p>
      </div>
    </div>
  )
}

const styles: Record<string, CSSProperties> = {
  page: {
    minHeight: '100vh',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    background: '#F8FAFC',
    padding: '24px',
    direction: 'inherit',
    fontFamily: "'Inter', 'Segoe UI', Arial, sans-serif",
  },
  card: {
    background: '#FFFFFF',
    borderRadius: '16px',
    border: '1px solid #E2E8F0',
    padding: '40px 36px',
    width: '100%',
    maxWidth: '420px',
    boxShadow: '0 4px 24px rgba(0,0,0,0.06)',
  },
  title: {
    fontSize: '24px',
    fontWeight: 700,
    color: '#0F172A',
    margin: '0 0 16px 0',
    textAlign: 'center',
  },
  subtitle: {
    fontSize: '15px',
    color: '#334155',
    textAlign: 'center',
    margin: '0 0 20px 0',
    lineHeight: 1.65,
  },
  note: {
    fontSize: '14px',
    color: '#64748B',
    textAlign: 'center',
    margin: '0 0 12px 0',
    lineHeight: 1.6,
  },
  noteMuted: {
    fontSize: '13px',
    color: '#94A3B8',
    textAlign: 'center',
    margin: 0,
    lineHeight: 1.5,
  },
}
