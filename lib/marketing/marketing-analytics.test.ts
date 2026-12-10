import { afterEach, describe, expect, it, vi } from 'vitest'
import { isMarketingDocumentTitlePath } from './marketing-analytics'

describe('isMarketingDocumentTitlePath', () => {
  it('protects core marketing routes', () => {
    expect(isMarketingDocumentTitlePath('/')).toBe(true)
    expect(isMarketingDocumentTitlePath('/landing')).toBe(true)
    expect(isMarketingDocumentTitlePath('/signup')).toBe(true)
    expect(isMarketingDocumentTitlePath('/guides/foo')).toBe(true)
  })

  it('allows tenant title overwrite on app routes', () => {
    expect(isMarketingDocumentTitlePath('/dashboard')).toBe(false)
    expect(isMarketingDocumentTitlePath('/tickets')).toBe(false)
    expect(isMarketingDocumentTitlePath(null)).toBe(false)
  })
})

describe('shouldLoadMarketingGa', () => {
  afterEach(() => {
    vi.unstubAllEnvs()
    vi.resetModules()
    // @ts-expect-error cleanup
    delete globalThis.window
    // @ts-expect-error cleanup
    delete globalThis.navigator
  })

  it('is false without a measurement id', async () => {
    vi.stubEnv('NEXT_PUBLIC_GA_MEASUREMENT_ID', '')
    const mod = await import('./marketing-analytics')
    expect(mod.shouldLoadMarketingGa()).toBe(false)
  })

  it('is false when the page runs inside the iOS shell', async () => {
    vi.stubEnv('NEXT_PUBLIC_GA_MEASUREMENT_ID', 'G-ABC123XYZ')
    // @ts-expect-error minimal stubs
    globalThis.window = {}
    // @ts-expect-error shell UA
    globalThis.navigator = { userAgent: 'BinoIOS/1.0' }
    const mod = await import('./marketing-analytics')
    expect(mod.shouldLoadMarketingGa()).toBe(false)
  })
})
