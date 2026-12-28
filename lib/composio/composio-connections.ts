import { fetchWithTimeout } from '@/lib/shared/fetch-timeout'
import { getComposioApiKey } from '@/lib/composio/composio-execute'

const BASE = 'https://backend.composio.dev/api/v3.1'

export type MailProvider = 'gmail' | 'outlook'

/** Composio owner for a tenant. Always derived from the authenticated session. */
export function tenantComposioUser(clientId: string): string {
  return `bino-client:${clientId}`
}

export function isComposioMailEnabled(): boolean {
  return process.env.COMPOSIO_MAIL_ENABLED === 'true' && Boolean(getComposioApiKey())
}

class ComposioError extends Error {
  constructor(public status: number, public slug: string) {
    super(`Composio HTTP ${status}${slug ? ` ${slug}` : ''}`)
  }
}

async function call<T>(path: string, method: string, body?: unknown, timeoutMs = 20_000): Promise<T> {
  const key = getComposioApiKey()
  if (!key) throw new Error('Composio is not configured')
  const res = await fetchWithTimeout(
    `${BASE}${path}`,
    {
      method,
      headers: { 'x-api-key': key, 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    },
    timeoutMs
  )
  if (!res) throw new Error('Composio request timed out')
  if (!res.ok) {
    const err = (await res.json().catch(() => ({}))) as { error?: { slug?: string } }
    throw new ComposioError(res.status, err.error?.slug ?? '')
  }
  return (await res.json().catch(() => ({}))) as T
}

export async function createMailConnectLink(clientId: string, provider: MailProvider, callbackUrl: string) {
  const authConfig = process.env[`COMPOSIO_${provider.toUpperCase()}_AUTH_CONFIG_ID`]?.trim()
  const session = await call<{ session_id: string }>('/tool_router/session', 'POST', {
    user_id: tenantComposioUser(clientId),
    toolkits: { enable: [provider] },
    instant: false,
    workbench: { enable: false },
    multi_account: { enable: true, max_accounts_per_toolkit: 6 },
    ...(authConfig ? { auth_configs: { [provider]: authConfig } } : {}),
  })
  const link = await call<{ redirect_url: string; connected_account_id: string }>(
    `/tool_router/session/${encodeURIComponent(session.session_id)}/link`,
    'POST',
    { toolkit: provider, callback_url: callbackUrl }
  )
  if (!link.redirect_url?.startsWith('https://') || !link.connected_account_id) {
    throw new Error('Composio returned no connect link')
  }
  return { url: link.redirect_url, accountId: link.connected_account_id }
}

export async function getConnectedAccountStatus(accountId: string): Promise<string> {
  const account = await call<{ status?: string }>(`/connected_accounts/${encodeURIComponent(accountId)}`, 'GET')
  return account.status ?? 'UNKNOWN'
}

export async function deleteConnectedAccount(accountId: string): Promise<void> {
  await call(`/connected_accounts/${encodeURIComponent(accountId)}`, 'DELETE')
}

export class MailProxyError extends Error {
  constructor(public status: number) {
    super(`Mail provider HTTP ${status}`)
  }
}

/** Read-only GET against the connected provider. */
export async function proxyGet<T>(
  clientId: string,
  accountId: string,
  endpoint: string,
  query: Record<string, string> = {}
): Promise<T> {
  const res = await call<{ status: number; data: T }>(
    '/tools/execute/proxy',
    'POST',
    {
      user_id: tenantComposioUser(clientId),
      connected_account_id: accountId,
      endpoint,
      method: 'GET',
      parameters: Object.entries(query).map(([name, value]) => ({ name, value, type: 'query' })),
    },
    30_000
  ).catch((e: unknown) => {
    // An expired or removed connection surfaces as a Composio error before reaching the provider.
    if (e instanceof ComposioError && (e.slug === 'TOOL_AUTH_BadConnectedAccountState' || e.status === 404)) {
      throw new MailProxyError(401)
    }
    throw e
  })
  if (res.status < 200 || res.status >= 300) throw new MailProxyError(res.status)
  return res.data
}
