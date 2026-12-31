import { getRequestConfig } from 'next-intl/server'
import { getCatalog } from '@/lib/i18n/messages'
import { resolveRequestLocale } from '@/lib/i18n/request-locale'

export default getRequestConfig(async () => {
  const { locale } = await resolveRequestLocale()
  return { locale, messages: getCatalog(locale) }
})
