import { PLATFORM_EMAIL_BRAND } from '@/lib/client/client-email-from'

/** Shared HTML + text chrome for every Bino outbound email. */

export { PLATFORM_EMAIL_BRAND }

const URL_LINE = /^(https?:\/\/\S+)$/i

export type BinoEmailRow = {
  label: string
  value: string
}

export function escapeEmailHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}

function buttonLabel(previousLine: string, url: string, locale: 'he' | 'en' | 'fr' | 'es' | 'ru' = 'he'): string {
  const hint = `${previousLine} ${url}`.toLowerCase()
  const copy = (he: string) => {
    if (locale === 'he') return he
    const map: Record<string, Record<string, string>> = {
      'צפייה בחשבונית': { en: 'View invoice', fr: 'Voir la facture', es: 'Ver factura', ru: 'Открыть счёт' },
      'מעבר לחתימה': { en: 'Go to signature', fr: 'Aller à la signature', es: 'Ir a la firma', ru: 'Перейти к подписи' },
      'כניסה ל-BINO': { en: 'Sign in to BINO', fr: 'Connexion à BINO', es: 'Entrar en BINO', ru: 'Войти в BINO' },
      'פתיחת הקישור': { en: 'Open link', fr: 'Ouvrir le lien', es: 'Abrir el enlace', ru: 'Открыть ссылку' },
    }
    return map[he]?.[locale] ?? he
  }
  if (hint.includes('חשבונית') || hint.includes('invoice')) return copy('צפייה בחשבונית')
  if (hint.includes('חתימ') || hint.includes('sign')) return copy('מעבר לחתימה')
  if (hint.includes('כניסה') || hint.includes('magic') || hint.includes('/auth/')) return copy('כניסה ל-BINO')
  return copy('פתיחת הקישור')
}

function renderBodyHtml(body: string, locale: 'he' | 'en' | 'fr' | 'es' | 'ru' = 'he', sourceBody?: string): string {
  const lines = body.replace(/\r\n/g, '\n').split('\n')
  // Button labels are inferred from the canonical Hebrew wording.
  const source = sourceBody?.replace(/\r\n/g, '\n').split('\n')
  let previousSource = ''
  const parts: string[] = []
  let previous = ''

  for (const [i, raw] of lines.entries()) {
    const line = raw.trim()
    if (!line) {
      parts.push('<div style="height:10px;line-height:10px;">&nbsp;</div>')
      continue
    }
    if (URL_LINE.test(line)) {
      const href = escapeEmailHtml(line)
      const label = escapeEmailHtml(buttonLabel(source ? previousSource : previous, line, locale))
      parts.push(
        `<div style="margin:16px 0 8px;"><a href="${href}" style="display:inline-block;background:#2563eb;color:#ffffff;text-decoration:none;font-weight:700;font-size:15px;padding:12px 18px;border-radius:10px;">${label}</a></div>`
      )
      parts.push(
        `<div style="margin:0 0 8px;font-size:12px;line-height:1.5;color:#64748b;word-break:break-all;"><a href="${href}" style="color:#2563eb;">${href}</a></div>`
      )
      previous = line
    previousSource = source?.[i]?.trim() ?? line
      continue
    }
    parts.push(
      `<p style="margin:0 0 8px;font-size:15px;line-height:1.7;color:#0f172a;">${escapeEmailHtml(line)}</p>`
    )
    previous = line
    previousSource = source?.[i]?.trim() ?? line
  }

  return parts.join('')
}

function renderRowsHtml(rows: BinoEmailRow[]): string {
  if (rows.length === 0) return ''
  const items = rows
    .filter((row) => row.label.trim() && row.value.trim())
    .map(
      (row) =>
        `<tr><td style="padding:8px 0;border-bottom:1px solid #e2e8f0;color:#64748b;font-size:13px;width:34%;vertical-align:top;">${escapeEmailHtml(row.label)}</td><td style="padding:8px 0;border-bottom:1px solid #e2e8f0;color:#0f172a;font-size:14px;font-weight:600;vertical-align:top;">${escapeEmailHtml(row.value)}</td></tr>`
    )
    .join('')
  if (!items) return ''
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:8px 0 16px;border-collapse:collapse;">${items}</table>`
}

export function renderBinoEmailHtml(opts: {
  title: string
  body: string
  rows?: BinoEmailRow[]
  locale?: 'he' | 'en' | 'fr' | 'es' | 'ru'
  sourceBody?: string
}): string {
  const title = escapeEmailHtml(opts.title.trim() || PLATFORM_EMAIL_BRAND)
  const locale = opts.locale ?? 'he'
  const dir = locale === 'he' ? 'rtl' : 'ltr'
  return `<!DOCTYPE html>
<html lang="${locale}" dir="${dir}">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>${title}</title>
</head>
<body style="margin:0;padding:0;background:#eef2f7;font-family:Arial,Helvetica,sans-serif;">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#eef2f7;">
    <tr>
      <td align="center" style="padding:28px 12px;">
        <table role="presentation" width="560" cellpadding="0" cellspacing="0" style="width:100%;max-width:560px;background:#ffffff;border-radius:18px;overflow:hidden;border:1px solid #e2e8f0;">
          <tr>
            <td style="background:#0f172a;padding:22px 24px;">
              <div style="font-size:20px;font-weight:700;letter-spacing:-0.03em;color:#ffffff;">BINO</div>
              <div style="margin-top:4px;font-size:12px;color:#cbd5e1;">${PLATFORM_EMAIL_BRAND}</div>
            </td>
          </tr>
          <tr>
            <td style="padding:24px;">
              <h1 style="margin:0 0 14px;font-size:22px;line-height:1.35;color:#0f172a;">${title}</h1>
              ${renderRowsHtml(opts.rows ?? [])}
              ${renderBodyHtml(opts.body, locale, opts.sourceBody)}
            </td>
          </tr>
          <tr>
            <td style="padding:16px 24px;background:#f8fafc;color:#64748b;font-size:12px;line-height:1.6;">
              ${PLATFORM_EMAIL_BRAND}<br />
              <a href="https://bino.casa" style="color:#2563eb;text-decoration:none;">bino.casa</a>
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`
}

export function renderBinoEmailText(opts: {
  title: string
  body: string
  rows?: BinoEmailRow[]
}): string {
  const rows = (opts.rows ?? [])
    .filter((row) => row.label.trim() && row.value.trim())
    .map((row) => `${row.label}: ${row.value}`)
  return [opts.title.trim(), '', ...rows, rows.length ? '' : '', opts.body.trim(), '', PLATFORM_EMAIL_BRAND, 'https://bino.casa']
    .filter((line, index, all) => !(line === '' && all[index - 1] === ''))
    .join('\n')
}
