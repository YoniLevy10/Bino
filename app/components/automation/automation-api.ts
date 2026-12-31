import { uiIntlLocale } from '@/lib/i18n/runtime'
import { errorMessageFromResponseJson } from '@/lib/errors/error-handler'
import { fetchWithTimeout, MUTATION_FETCH_TIMEOUT_MS } from '@/lib/shared/fetch-with-timeout'

export async function automationGet<T>(path: string): Promise<T> {
  const res = await fetchWithTimeout(path, { method: 'GET' }, MUTATION_FETCH_TIMEOUT_MS)
  const json = await res.json().catch(() => ({}))
  if (!res.ok) throw new Error(errorMessageFromResponseJson(json, 'הטעינה נכשלה'))
  return json as T
}

export async function automationPost<T = { ok: boolean }>(
  path: string,
  body: unknown,
  timeoutMs = MUTATION_FETCH_TIMEOUT_MS
): Promise<T> {
  const res = await fetchWithTimeout(
    path,
    { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) },
    timeoutMs
  )
  const json = await res.json().catch(() => ({}))
  if (!res.ok) throw new Error(errorMessageFromResponseJson(json, 'הפעולה נכשלה'))
  return json as T
}

export function errorText(e: unknown): string {
  return e instanceof Error ? e.message : 'הפעולה נכשלה'
}

export function formatMinutes(minutes: number): string {
  if (minutes < 60) return `${minutes} דק׳`
  const h = Math.floor(minutes / 60)
  const m = minutes % 60
  return m ? `${h} שע׳ ${m} דק׳` : `${h} שע׳`
}

export function formatWhen(iso: string | null): string {
  if (!iso) return ''
  return new Date(iso).toLocaleString(uiIntlLocale(), { day: 'numeric', month: 'numeric', hour: '2-digit', minute: '2-digit' })
}

export async function toBase64(file: File): Promise<string> {
  const bytes = new Uint8Array(await file.arrayBuffer())
  let out = ''
  for (let i = 0; i < bytes.length; i += 0x8000) out += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  return btoa(out)
}
