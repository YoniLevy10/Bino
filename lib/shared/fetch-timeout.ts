export type FetchWithTimeoutOptions = RequestInit & {
  /** When true, AbortError/timeout returns null without console.warn (expected flaky probes). */
  quiet?: boolean
}

export async function fetchWithTimeout(
  url: string,
  options: FetchWithTimeoutOptions = {},
  timeoutMs = 10_000
): Promise<Response | null> {
  const { quiet = false, ...init } = options
  const controller = new AbortController()
  const timeout = setTimeout(() => controller.abort(), timeoutMs)

  try {
    const res = await fetch(url, { ...init, signal: controller.signal })
    clearTimeout(timeout)
    return res
  } catch (err) {
    clearTimeout(timeout)
    if (err && typeof err === 'object' && 'name' in err && (err as { name?: string }).name === 'AbortError') {
      if (!quiet) console.warn('External API timeout:', url)
      return null
    }
    throw err
  }
}

