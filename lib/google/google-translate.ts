import { fetchWithTimeout } from '@/lib/shared/fetch-timeout'

/**
 * Google Translate gtx endpoint (auto-detect → Hebrew).
 * Shared by manager translate, worker translate, and WhatsApp webhook search.
 */
export async function translateToLocale(
  text: string,
  targetLang: string,
  timeoutMs = 8_000
): Promise<string> {
  const url =
    `https://translate.googleapis.com/translate_a/single?client=gtx&sl=auto&tl=${encodeURIComponent(targetLang)}&dt=t&q=` +
    encodeURIComponent(text)
  const res = await fetchWithTimeout(url, {}, timeoutMs)
  if (!res) throw new Error('Google Translate timeout')
  if (!res.ok) {
    // gtx rate-limits shared egress IPs; the dictionary client is a free fallback.
    const alt = await fetchWithTimeout(
      `https://clients5.google.com/translate_a/t?client=dict-chrome-ex&sl=auto&tl=${encodeURIComponent(targetLang)}&q=${encodeURIComponent(text)}`,
      {},
      timeoutMs
    )
    if (!alt?.ok) throw new Error(`Google Translate HTTP ${res.status}`)
    const body = (await alt.json()) as unknown[]
    const first = body[0]
    return String((Array.isArray(first) ? first[0] : first) ?? '').trim()
  }
  const data = (await res.json()) as unknown[][]
  const segments = data[0] as unknown[][]
  return segments.map((s) => String((s as unknown[])[0] ?? '')).join('').trim()
}

export async function translateToHebrew(text: string, timeoutMs = 8_000): Promise<string> {
  return translateToLocale(text, 'he', timeoutMs)
}
