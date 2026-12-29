'use client'

import { useEffect, useId, useState, type CSSProperties, type FormEvent } from 'react'
import { Button, theme } from '@/app/components/ui'
import { createClient } from '@/utils/supabase/client'
import {
  MIN_ACCOUNT_PASSWORD_LENGTH,
  passwordUpdateErrorHe,
  validateNewPassword,
} from '@/lib/account/login-link'

/** Lets the signed-in user set or replace their own password. */
export function AccountPasswordPanel({
  onDone,
}: {
  /** Set when shown as the first-login prompt. */
  onDone?: (saved: boolean) => void
} = {}) {
  const titleId = useId()
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [confirm, setConfirm] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [saved, setSaved] = useState(false)

  useEffect(() => {
    void createClient()
      .auth.getSession()
      .then(({ data }) => setEmail(data.session?.user.email ?? ''))
  }, [])

  async function save(e: FormEvent) {
    e.preventDefault()
    setSaved(false)
    const invalid = validateNewPassword(password, confirm)
    setError(invalid ?? '')
    if (invalid) return
    setBusy(true)
    try {
      const { error: updateError } = await createClient().auth.updateUser({ password, data: { password_set: true } })
      if (updateError) {
        setError(passwordUpdateErrorHe(updateError))
        return
      }
      setPassword('')
      setConfirm('')
      setSaved(true)
      onDone?.(true)
    } catch {
      setError(passwordUpdateErrorHe({}))
    } finally {
      setBusy(false)
    }
  }

  return (
    <form onSubmit={(e) => void save(e)} style={onDone ? styles.prompt : styles.card} aria-labelledby={titleId}>
      <div>
        <h2 id={titleId} style={onDone ? { ...styles.title, fontSize: 20 } : styles.title}>
          {onDone ? 'בחרו סיסמה לחשבון' : 'סיסמת כניסה'}
        </h2>
        <p style={styles.hint}>
          {email ? (
            <>
              מחוברים בתור <bdi dir="ltr">{email}</bdi>.{' '}
            </>
          ) : null}
          קבעו סיסמה כדי להיכנס בפעם הבאה בלי לחכות למייל.
          {onDone ? null : ' אם כבר יש לכם סיסמה, היא תוחלף.'}
        </p>
      </div>
      <input type="email" name="username" autoComplete="username" value={email} readOnly hidden />
      <label style={styles.field}>
        סיסמה חדשה
        <input
          type="password"
          name="new-password"
          autoComplete="new-password"
          placeholder={`לפחות ${MIN_ACCOUNT_PASSWORD_LENGTH} תווים`}
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          disabled={busy}
          style={styles.input}
        />
      </label>
      <label style={styles.field}>
        אימות סיסמה
        <input
          type="password"
          name="confirm-password"
          autoComplete="new-password"
          value={confirm}
          onChange={(e) => setConfirm(e.target.value)}
          disabled={busy}
          style={styles.input}
        />
      </label>
      {error ? (
        <p role="alert" style={{ margin: 0, fontSize: 13, color: theme.colors.error }}>
          {error}
        </p>
      ) : null}
      {saved ? (
        <p role="status" style={{ margin: 0, fontSize: 14, fontWeight: 600, color: theme.colors.success }}>
          הסיסמה נשמרה. מעכשיו אפשר להיכנס איתה.
        </p>
      ) : null}
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10 }}>
        <Button type="submit" variant="primary" loading={busy} disabled={busy}>
          שמירת סיסמה
        </Button>
        {onDone ? (
          <Button type="button" variant="ghost" disabled={busy} onClick={() => onDone(false)}>
            אחר כך
          </Button>
        ) : null}
      </div>
    </form>
  )
}

const styles: Record<string, CSSProperties> = {
  card: {
    display: 'flex',
    flexDirection: 'column',
    gap: 14,
    maxWidth: 480,
    padding: '18px',
    border: `1px solid ${theme.colors.border}`,
    borderRadius: theme.radius.md,
    background: theme.colors.surfaceElevated,
  },
  prompt: { display: 'flex', flexDirection: 'column', gap: 14, padding: 24 },
  title: { margin: '0 0 6px', fontSize: 16, fontWeight: 700, color: theme.colors.textPrimary },
  hint: { margin: 0, fontSize: 13, lineHeight: 1.55, color: theme.colors.textMuted },
  field: { display: 'flex', flexDirection: 'column', gap: 6, fontSize: 13, fontWeight: 650 },
  input: {
    minHeight: 44,
    borderRadius: 12,
    border: `1px solid ${theme.colors.border}`,
    padding: '0 12px',
    font: 'inherit',
    fontSize: 16,
    background: theme.colors.surface,
    color: theme.colors.textPrimary,
  },
}
