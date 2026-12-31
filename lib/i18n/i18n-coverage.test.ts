import { afterEach, describe, expect, it, vi } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'
import { translatorFor } from './gettext'
import { APP_LOCALES, dirForLocale } from './locales'
import { metaTemplateForLocale, outboundIn } from './outbound'
import { applyCurrency, applyRegion, registry } from './runtime'
import { decodeTenantCookie, encodeTenantCookie, normalizeTenantLocale, tenantUsesIsraeliSms } from './tenant-locale'
import { mirrorClassName, mirrorStyle, transformProps } from './jsx-transform'
import { localizeError } from './errors'
import { formatMoney } from './format'
import { TICKET_STATUSES, ticketStatusLabel } from '@/lib/tickets/ticket-status'
import { formatPhoneUs, normalizePhoneForTenant, residentPhoneForTenant, withTenantDialCode } from '@/lib/phone/normalize-phone'
import { getTenantDayBounds } from '@/lib/maintenance/maintenance-task-day'
import { marketingAlternates, marketingHref, marketingSwitchTarget } from '@/lib/marketing/marketing-routes'
import { AUTOMATION_TEMPLATES, type AutomationTemplateKey } from '@/lib/automation/message-templates'
import { SMS_TEMPLATE_EDITOR_DEFAULTS, WHATSAPP_ARCHIVED_TEMPLATE_KEYS, WHATSAPP_TEMPLATE_EDITOR_DEFAULTS } from '@/lib/whatsapp/whatsapp-template-keys'
import { resolveSmsTemplateMessage, withAllLanguages } from '@/lib/whatsapp/whatsapp-templates'
import { resolveMessageForLanguage } from '@/lib/whatsapp/whatsapp-bilingual-template'
import { buildConfirmTicketButtonsPayload, buildLanguageButtonsPayload, buildLastProjectConfirmButtonsPayload, parseLanguageButtonReplyId } from '@/lib/whatsapp/whatsapp-interactive'
import { classifyEmergency, emergencyResidentCopy, scopeNoticeLanguage, toUsEmergencyCopy, type EmergencyKind } from '@/lib/whatsapp/whatsapp-emergency'
import { ES_RU_HOST_COPY, hostCopy } from '@/lib/whatsapp/whatsapp-es-ru'
import { privateMaintenanceReply } from '@/lib/whatsapp/whatsapp-maintenance-scope'
import { formatOpenTicketsStatusReply } from '@/lib/whatsapp/whatsapp-ticket-status-reply'
import { localizedMetaTemplateSpecs, META_DRAFT_LANGS } from '@/lib/whatsapp/meta-whatsapp-localized-specs'
import { isMetaTemplateSpecComposable } from '@/lib/whatsapp/meta-whatsapp-template-specs'

const HE = /[\u05d0-\u05ea]/
const OTHER = META_DRAFT_LANGS
const US = { country: 'US', currency: 'USD', timezone: 'America/New_York' } as const

afterEach(() => {
  registry().scopeState = undefined
  vi.unstubAllEnvs()
})

function emptyDb(text?: string) {
  const q: Record<string, unknown> = {}
  for (const m of ['select', 'eq']) q[m] = () => q
  q.maybeSingle = async () => ({ data: text ? { template_text: text } : null, error: null })
  return { from: () => q } as unknown as SupabaseClient
}

describe.each(OTHER)('%s copy', (lang) => {
  it('is LTR with translated statuses', () => {
    expect(dirForLocale(lang)).toBe('ltr')
    for (const s of TICKET_STATUSES) {
      for (const feminine of [false, true]) {
        const label = ticketStatusLabel(s, lang, { feminine })
        expect(label).not.toMatch(HE)
        expect(label).not.toContain('status.')
      }
    }
  })

  it('has every WhatsApp default template', () => {
    const skip = new Set<string>(['choose_language', ...WHATSAPP_ARCHIVED_TEMPLATE_KEYS])
    const missing = Object.entries(WHATSAPP_TEMPLATE_EDITOR_DEFAULTS)
      .filter(([k]) => !skip.has(k))
      .filter(([, v]) => HE.test(resolveMessageForLanguage(withAllLanguages(v), lang)))
      .map(([k]) => k)
    expect(missing).toEqual([])
  })

  it('has every SMS default template', async () => {
    for (const [k, v] of Object.entries(SMS_TEMPLATE_EDITOR_DEFAULTS)) {
      expect(await resolveSmsTemplateMessage(emptyDb(), 'c', k, v, {}, lang), k).not.toMatch(HE)
    }
  })

  it('falls back to the default when a custom SMS template has no translation', async () => {
    const out = await resolveSmsTemplateMessage(emptyDb('נוסח ייחודי לגמרי של מנהל כלשהו'), `custom-${lang}`, 'k', SMS_TEMPLATE_EDITOR_DEFAULTS.sms_resident_ticket_closed, {}, lang)
    expect(out).not.toMatch(HE)
  })

  it('has every automation message', () => {
    const out = outboundIn(lang)
    const missing = (Object.keys(AUTOMATION_TEMPLATES) as AutomationTemplateKey[]).filter((k) =>
      HE.test(out.t(AUTOMATION_TEMPLATES[k].body))
    )
    expect(missing).toEqual([])
  })

  it('has localized host replies and buttons', () => {
    const kinds: EmergencyKind[] = ['gas', 'fire', 'trapped_elevator', 'electrical', 'medical', 'security', 'general']
    const all = [
      ...kinds.map((k) => emergencyResidentCopy(k, lang)),
      privateMaintenanceReply(lang),
      formatOpenTicketsStatusReply([], lang),
      formatOpenTicketsStatusReply(['x'], lang),
      JSON.stringify(buildConfirmTicketButtonsPayload('1', 'x', lang)),
      JSON.stringify(buildLastProjectConfirmButtonsPayload('1', 'x', lang)),
    ]
    for (const s of all) expect(s).not.toMatch(HE)
    for (const k of kinds) expect(toUsEmergencyCopy(emergencyResidentCopy(k, lang))).toContain('911')
  })

  it('prepares Meta drafts that cannot be submitted', () => {
    const specs = localizedMetaTemplateSpecs(lang)
    expect(specs.length).toBeGreaterThan(0)
    for (const s of specs) {
      expect(s.body, s.id).not.toMatch(HE)
      expect(isMetaTemplateSpecComposable(s)).toBe(false)
    }
    expect(metaTemplateForLocale('t', lang)).toBeNull()
    vi.stubEnv('WHATSAPP_META_APPROVED_LANGS', lang)
    expect(metaTemplateForLocale('t', lang)).toEqual({ name: `t_${lang}`, language: lang })
  })

  it('translates JSX and maps errors', () => {
    registry().scopeState = () => ({ locale: lang, tenant: normalizeTenantLocale(null), t: translatorFor(lang) })
    const p = transformProps('div', { dir: 'rtl', title: 'שמירה', children: 'ביטול' }) as Record<string, string>
    expect(p.dir).toBe('ltr')
    expect(p.children).not.toMatch(HE)
    const opt = transformProps('option', { children: 'ביטול' }) as Record<string, string>
    expect(opt.value).toBe('ביטול')
    function Link(props: { legacyBehavior?: boolean }) { return props.legacyBehavior }
    function Own(props: { href: string }) { return props.href }
    expect((transformProps(Link, { href: '/', children: 'ביטול' }) as Record<string, string>).children).not.toMatch(HE)
    expect((transformProps(Own, { href: '/', children: 'ביטול' }) as Record<string, string>).children).toBe('ביטול')
    expect((transformProps('p', { translate: 'no', children: 'ביטול' }) as Record<string, string>).children).toBe('ביטול')
    expect(localizeError('משהו מוזר מאוד קרה כאן עכשיו')).not.toMatch(HE)
  })
})

describe('WhatsApp es/ru', () => {
  it('offers five languages in a list', () => {
    const p = buildLanguageButtonsPayload('1', 'x') as { interactive: { type: string; action: { sections: { rows: { id: string }[] }[] } } }
    expect(p.interactive.type).toBe('list')
    expect(p.interactive.action.sections[0].rows.map((r) => parseLanguageButtonReplyId(r.id))).toEqual([...APP_LOCALES])
  })
  it('fills host copy', () => {
    for (const [he] of ES_RU_HOST_COPY) {
      const src = he.replace(/\{\d\}/g, '42')
      expect(hostCopy('es', src)).not.toMatch(HE)
      expect(hostCopy('ru', src)).toMatch(/[\u0400-\u04ff]/)
      expect(hostCopy('he', src)).toBe(src)
    }
  })
  it('detects emergencies', () => {
    expect(classifyEmergency('Hay un incendio en el edificio')).not.toBeNull()
    expect(classifyEmergency('В подъезде пожар')).not.toBeNull()
    expect(scopeNoticeLanguage('Hay un incendio en el edificio', null)).toBe('es')
    expect(scopeNoticeLanguage('В подъезде пожар', null)).toBe('ru')
  })
})

describe('tenant region', () => {
  it('defaults to Israel', () => {
    expect(normalizeTenantLocale(null)).toEqual({ country: 'IL', currency: 'ILS', timezone: 'Asia/Jerusalem' })
    expect(normalizeTenantLocale({ country: 'US' })).toEqual(US)
    expect(decodeTenantCookie(encodeURIComponent(encodeTenantCookie(US)))).toEqual(US)
    expect(tenantUsesIsraeliSms('US')).toBe(false)
  })
  it('normalizes phones per country', () => {
    expect(normalizePhoneForTenant('(415) 555-2671', 'US')).toBe('14155552671')
    expect(normalizePhoneForTenant('+1 415 555 2671', 'US')).toBe('14155552671')
    expect(normalizePhoneForTenant('12345', 'US')).toBe('')
    expect(normalizePhoneForTenant('050-1234567', 'IL')).toBe('972501234567')
    expect(formatPhoneUs('14155552671')).toBe('(415) 555-2671')
    expect(formatPhoneUs('972501234567')).toBeNull()
    expect(residentPhoneForTenant('4155552671', '4155552671', 'US')).toBe('14155552671')
    expect(residentPhoneForTenant('123', '123', 'US')).toBeNull()
    expect(withTenantDialCode('4155552671', 'US')).toBe('14155552671')
  })
  it('uses tenant currency and timezone', () => {
    expect(applyCurrency('100 ₪', 'USD')).toBe('100 $')
    expect(applyCurrency('100 ₪', 'ILS')).toBe('100 ₪')
    expect(applyRegion('050-1234567', 'US')).toBe('(555) 123-4567')
    expect(formatMoney(5, 'en', 'USD')).toBe('$5.00')
    expect(outboundIn('en', 'USD').t('100 ₪')).not.toContain('₪')
    expect(getTenantDayBounds(new Date('2026-12-30T02:00:00Z'), 'America/New_York').dayKey).toBe('2026-12-29')
  })
  it('mirrors directional layout', () => {
    expect(mirrorStyle({ textAlign: 'right' })).toEqual({ textAlign: 'left' })
    expect(mirrorClassName('mr-2 text-right')).toBe('ml-2 text-left')
  })
  it('routes marketing languages', () => {
    expect(marketingHref('fr', '/terms')).toBe('/fr/terms')
    expect(marketingSwitchTarget('/en/contact', 'he')).toBe('/contact')
    expect(marketingSwitchTarget('/dashboard', 'en')).toBeNull()
    expect(Object.keys(marketingAlternates('https://bino.casa'))).toEqual(expect.arrayContaining([...APP_LOCALES]))
  })
})
