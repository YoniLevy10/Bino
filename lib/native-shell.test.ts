import { describe, expect, it } from 'vitest'
import {
  googleOAuthRedirect,
  isAllowedOAuthURL,
  isBinoIosShell,
  isBinoIosUserAgent,
  isMarketingWebsitePath,
  requestNativeCameraCapture,
  requestNativePushRegistration,
} from '@/lib/native-shell'

describe('native iOS shell oauth', () => {
  it('keeps the browser on the https callback', () => {
    expect(googleOAuthRedirect('/dashboard', 'https://bino.casa', false)).toEqual({
      redirectTo: 'https://bino.casa/auth/callback?next=%2Fdashboard',
      skipBrowserRedirect: false,
    })
  })

  it('uses the app URL scheme inside the iOS shell', () => {
    expect(googleOAuthRedirect('/calendar?gcal=1', 'https://bino.casa/', true)).toEqual({
      redirectTo: 'bino://auth/callback?next=%2Fcalendar%3Fgcal%3D1',
      skipBrowserRedirect: true,
    })
  })

  it('rejects off-site next paths', () => {
    expect(googleOAuthRedirect('https://evil.example', 'https://bino.casa', false).redirectTo).toBe(
      'https://bino.casa/auth/callback?next=%2Fdashboard',
    )
  })

  it('allows Google, Apple, and Supabase authorize URLs', () => {
    expect(isAllowedOAuthURL('https://abc.supabase.co/auth/v1/authorize?provider=google')).toBe(true)
    expect(isAllowedOAuthURL('https://accounts.google.com/o/oauth2/v2/auth')).toBe(true)
    expect(isAllowedOAuthURL('https://appleid.apple.com/auth/authorize')).toBe(true)
    expect(isAllowedOAuthURL('https://bino.casa/login')).toBe(false)
    expect(isAllowedOAuthURL('http://abc.supabase.co/auth/v1/authorize')).toBe(false)
    expect(isAllowedOAuthURL('not a url')).toBe(false)
  })

  it('detects the iOS shell user agent', () => {
    expect(isBinoIosUserAgent('Mozilla/5.0 BinoIOS/1.0')).toBe(true)
    expect(isBinoIosUserAgent('Mozilla/5.0')).toBe(false)
    expect(isBinoIosUserAgent(null)).toBe(false)
  })

  it('treats marketing paths as website-only', () => {
    expect(isMarketingWebsitePath('/')).toBe(true)
    expect(isMarketingWebsitePath('/en')).toBe(true)
    expect(isMarketingWebsitePath('/landing')).toBe(true)
    expect(isMarketingWebsitePath('/login')).toBe(false)
    expect(isMarketingWebsitePath('/dashboard')).toBe(false)
  })

  it('is not the shell under vitest', () => {
    expect(isBinoIosShell()).toBe(false)
  })

  it('treats BinoIOS user agent as the shell in the browser', () => {
    const prevWindow = globalThis.window
    const prevNavigator = globalThis.navigator
    Object.defineProperty(globalThis, 'window', {
      configurable: true,
      writable: true,
      value: {},
    })
    Object.defineProperty(globalThis, 'navigator', {
      configurable: true,
      value: { userAgent: 'Mozilla/5.0 (iPhone) AppleWebKit/605.1.15 BinoIOS/1.0' },
    })
    expect(isBinoIosShell()).toBe(true)
    Object.defineProperty(globalThis, 'window', {
      configurable: true,
      writable: true,
      value: prevWindow,
    })
    Object.defineProperty(globalThis, 'navigator', {
      configurable: true,
      value: prevNavigator,
    })
  })

  it('no-ops native push/camera helpers outside the shell', () => {
    expect(requestNativePushRegistration()).toBe(false)
    expect(requestNativeCameraCapture('11111111-1111-4111-8111-111111111111')).toBe(false)
  })
})
