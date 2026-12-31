import type { SidebarNavItem, SidebarNavItemId } from '@/lib/sidebar-nav'
import type { AppLocale } from '@/lib/i18n/locales'
import { translate } from '@/lib/i18n/messages'

export function sidebarNavLabel(id: SidebarNavItemId | 'addons' | 'automation', locale: AppLocale): string {
  return translate(locale, `nav.${id}`)
}

export function localizeSidebarItems(items: SidebarNavItem[], locale: AppLocale): SidebarNavItem[] {
  return items.map((item) => ({
    ...item,
    label: sidebarNavLabel(item.id, locale),
  }))
}

export function mobileBottomNavLabel(href: string, fallback: string, locale: AppLocale): string {
  const map: Record<string, string> = {
    '/dashboard': 'mobileNav.dashboard',
    '/qr': 'mobileNav.qr',
    '/attendance': 'mobileNav.attendance',
    '/settings/whatsapp-templates': 'mobileNav.whatsapp_templates',
    '/pending-residents': 'mobileNav.pending_residents',
    '/whatsapp-inbox': 'mobileNav.whatsapp_inbox',
  }
  if (locale === 'he') return fallback
  const key = map[href]
  return key ? translate(locale, key) : fallback
}
