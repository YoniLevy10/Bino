/** Platform Resend From for all tenant outbound mail (receipts, etc.). */

export const RESEND_CLIENT_FROM_DOMAIN =
  (typeof process !== 'undefined' && process.env.RESEND_FROM_DOMAIN?.trim()) || 'bino.casa'

export const PLATFORM_EMAIL_BRAND = 'Bino By OpsBrain'

const DEFAULT_PLATFORM_FROM = `${PLATFORM_EMAIL_BRAND} <noreply@${RESEND_CLIENT_FROM_DOMAIN}>`

function mailboxFrom(raw: string): string | null {
  const angled = raw.match(/<([^>]+)>/)
  const email = (angled?.[1] || raw).trim()
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return null
  return email
}

/** Outbound mail always presents as Bino By OpsBrain. A leftover Bamakor From is rewritten. */
export function platformResendFrom(raw?: string | null): string {
  const value = (raw ?? '').trim()
  const mailbox = mailboxFrom(value)
  if (!mailbox || /bamakor/i.test(value) || /bamakor/i.test(mailbox)) return DEFAULT_PLATFORM_FROM
  return `${PLATFORM_EMAIL_BRAND} <${mailbox}>`
}

/** Previously working mailbox, kept only as a retry if Resend rejects the rewritten domain. */
export function fallbackResendFrom(raw: string | null | undefined, rejected: string): string | null {
  const mailbox = mailboxFrom((raw ?? '').trim())
  if (!mailbox) return null
  const from = `${PLATFORM_EMAIL_BRAND} <${mailbox}>`
  return from === rejected ? null : from
}

/** @deprecated Prefer platform From — kept for launch-checklist UI compatibility. */
export function slugifyClientEmailLocalPart(raw: string | null | undefined): string | null {
  const name = (raw || '').trim()
  if (!name) return null
  const ascii = name
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-zA-Z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .toLowerCase()
    .slice(0, 40)
  if (ascii.length >= 2) return ascii
  return null
}

/** @deprecated Prefer platform From — kept for launch-checklist UI compatibility. */
export function resolveClientEmailSlug(opts: {
  emailSlug?: string | null
  clientName?: string | null
}): string | null {
  const explicit = (opts.emailSlug || '').trim().toLowerCase()
  if (explicit && /^[a-z0-9]([a-z0-9-]{0,38}[a-z0-9])?$/.test(explicit)) {
    return explicit
  }
  return slugifyClientEmailLocalPart(opts.clientName)
}

/**
 * Resend from for all clients: always Bino By OpsBrain.
 * Uses noreply@bino.casa, or the mailbox in RESEND_FROM_EMAIL when it is not Bamakor.
 * Per-client slugs are disabled until the domain is verified and branding is intentionally re-enabled.
 */
export function buildClientResendFrom(_opts?: {
  clientName?: string | null
  emailSlug?: string | null
  domain?: string
}): string {
  const configured =
    typeof process !== 'undefined' ? process.env.RESEND_FROM_EMAIL?.trim() : ''
  return platformResendFrom(configured)
}
