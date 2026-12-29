'use client'

import { useEffect } from 'react'

/**
 * Admin magic links return tokens in the URL hash. Local GoTrue (and a Site URL
 * fallback) can land that hash on `/` or `/login` instead of `/auth/magic`.
 * Forward those tokens so the session is persisted and the manager reaches setup.
 */
export function MagicLinkHashCatcher() {
  useEffect(() => {
    if (typeof window === 'undefined') return
    if (window.location.pathname.startsWith('/auth/magic')) return

    const hash = window.location.hash.replace(/^#/, '')
    if (!hash) return

    const params = new URLSearchParams(hash)
    const accessToken = params.get('access_token')
    const refreshToken = params.get('refresh_token')
    if (!accessToken || !refreshToken) return

    const type = params.get('type')
    if (type && type !== 'magiclink' && type !== 'signup') return

    window.location.replace(`/auth/magic?next=/setup${window.location.hash}`)
  }, [])

  return null
}
