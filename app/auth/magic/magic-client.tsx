'use client'

import { useEffect, useState } from 'react'
import { useRouter, useSearchParams } from 'next/navigation'
import { createClient } from '@/utils/supabase/client'

function sanitizeNext(raw: string | null): string {
  if (!raw) return '/setup'
  if (!raw.startsWith('/') || raw.startsWith('//')) return '/setup'
  return raw
}

export function MagicLinkClient() {
  const router = useRouter()
  const searchParams = useSearchParams()
  const next = sanitizeNext(searchParams.get('next'))
  const [error, setError] = useState('')

  useEffect(() => {
    const supabase = createClient()
    let cancelled = false

    async function finish() {
      const hash = typeof window !== 'undefined' ? window.location.hash.replace(/^#/, '') : ''
      const hashParams = new URLSearchParams(hash)
      const access_token = hashParams.get('access_token')
      const refresh_token = hashParams.get('refresh_token')

      if (access_token && refresh_token) {
        const { error: sessionError } = await supabase.auth.setSession({
          access_token,
          refresh_token,
        })
        if (sessionError) {
          if (!cancelled) setError('הקישור פג או שכבר נוצל. בקשו קישור חדש.')
          return
        }
      } else {
        const { data } = await supabase.auth.getSession()
        if (!data.session) {
          if (!cancelled) setError('לא הצלחנו להשלים את הכניסה. בקשו קישור חדש.')
          return
        }
      }

      if (!cancelled) {
        router.replace(next)
        router.refresh()
      }
    }

    void finish()
    return () => {
      cancelled = true
    }
  }, [next, router])

  return (
    <main dir="rtl" style={{ padding: 32, fontFamily: 'inherit' }}>
      <p>{error || 'מכניסים אתכם…'}</p>
    </main>
  )
}
