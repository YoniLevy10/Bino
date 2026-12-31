import { afterEach, describe, expect, it, vi } from 'vitest'
import { printHtmlInApp, saveGeneratedFile } from './app-file-actions'
import { readPendingSignup, rememberPendingSignup } from '@/lib/account/login-link'

function stubWindow(extra: Record<string, unknown> = {}) {
  const store = new Map<string, string>()
  vi.stubGlobal('window', {
    location: { origin: 'https://bino.casa' },
    setTimeout,
    localStorage: {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => store.set(k, v),
      removeItem: (k: string) => store.delete(k),
    },
    ...extra,
  })
  vi.stubGlobal('navigator', { userAgent: 'Safari' })
}

afterEach(() => vi.unstubAllGlobals())

describe('app file actions', () => {
  it('keeps the browser download and print paths outside the app', () => {
    stubWindow()
    const anchor = { style: {}, click: vi.fn(), remove: vi.fn(), download: '', href: '' }
    vi.stubGlobal('document', { createElement: () => anchor, body: { appendChild: vi.fn() } })
    saveGeneratedFile('data:image/png;base64,AAAA', 'qr.png')
    expect(anchor.download).toBe('qr.png')
    expect(anchor.click).toHaveBeenCalled()
    expect(printHtmlInApp('<html></html>')).toBe(false)
  })

  it('prints through the native bridge without scripts', () => {
    const postMessage = vi.fn()
    stubWindow({ webkit: { messageHandlers: { bino: { postMessage } } }, BinoNative: { print: true } })
    expect(printHtmlInApp('<html><head></head><body><script>window.print()</script>x</body></html>')).toBe(true)
    const sent = postMessage.mock.calls[0][0] as { type: string; html: string }
    expect(sent.type).toBe('printHtml')
    expect(sent.html).not.toContain('<script')
    expect(sent.html).toContain('<base href="https://bino.casa/">')
  })
})

describe('pending signup', () => {
  it('expires after an hour', () => {
    stubWindow()
    rememberPendingSignup('a@example.com')
    expect(readPendingSignup()).toBe('a@example.com')
    expect(readPendingSignup(Date.now() + 61 * 60 * 1000)).toBe('')
    rememberPendingSignup(null)
    expect(readPendingSignup()).toBe('')
  })
})
