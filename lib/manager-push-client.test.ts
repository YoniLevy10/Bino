import { afterEach, describe, expect, it } from 'vitest'
import {
  getManagerPushBlockedReason,
  isManagerPushFullyEnabled,
  isManagerPushSupported,
} from '@/lib/manager-push-client'

const originalWindow = globalThis.window
const originalNavigator = globalThis.navigator

function setBrowser(userAgent: string, extras: Record<string, unknown> = {}) {
  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    writable: true,
    value: { ...extras },
  })
  Object.defineProperty(globalThis, 'navigator', {
    configurable: true,
    value: { userAgent, ...extras },
  })
}

afterEach(() => {
  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    writable: true,
    value: originalWindow,
  })
  Object.defineProperty(globalThis, 'navigator', {
    configurable: true,
    value: originalNavigator,
  })
})

describe('manager push shell vs PWA', () => {
  it('treats the iOS shell as supported even without Web Push APIs', async () => {
    setBrowser('Mozilla/5.0 (iPhone) AppleWebKit/605.1.15 BinoIOS/1.0')
    expect(isManagerPushSupported()).toBe(true)
    expect(getManagerPushBlockedReason()).toBeNull()
    await expect(isManagerPushFullyEnabled()).resolves.toBe(true)
  })

  it('keeps the browser blocked reason when Web Push is missing', () => {
    setBrowser('Mozilla/5.0 (iPhone) AppleWebKit/605.1.15')
    expect(isManagerPushSupported()).toBe(false)
    expect(getManagerPushBlockedReason()).toBe('הדפדפן לא תומך בהתראות')
  })
})
