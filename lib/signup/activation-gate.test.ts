import { describe, expect, it } from 'vitest'
import {
  isActivationGateActive,
  isPathAllowedDuringClientActivation,
  normalizeClientActivationStatus,
} from '@/lib/signup/activation-gate'

describe('activation-gate', () => {
  it('normalizeClientActivationStatus defaults unknown to active', () => {
    expect(normalizeClientActivationStatus(null)).toBe('active')
    expect(normalizeClientActivationStatus('bogus')).toBe('active')
  })

  it('isActivationGateActive only for non-active lifecycle states', () => {
    expect(isActivationGateActive('active')).toBe(false)
    expect(isActivationGateActive('pending')).toBe(true)
    expect(isActivationGateActive('needs_info')).toBe(true)
    expect(isActivationGateActive('rejected')).toBe(true)
  })

  it('isPathAllowedDuringClientActivation allowlists onboarding and signup APIs', () => {
    expect(isPathAllowedDuringClientActivation('/onboarding')).toBe(true)
    expect(isPathAllowedDuringClientActivation('/onboarding/step-2')).toBe(true)
    expect(isPathAllowedDuringClientActivation('/api/signup')).toBe(true)
    expect(isPathAllowedDuringClientActivation('/api/signup/start')).toBe(true)
    expect(isPathAllowedDuringClientActivation('/signup')).toBe(true)
    expect(isPathAllowedDuringClientActivation('/api/onboarding')).toBe(true)
    expect(isPathAllowedDuringClientActivation('/api/onboarding/status')).toBe(true)
    expect(isPathAllowedDuringClientActivation('/login')).toBe(true)
    expect(isPathAllowedDuringClientActivation('/auth/magic')).toBe(true)
    expect(isPathAllowedDuringClientActivation('/api/auth/session')).toBe(true)
    expect(isPathAllowedDuringClientActivation('/dashboard')).toBe(false)
    expect(isPathAllowedDuringClientActivation('/api/tickets')).toBe(false)
  })
})