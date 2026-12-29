import { describe, expect, it } from 'vitest'
import {
  PLATFORM_EMAIL_BRAND,
  renderBinoEmailHtml,
  renderBinoEmailText,
} from '@/lib/email/bino-email-layout'

describe('renderBinoEmailHtml', () => {
  it('brands the message and turns a login URL into a button', () => {
    const html = renderBinoEmailHtml({
      title: 'כניסה ל-BINO',
      body: 'שלום,\n\nלחצו על הקישור:\nhttps://bino.casa/auth/magic?next=/setup',
    })
    expect(html).toContain(PLATFORM_EMAIL_BRAND)
    expect(html).toContain('dir="rtl"')
    expect(html).toContain('כניסה ל-BINO')
    expect(html).toContain('href="https://bino.casa/auth/magic?next=/setup"')
    expect(html).not.toContain('<script>')
  })

  it('escapes HTML in the body and detail rows', () => {
    const html = renderBinoEmailHtml({
      title: 'הרשמה חדשה',
      body: 'חברה: <b>מגדלים</b>',
      rows: [{ label: 'אימייל', value: 'a@b.com<script>' }],
    })
    expect(html).toContain('&lt;b&gt;מגדלים&lt;/b&gt;')
    expect(html).toContain('a@b.com&lt;script&gt;')
    expect(html).not.toContain('<script>')
  })
})

describe('renderBinoEmailText', () => {
  it('keeps a plain-text copy with the brand footer', () => {
    const text = renderBinoEmailText({
      title: 'הרשמה חדשה',
      body: 'נפתח חשבון חדש.',
      rows: [{ label: 'חברה', value: 'מגדלים' }],
    })
    expect(text).toContain('חברה: מגדלים')
    expect(text).toContain(PLATFORM_EMAIL_BRAND)
  })
})
