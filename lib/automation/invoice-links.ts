import { fetchWithTimeout } from '@/lib/shared/fetch-timeout'
import { RECEIPT_MAX_BYTES } from '@/lib/building-finance/receipt-storage'

/** Known Israeli invoicing providers. Only these hosts are ever fetched. */
export const INVOICE_DOMAINS = [
  'greeninvoice.co.il',
  'morning.co',
  'icount.co.il',
  'sumit.co.il',
  'officeguy.co.il',
  'ezcount.co.il',
  'invoice4u.co.il',
  'rivhit.co.il',
  'cardcom.solutions',
  'hyp.co.il',
  'invoice-one.com',
  'invoice.stripe.com',
  'pay.stripe.com',
  'files.stripe.com',
  'tranzila.com',
  'payplus.co.il',
  'meshulam.co.il',
  'grow.business',
  'accountbook.co.il',
  'yeshinvoice.co.il',
  'smartbee.co.il',
  'paperless.tax',
]

export function isAllowedInvoiceHost(url: string): boolean {
  try {
    const u = new URL(url)
    if (u.protocol !== 'https:' || u.username || u.password || (u.port && u.port !== '443')) return false
    const host = u.hostname.toLowerCase()
    return INVOICE_DOMAINS.some((d) => host === d || host.endsWith(`.${d}`))
  } catch {
    return false
  }
}

export type InvoiceLink = { url: string; allowed: boolean }

const INVOICE_WORDS = /invoice|receipt|document|pdf|חשבונית|קבלה|מסמך|להורדה|לצפייה/i
const NOISE = /unsubscribe|optout|opt-out|preferences|privacy|terms|facebook|instagram|linkedin|twitter|youtube|whatsapp|mailto/i

export function findInvoiceLinks(html: string, text: string): InvoiceLink[] {
  const found = new Map<string, string>()
  for (const m of html.matchAll(/<a\b[^>]*href\s*=\s*["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi)) {
    found.set(m[1].replace(/&amp;/g, '&'), m[2].replace(/<[^>]+>/g, ' '))
  }
  for (const m of text.matchAll(/https:\/\/[^\s<>"')\]]+/g)) if (!found.has(m[0])) found.set(m[0], '')
  const out: InvoiceLink[] = []
  for (const [url, label] of found) {
    if (!url.startsWith('https://') || NOISE.test(url) || url.length > 2000) continue
    const allowed = isAllowedInvoiceHost(url)
    let path = ''
    try {
      const u = new URL(url)
      path = u.pathname + u.search
    } catch {
      continue
    }
    if (path.length < 3) continue
    if (allowed ? INVOICE_WORDS.test(`${url} ${label}`) || path.length > 12 : INVOICE_WORDS.test(label) || /\.pdf($|\?)/i.test(path)) {
      out.push({ url, allowed })
    }
  }
  return out.sort((a, b) => Number(b.allowed) - Number(a.allowed)).slice(0, 3)
}

/** Download from an allowlisted provider, re-checking every redirect hop. */
export async function downloadInvoiceLink(url: string): Promise<Buffer | null> {
  let current = url
  for (let hop = 0; hop < 4; hop++) {
    if (!isAllowedInvoiceHost(current)) return null
    const res = await fetchWithTimeout(current, { redirect: 'manual', quiet: true, headers: { Accept: 'application/pdf,image/*' } }, 15_000).catch(() => null)
    if (!res) return null
    if (res.status >= 300 && res.status < 400) {
      const next = res.headers.get('location')
      if (!next) return null
      current = new URL(next, current).toString()
      continue
    }
    if (!res.ok || !res.body) return null
    const type = res.headers.get('content-type') ?? ''
    if (type.includes('text/html')) return null
    if (Number(res.headers.get('content-length') ?? 0) > RECEIPT_MAX_BYTES) return null
    const reader = res.body.getReader()
    const chunks: Uint8Array[] = []
    let size = 0
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      size += value.byteLength
      if (size > RECEIPT_MAX_BYTES) {
        await reader.cancel()
        return null
      }
      chunks.push(value)
    }
    return Buffer.concat(chunks)
  }
  return null
}
