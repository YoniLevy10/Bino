import type { OutboundLocale } from '@/lib/i18n/outbound'
import { fallbackResendFrom, platformResendFrom } from '@/lib/client/client-email-from'
import { renderBinoEmailHtml, renderBinoEmailText, type BinoEmailRow } from '@/lib/email/bino-email-layout'
import { fetchWithTimeout } from '@/lib/shared/fetch-timeout'
import { isOutboundLiveAllowed, outboundMockResult } from '@/lib/shared/outbound-mode'

export async function sendResendEmail(opts: {
  to: string
  subject: string
  body: string
  from?: string
  rows?: BinoEmailRow[]
  /** Recipient language. Omitted for manual or internal mail, which is sent verbatim. */
  out?: OutboundLocale
}): Promise<{ ok: true; id?: string } | { ok: false; error: string }> {
  const sourceBody = opts.body
  const out = opts.out
  if (out) {
    opts = {
      ...opts,
      subject: out.t(opts.subject),
      body: opts.body.split('\n').map((line) => out.t(line)).join('\n'),
      rows: opts.rows?.map((r) => ({ label: out.t(r.label), value: out.t(r.value) })),
    }
  }
  if (!isOutboundLiveAllowed()) {
    outboundMockResult('email', { to: opts.to, subject: opts.subject })
    return { ok: true, id: 'mock-outbound' }
  }

  const apiKey = (process.env.RESEND_API_KEY || '').trim()
  if (!apiKey) {
    return { ok: false, error: 'RESEND_API_KEY לא מוגדר' }
  }

  const from = platformResendFrom(opts.from || process.env.RESEND_FROM_EMAIL)
  const html = renderBinoEmailHtml({ title: opts.subject, body: opts.body, rows: opts.rows, locale: out?.locale, sourceBody: out ? sourceBody : undefined })
  const text = renderBinoEmailText({ title: opts.subject, body: opts.body, rows: opts.rows })

  const send = (sender: string) => fetchWithTimeout(
    'https://api.resend.com/emails',
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        from: sender,
        to: [opts.to],
        subject: opts.subject,
        html,
        text,
      }),
    },
    15_000
  )

  let res = await send(from)
  // A domain-restricted key must not take down signup and alert emails.
  if (res && (res.status === 401 || res.status === 403)) {
    const fallback = fallbackResendFrom(process.env.RESEND_FROM_EMAIL, from)
    if (fallback) {
      console.error('[email-resend] sender rejected, retrying with configured mailbox:', res.status)
      res = await send(fallback)
    }
  }

  if (!res) return { ok: false, error: 'Resend timeout' }
  const json = (await res.json()) as { id?: string; message?: string }
  if (!res.ok) return { ok: false, error: json.message || `Resend ${res.status}` }
  return { ok: true, id: json.id }
}
