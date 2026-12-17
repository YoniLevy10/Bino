import { describe, expect, it } from 'vitest'
import { googleOAuthRedirect, isAllowedOAuthURL, isBinoIosShell, oauthRedirect } from '@/lib/native-shell'

describe('native iOS shell oauth', () => {
  it('keeps the browser on the https callback', () => {
    expect(oauthRedirect('/dashboard', 'https://bino.casa', false)).toEqual({
      redirectTo: 'https://bino.casa/auth/callback?next=%2Fdashboard',
      skipBrowserRedirect: false,
    })
    expect(googleOAuthRedirect('/dashboard', 'https://bino.casa', false).skipBrowserRedirect).toBe(false)
  })

  it('uses the app URL scheme inside the iOS shell', () => {
    expect(oauthRedirect('/calendar?gcal=1', 'https://bino.casa/', true)).toEqual({
      redirectTo: 'bino://auth/callback?next=%2Fcalendar%3Fgcal%3D1',
      skipBrowserRedirect: true,
    })
  })

  it('rejects off-site next paths', () => {
    expect(oauthRedirect('https://evil.example', 'https://bino.casa', false).redirectTo).toBe(
      'https://bino.casa/auth/callback?next=%2Fdashboard',
    )
  })

  it('allows Google, Apple, and Supabase authorize URLs', () => {
    expect(isAllowedOAuthURL('https://abc.supabase.co/auth/v1/authorize?provider=google')).toBe(true)
    expect(isAllowedOAuthURL('https://abc.supabase.co/auth/v1/authorize?provider=apple')).toBe(true)
    expect(isAllowedOAuthURL('https://accounts.google.com/o/oauth2/v2/auth')).toBe(true)
    expect(isAllowedOAuthURL('https://appleid.apple.com/auth/authorize')).toBe(true)
    expect(isAllowedOAuthURL('https://bino.casa/login')).toBe(false)
    expect(isAllowedOAuthURL('http://abc.supabase.co/auth/v1/authorize')).toBe(false)
    expect(isAllowedOAuthURL('not a url')).toBe(false)
  })

  it('is not the shell under vitest', () => {
    expect(isBinoIosShell()).toBe(false)
  })
})
