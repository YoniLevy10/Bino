/**
 * Revoke Sign in with Apple tokens (App Store 5.1.1(v) + SIWA expectations).
 * @see https://developer.apple.com/documentation/signinwithapplerestapi/revoke-tokens
 * @see https://developer.apple.com/documentation/technotes/tn3194-handling-account-deletions-and-revoking-tokens-for-sign-in-with-apple
 */
import { fetchWithTimeout } from '@/lib/shared/fetch-timeout'
import {
  createAppleClientSecret,
  readAppleSignInEnv,
  type AppleSignInEnv,
} from '@/lib/apple-signin/client-secret'

export type AppleRevokeResult =
  | { status: 'revoked'; hint: 'refresh_token' | 'access_token' }
  | { status: 'skipped'; reason: string }
  | { status: 'failed'; reason: string }

type RevokeDeps = {
  env?: AppleSignInEnv | null
  fetchFn?: typeof fetchWithTimeout
  createSecret?: typeof createAppleClientSecret
}

async function postAppleForm(
  url: string,
  body: Record<string, string>,
  fetchFn: typeof fetchWithTimeout
): Promise<{ ok: boolean; status: number; text: string } | null> {
  const res = await fetchFn(
    url,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams(body).toString(),
    },
    12_000
  )
  if (!res) return null
  const text = await res.text().catch(() => '')
  return { ok: res.ok, status: res.status, text }
}

/**
 * Exchange a one-time Apple authorization code for tokens, then revoke the refresh token.
 */
export async function revokeAppleWithAuthorizationCode(
  authorizationCode: string,
  deps: RevokeDeps = {}
): Promise<AppleRevokeResult> {
  const code = authorizationCode.trim()
  if (!code) return { status: 'skipped', reason: 'missing_authorization_code' }

  const env = deps.env === undefined ? readAppleSignInEnv() : deps.env
  if (!env) return { status: 'skipped', reason: 'apple_sign_in_env_not_configured' }

  const fetchFn = deps.fetchFn ?? fetchWithTimeout
  const createSecret = deps.createSecret ?? createAppleClientSecret

  let clientSecret: string
  try {
    clientSecret = createSecret(env)
  } catch (e) {
    return {
      status: 'failed',
      reason: e instanceof Error ? e.message : 'client_secret_error',
    }
  }

  const tokenRes = await postAppleForm(
    'https://appleid.apple.com/auth/token',
    {
      client_id: env.clientId,
      client_secret: clientSecret,
      code,
      grant_type: 'authorization_code',
    },
    fetchFn
  )
  if (!tokenRes) return { status: 'failed', reason: 'apple_token_timeout' }
  if (!tokenRes.ok) {
    return {
      status: 'failed',
      reason: `apple_token_exchange_${tokenRes.status}`,
    }
  }

  let parsed: { refresh_token?: string; access_token?: string }
  try {
    parsed = JSON.parse(tokenRes.text) as { refresh_token?: string; access_token?: string }
  } catch {
    return { status: 'failed', reason: 'apple_token_parse_error' }
  }

  if (parsed.refresh_token) {
    return revokeAppleToken(parsed.refresh_token, 'refresh_token', { ...deps, env })
  }
  if (parsed.access_token) {
    return revokeAppleToken(parsed.access_token, 'access_token', { ...deps, env })
  }
  return { status: 'failed', reason: 'apple_token_response_empty' }
}

/** Revoke a stored Apple refresh or access token. */
export async function revokeAppleToken(
  token: string,
  hint: 'refresh_token' | 'access_token',
  deps: RevokeDeps = {}
): Promise<AppleRevokeResult> {
  const value = token.trim()
  if (!value) return { status: 'skipped', reason: 'missing_token' }

  const env = deps.env === undefined ? readAppleSignInEnv() : deps.env
  if (!env) return { status: 'skipped', reason: 'apple_sign_in_env_not_configured' }

  const fetchFn = deps.fetchFn ?? fetchWithTimeout
  const createSecret = deps.createSecret ?? createAppleClientSecret

  let clientSecret: string
  try {
    clientSecret = createSecret(env)
  } catch (e) {
    return {
      status: 'failed',
      reason: e instanceof Error ? e.message : 'client_secret_error',
    }
  }

  const revokeRes = await postAppleForm(
    'https://appleid.apple.com/auth/revoke',
    {
      client_id: env.clientId,
      client_secret: clientSecret,
      token: value,
      token_type_hint: hint,
    },
    fetchFn
  )
  if (!revokeRes) return { status: 'failed', reason: 'apple_revoke_timeout' }
  // Apple returns 200 for successful revoke or already-invalid token.
  if (revokeRes.ok || revokeRes.status === 200) {
    return { status: 'revoked', hint }
  }
  return { status: 'failed', reason: `apple_revoke_${revokeRes.status}` }
}

/**
 * Best-effort SIWA revoke for account deletion.
 * Prefer refresh token from the OAuth session; else one-time authorization code.
 * TN3194: if neither is available, account deletion must still proceed.
 */
export async function revokeAppleForAccountDeletion(opts: {
  hasAppleIdentity: boolean
  appleRefreshToken?: string | null
  appleAuthorizationCode?: string | null
  deps?: RevokeDeps
}): Promise<AppleRevokeResult> {
  if (!opts.hasAppleIdentity) {
    return { status: 'skipped', reason: 'no_apple_identity' }
  }

  const refresh = opts.appleRefreshToken?.trim()
  if (refresh) {
    const result = await revokeAppleToken(refresh, 'refresh_token', opts.deps)
    if (result.status === 'revoked') return result
    // Fall through to authorization code if refresh revoke failed/skipped.
  }

  const code = opts.appleAuthorizationCode?.trim()
  if (code) {
    return revokeAppleWithAuthorizationCode(code, opts.deps)
  }

  if (refresh) {
    // Had refresh but revoke failed — surface that failure.
    return revokeAppleToken(refresh, 'refresh_token', opts.deps)
  }

  return {
    status: 'skipped',
    reason: 'no_apple_token_or_code',
  }
}
