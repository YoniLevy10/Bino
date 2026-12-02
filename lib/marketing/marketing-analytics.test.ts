import { describe, expect, it } from 'vitest'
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
