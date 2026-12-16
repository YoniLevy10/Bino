import { describe, expect, it } from 'vitest'
import {
  isManagerTakeoverActiveUntil,
  managerTakeoverUntilIso,
  MANAGER_TAKEOVER_IDLE_MS,
} from '@/lib/whatsapp/whatsapp-manager-takeover'

describe('whatsapp-manager-takeover', () => {
  it('idle window is 30 minutes', () => {
    expect(MANAGER_TAKEOVER_IDLE_MS).toBe(30 * 60 * 1000)
  })

  it('is active when until is in the future', () => {
    const until = managerTakeoverUntilIso(1_000_000)
    expect(isManagerTakeoverActiveUntil(until, 1_000_000)).toBe(true)
    expect(isManagerTakeoverActiveUntil(until, 1_000_000 + MANAGER_TAKEOVER_IDLE_MS - 1)).toBe(true)
  })

  it('is inactive when until is past or null', () => {
    const until = managerTakeoverUntilIso(1_000_000)
    expect(isManagerTakeoverActiveUntil(until, 1_000_000 + MANAGER_TAKEOVER_IDLE_MS + 1)).toBe(false)
    expect(isManagerTakeoverActiveUntil(null)).toBe(false)
    expect(isManagerTakeoverActiveUntil(undefined)).toBe(false)
    expect(isManagerTakeoverActiveUntil('not-a-date')).toBe(false)
  })
})
