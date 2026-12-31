import superadmin from '@/lib/i18n/manifest.superadmin.base.json'
import base from '@/lib/i18n/manifest.base.json'
import worker from '@/lib/i18n/manifest.worker.base.json'
import { translateSource } from '@/lib/i18n/gettext'
import { dirForLocale, normalizeAppLocale } from '@/lib/i18n/locales'
import { translate } from '@/lib/i18n/messages'

export async function GET(req: Request, ctx: { params: Promise<{ locale: string }> }) {
  const locale = normalizeAppLocale((await ctx.params).locale)
  const common = { lang: locale, dir: dirForLocale(locale) }
  const app = new URL(req.url).searchParams.get('app')
  const isWorker = app === 'worker'
  const t = (s: string) => translateSource(locale, s)
  const body = app === 'superadmin'
    ? {
        ...superadmin,
        ...common,
        description: t(superadmin.description),
        shortcuts: superadmin.shortcuts.map((s) => ({ ...s, name: t(s.name), short_name: t(s.short_name), description: t(s.description) })),
      }
    : isWorker
    ? {
        ...worker,
        ...common,
        name: translate(locale, 'pwa.workerName'),
        short_name: translate(locale, 'pwa.workerShort'),
        description: translate(locale, 'pwa.workerDescription'),
      }
    : {
        ...base,
        ...common,
        description: translate(locale, 'pwa.description'),
        shortcuts: base.shortcuts.map((s) => ({
          ...s,
          name: translateSource(locale, s.name),
          short_name: translateSource(locale, s.short_name),
          description: translateSource(locale, s.description),
        })),
      }
  return Response.json(body, { headers: { 'Content-Type': 'application/manifest+json', 'Cache-Control': 'public, max-age=86400' } })
}
