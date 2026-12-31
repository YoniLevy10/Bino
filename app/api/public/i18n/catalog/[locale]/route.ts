import { gettextDict } from '@/lib/i18n/gettext'
import { isAppLocale } from '@/lib/i18n/locales'

export const dynamic = 'force-static'

/** Blocking classic script so the catalog is installed before hydration. */
export async function GET(_req: Request, ctx: { params: Promise<{ locale: string }> }) {
  const { locale } = await ctx.params
  const dict = isAppLocale(locale) ? gettextDict(locale) : null
  if (!dict) return new Response('', { status: 404 })
  return new Response(`window.__BINO_I18N__=${JSON.stringify({ locale, dict })};`, {
    headers: {
      'Content-Type': 'application/javascript; charset=utf-8',
      'Cache-Control': 'public, max-age=31536000, immutable',
    },
  })
}
