'use client'

/**
 * App Store 5.1.1(v) — in-app «מחק חשבון» that calls /api/account/delete.
 */
import { useState } from 'react'
import { tx } from '@/lib/i18n/runtime'
import { useRouter } from 'next/navigation'
import { Button, theme } from '@/app/components/ui'
import { LoadingButton } from '@/app/components/LoadingButton'
import { createClient } from '@/utils/supabase/client'
import { fetchWithTimeout, MUTATION_FETCH_TIMEOUT_MS } from '@/lib/shared/fetch-with-timeout'
import { clearTenantBrowserCaches } from '@/lib/tenant/tenant-browser-cache'
import { unsubscribeManagerPushBestEffort } from '@/lib/manager-push-client'
import { DELETE_ACCOUNT_CONFIRM_PHRASE } from '@/lib/account/delete-account'
import { toast } from '@/lib/errors/error-handler'

export function AccountDeletionPanel() {
  const router = useRouter()
  const [open, setOpen] = useState(false)
  const [phrase, setPhrase] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  // The server checks the canonical Hebrew phrase; the user types it in their own language.
  const expected = tx(DELETE_ACCOUNT_CONFIRM_PHRASE)
  const matches = [expected, DELETE_ACCOUNT_CONFIRM_PHRASE].some((p) => p.toLowerCase() === phrase.trim().toLowerCase())

  async function runDelete() {
    setError('')
    if (!matches) {
      setError(`הקלידו בדיוק: ${expected}`)
      return
    }
    setBusy(true)
    try {
      const supabase = createClient()
      const { data: sessionData } = await supabase.auth.getSession()
      const session = sessionData.session
      const identities = session?.user?.identities ?? []
      const hasApple = identities.some((i) => (i.provider || '').toLowerCase() === 'apple')
      const appleRefresh =
        hasApple && typeof session?.provider_refresh_token === 'string'
          ? session.provider_refresh_token
          : undefined

      const res = await fetchWithTimeout(
        '/api/account/delete',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            confirm_phrase: DELETE_ACCOUNT_CONFIRM_PHRASE,
            ...(appleRefresh ? { apple_refresh_token: appleRefresh } : {}),
          }),
        },
        MUTATION_FETCH_TIMEOUT_MS
      )
      const json = (await res.json().catch(() => ({}))) as {
        error?: string
        ok?: boolean
      }
      if (!res.ok) {
        throw new Error(json.error || 'מחיקת החשבון נכשלה')
      }

      await unsubscribeManagerPushBestEffort()
      await supabase.auth.signOut()
      clearTenantBrowserCaches()
      toast.success('החשבון נמחק')
      router.replace('/login')
      router.refresh()
    } catch (e) {
      const msg = e instanceof Error ? e.message : 'מחיקת החשבון נכשלה'
      setError(msg)
      toast.error(msg)
      setBusy(false)
    }
  }

  return (
    <div
      style={{
        border: `1px solid ${theme.colors.border}`,
        borderRadius: theme.radius.md,
        padding: '16px 18px',
        background: theme.colors.surfaceElevated,
      }}
    >
      <div style={{ fontWeight: 700, fontSize: 15, marginBottom: 6, color: theme.colors.textPrimary }}>
        מחק חשבון
      </div>
      <p style={{ margin: '0 0 12px', fontSize: 13, color: theme.colors.textMuted, lineHeight: 1.55 }}>
        מחיקה סופית של חשבון ההתחברות שלכם (כולל ביטול קישור Sign in with Apple אם קיים). נתוני הבניין
        והארגון נשארים לצוות שנותר — רק המשתמש שלכם מוסר.
      </p>

      {!open ? (
        <Button
          type="button"
          variant="secondary"
          onClick={() => {
            setOpen(true)
            setError('')
            setPhrase('')
          }}
          style={{ borderColor: theme.colors.error, color: theme.colors.error }}
        >
          מחק חשבון
        </Button>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <label style={{ display: 'flex', flexDirection: 'column', gap: 8, fontSize: 13, fontWeight: 650 }}>
            <span>
              לאישור הקלידו <bdi translate="no">{expected}</bdi>
            </span>
            <input
              type="text"
              value={phrase}
              onChange={(e) => setPhrase(e.target.value)}
              disabled={busy}
              autoComplete="off"
              placeholder={expected}
              style={{
                minHeight: 44,
                borderRadius: 12,
                border: `1px solid ${theme.colors.border}`,
                padding: '0 12px',
                font: 'inherit',
                background: theme.colors.surface,
              }}
            />
          </label>
          {error ? (
            <p role="alert" style={{ margin: 0, color: theme.colors.error, fontSize: 13 }}>
              {error}
            </p>
          ) : null}
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10 }}>
            <LoadingButton
              type="button"
              loading={busy}
              loadingText="מוחק…"
              onClick={() => void runDelete()}
              style={{ background: theme.colors.error, borderColor: theme.colors.error, color: '#fff' }}
            >
              אישור מחיקה סופית
            </LoadingButton>
            <Button
              type="button"
              variant="secondary"
              disabled={busy}
              onClick={() => {
                setOpen(false)
                setPhrase('')
                setError('')
              }}
            >
              ביטול
            </Button>
          </div>
        </div>
      )}
    </div>
  )
}
