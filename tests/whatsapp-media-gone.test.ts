import { describe, expect, it } from 'vitest'
import { isPermanentMetaMediaGone } from '@/lib/whatsapp/whatsapp-media'

describe('isPermanentMetaMediaGone', () => {
  it('treats GraphMethodException does-not-exist 400 as permanent', () => {
    const body =
      '{"error":{"message":"Unsupported get request. Object with ID \'145\' does not exist, cannot be loaded due to missing permissions","type":"GraphMethodException"}}'
    expect(isPermanentMetaMediaGone(400, body)).toBe(true)
  })

  it('treats 404 as permanent and 503 as retryable', () => {
    expect(isPermanentMetaMediaGone(404, '')).toBe(true)
    expect(isPermanentMetaMediaGone(503, 'unavailable')).toBe(false)
  })
})
