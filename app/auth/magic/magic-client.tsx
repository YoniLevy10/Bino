'use client'
import { navigateAfterSignIn } from '@/lib/i18n/client-locale'

import { useEffect, useState } from 'react'
import Link from 'next/link'
import { useRouter, useSearchParams } from 'next/navigation'
import { createClient } from '@/utils/supabase/client'
import { queuePasswordPrompt, safeNextPath } from '@/lib/account/login-link'
import { clearTenantBrowserCaches } from '@/lib/tenant/tenant-browser-cache'
import { LanguageSwitcher } from '@/app/components/LanguageSwitcher'

const EXPIRED = 'הקישור פג או שכבר נוצל. בקשו קישור חדש.'

export function MagicLinkClient() {
  const router = useRouter()
  const searchParams = useSearchParams()
  const next = safeNextPath(searchParams.get('next'), '/setup')
  const [error, setError] = useState('')
  const [tokenHash, setTokenHash] = useState('')
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    const supabase = createClient()
    let cancelled = false

    async function finish() {
      const hash = typeof window !== 'undefined' ? window.location.hash.replace(/^#/, '') : ''
      const hashParams = new URLSearchParams(hash)
      const access_token = hashParams.get('access_token')
      const refresh_token = hashParams.get('refresh_token')
      const pending = hashParams.get('token_hash')

      // Wait for a click so mail scanners cannot use up the one-time token.
      if (pending) {
        setTokenHash(pending)
        return
      }

      if (access_token && refresh_token) {
        const { data: signedIn, error: sessionError } = await supabase.auth.setSession({
          access_token,
          refresh_token,
        })
        if (sessionError) {
          if (!cancelled) setError(EXPIRED)
          return
        }
        queuePasswordPrompt(signedIn.user?.user_metadata)
      } else {
        const { data } = await supabase.auth.getSession()
        if (!data.session) {
          if (!cancelled) setError('לא הצלחנו להשלים את הכניסה. בקשו קישור חדש.')
          return
        }
      }

      if (!cancelled) {
        navigateAfterSignIn(router, next)
      }
    }

    void finish()
    return () => {
      cancelled = true
    }
  }, [next, router])

  async function confirm() {
    setBusy(true)
    const supabase = createClient()
    const { data: signedIn, error: otpError } = await supabase.auth.verifyOtp({ token_hash: tokenHash, type: 'email' })
    window.history.replaceState(null, '', window.location.pathname + window.location.search)
    setTokenHash('')
    if (otpError) {
      setError(EXPIRED)
      return
    }
    clearTenantBrowserCaches()
    queuePasswordPrompt(signedIn.user?.user_metadata)
    window.location.replace(next)
  }

  return (
    <main style={{ padding: 32, fontFamily: 'inherit', textAlign: 'center', marginTop: '15vh' }}>
      <div style={{ display: 'flex', justifyContent: 'center', marginBottom: 16 }}>
        <LanguageSwitcher compact />
      </div>
      {tokenHash ? (
        <>
          <h1 style={{ fontSize: 24, margin: '0 0 20px' }}>כניסה ל-BINO</h1>
          <button
            type="button"
            onClick={() => void confirm()}
            disabled={busy}
            style={{
              minHeight: 50,
              padding: '0 32px',
              border: 0,
              borderRadius: 14,
              background: '#2563EB',
              color: '#fff',
              font: 'inherit',
              fontWeight: 700,
              cursor: 'pointer',
            }}
          >
            {busy ? 'מכניסים אתכם…' : 'כניסה לחשבון'}
          </button>
        </>
      ) : (
        <>
          <p>{error || 'מכניסים אתכם…'}</p>
          {error ? (
            <Link href="/login" style={{ color: '#2563EB', fontWeight: 600 }}>
              חזרה למסך הכניסה
            </Link>
          ) : null}
        </>
      )}
    </main>
  )
}
