/**
 * iOS App Store shell (WKWebView) talks to the site through a user-agent token
 * and a `bino` WebKit message handler. Browser and installed PWA sessions never
 * hit this path.
 *
 * Google / Apple block OAuth inside WKWebView, so the shell opens the provider in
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
    mailConnect?: boolean
    share?: boolean
    print?: boolean
  }
}

export function isBinoIosUserAgent(userAgent: string | null | undefined): boolean {
  return typeof userAgent === 'string' && userAgent.includes(NATIVE_UA_TOKEN)
}

export function isBinoIosShell(): boolean {
  if (typeof window === 'undefined') return false
  if (nativeBridge()) return true
  if (typeof navigator === 'undefined') return false
  return isBinoIosUserAgent(navigator.userAgent)
}

/** Marketing pages stay on the public website; the iOS app opens the product. */
export function isMarketingWebsitePath(pathname: string): boolean {
  return (
    pathname === '/' ||
    /^\/(en|fr|es|ru)(\/|$)/.test(pathname) ||
    pathname === '/landing' ||
    pathname.startsWith('/landing/')
  )
}

/** True for iPhone/iPad Safari (and shell). Used to keep SIWA equally prominent on iOS. */
export function isIosWebClient(): boolean {
  if (typeof window === 'undefined') return false
  if (isBinoIosShell()) return true
  if (typeof navigator === 'undefined') return false
  const ua = navigator.userAgent || ''
  if (/iPhone|iPad|iPod/i.test(ua)) return true
  return /Macintosh/i.test(ua) && navigator.maxTouchPoints > 1
}

/**
 * OAuth redirect for Google / Apple via Supabase.
 * Inside the native shell uses `bino://auth/callback` + skipBrowserRedirect.
 */
export function oauthRedirect(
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

/** @deprecated Prefer oauthRedirect — kept for existing Google call sites. */
export const googleOAuthRedirect = oauthRedirect

/** Hands the Supabase authorize URL to the native shell. Returns false if this page is not the shell. */
export function postOAuthURLToNativeShell(url: string): boolean {
  const native = nativeBridge()
  if (!native || !isAllowedOAuthURL(url)) return false
  native.postMessage({ type: OAUTH_MESSAGE, url })
  return true
}

/** Whether this shell build can run the mailbox connection in a system auth session. */
export function supportsNativeMailConnect(): boolean {
  if (typeof window === 'undefined') return false
  return Boolean(nativeBridge() && (window as WebkitWindow).BinoNative?.mailConnect)
}

export function postMailConnectToNativeShell(url: string): boolean {
  const native = nativeBridge()
  if (!native || !supportsNativeMailConnect()) return false
  native.postMessage({ type: 'mailConnect', url })
  return true
}

/**
 * Hand a generated file to the iOS share sheet. Only builds that advertise
 * `share` can do this; older builds ignore unknown bridge messages.
 */
export function postFileToNativeShell(filename: string, mime: string, base64: string): boolean {
  const native = nativeBridge()
  if (!native || !(window as WebkitWindow).BinoNative?.share) return false
  native.postMessage({ type: 'shareFile', filename, mime, base64 })
  return true
}

export function supportsNativeFileShare(): boolean {
  return typeof window !== 'undefined' && Boolean(nativeBridge() && (window as WebkitWindow).BinoNative?.share)
}

/** Print an HTML document through the iOS print sheet. */
export function postPrintToNativeShell(html: string): boolean {
  const native = nativeBridge()
  if (!native || !(window as WebkitWindow).BinoNative?.print) return false
  native.postMessage({ type: 'printHtml', html })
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
    return (
      host === 'accounts.google.com' ||
      host === 'appleid.apple.com' ||
      host === 'supabase.co' ||
      host.endsWith('.supabase.co')
    )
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
