/**
 * iOS App Store shell (WKWebView) talks to the site through a user-agent token
 * and a `bino` WebKit message handler. Browser and installed PWA sessions never
 * hit this path.
 *
 * Google blocks OAuth inside WKWebView, so the shell opens the provider in
 * ASWebAuthenticationSession and returns via `bino://auth/callback`.
 * Add that URL in Supabase → Authentication → Redirect URLs.
 *
 * Native elevation (Guideline 4.2): APNs registration, camera capture → ticket
 * attach, and the SwiftUI ops strip — see docs/IOS_APNS.md.
 */

const NATIVE_UA_TOKEN = 'BinoIOS'
const OAUTH_MESSAGE = 'oauth'
const REGISTER_PUSH_MESSAGE = 'registerPush'
const CAPTURE_PHOTO_MESSAGE = 'capturePhoto'
const SESSION_READY_MESSAGE = 'sessionReady'

type NativeBridge = {
  postMessage: (message: unknown) => void
}

type WebkitWindow = Window & {
  webkit?: { messageHandlers?: { bino?: NativeBridge } }
  BinoNative?: {
    platform?: string
    version?: string
    push?: boolean
    camera?: boolean
  }
}

export function isBinoIosShell(): boolean {
  if (typeof window === 'undefined') return false
  if (nativeBridge()) return true
  return navigator.userAgent.includes(NATIVE_UA_TOKEN)
}

export function googleOAuthRedirect(
  nextPath: string,
  webOrigin: string,
  inNativeShell: boolean,
): { redirectTo: string; skipBrowserRedirect: boolean } {
  const next = sanitizeAppPath(nextPath)
  if (inNativeShell) {
    return {
      redirectTo: `bino://auth/callback?next=${encodeURIComponent(next)}`,
      skipBrowserRedirect: true,
    }
  }
  const origin = webOrigin.replace(/\/$/, '')
  return {
    redirectTo: `${origin}/auth/callback?next=${encodeURIComponent(next)}`,
    skipBrowserRedirect: false,
  }
}

/** Hands the Supabase authorize URL to the native shell. Returns false if this page is not the shell. */
export function postOAuthURLToNativeShell(url: string): boolean {
  const native = nativeBridge()
  if (!native || !isAllowedOAuthURL(url)) return false
  native.postMessage({ type: OAUTH_MESSAGE, url })
  return true
}

/**
 * Ask the iOS shell to register for APNs and POST the device token to
 * `/api/push/native/register` (cookie session). Safe no-op outside the shell.
 */
export function requestNativePushRegistration(): boolean {
  const native = nativeBridge()
  if (!native || !isBinoIosShell()) return false
  native.postMessage({ type: REGISTER_PUSH_MESSAGE })
  return true
}

/**
 * Ask the iOS shell to open the system camera and attach the photo to a ticket.
 * Usage strings in Info.plist must stay in sync with this path.
 */
export function requestNativeCameraCapture(ticketId: string): boolean {
  const native = nativeBridge()
  if (!native || !isBinoIosShell()) return false
  const id = ticketId.trim()
  if (!id) return false
  native.postMessage({ type: CAPTURE_PHOTO_MESSAGE, ticketId: id })
  return true
}

/** Notify the shell that a manager session is ready (triggers push token upload). */
export function notifyNativeSessionReady(): boolean {
  const native = nativeBridge()
  if (!native || !isBinoIosShell()) return false
  native.postMessage({ type: SESSION_READY_MESSAGE })
  return true
}

export function isAllowedOAuthURL(url: string): boolean {
  try {
    const parsed = new URL(url)
    if (parsed.protocol !== 'https:') return false
    const host = parsed.hostname.toLowerCase()
    return host === 'accounts.google.com' || host === 'supabase.co' || host.endsWith('.supabase.co')
  } catch {
    return false
  }
}

function sanitizeAppPath(raw: string): string {
  if (!raw.startsWith('/') || raw.startsWith('//')) return '/dashboard'
  return raw
}

function nativeBridge(): NativeBridge | null {
  if (typeof window === 'undefined') return null
  return (window as WebkitWindow).webkit?.messageHandlers?.bino ?? null
}
