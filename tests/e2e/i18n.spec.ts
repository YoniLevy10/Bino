import { test, expect, type Page } from '@playwright/test'

const LOCALES = ['he', 'en', 'fr', 'es', 'ru'] as const
const PAGES = ['/login', '/signup', '/worker-login', '/worker', '/resident/login', '/report', '/intake', '/pay/failure', '/attendance/scan', '/contact', '/terms', '/privacy', '/vaad-pay']
const BRANDS = /Building Intelligence (?:&|and) Operations|\b[A-Z]+_[A-Z_]+\b|\/[\w-]+\/[\w/-]*|\b(BINO|Bino|WhatsApp|SMS|Grow|Google|Gmail|Apple|iPhone|Android|PWA|QR|NFC|SLA|AI|PDF|iOS|App|Store|Composio|Financy|SUMIT|Vercel|Supabase|Meta|Outlook|Gmail|Analytics|API|SDK|GPS|ID|GA4|WKWebView|User|Product|Interaction|tracking|Gateway|Services|Data|Policy|Limited|Use|Tracking|Transparency|webhook|userId)\b/g

async function chromeText(page: Page) {
  return page.evaluate(() => {
    const out: string[] = []
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT)
    while (walker.nextNode()) {
      const el = walker.currentNode.parentElement
      if (!el || el.closest('script,style,noscript,code,pre,nextjs-portal,[translate="no"],[data-i18n="off"]')) continue
      if (!el.getClientRects().length) continue
      out.push(walker.currentNode.textContent ?? '')
    }
    document.querySelectorAll('[placeholder],[aria-label]').forEach((el) => {
      if (el.closest('[translate="no"],nextjs-portal')) return
      out.push(el.getAttribute('placeholder') ?? '', el.getAttribute('aria-label') ?? '')
    })
    return out.join('\n')
  })
}

for (const locale of LOCALES) {
  test.describe(`i18n ${locale}`, () => {
    test.beforeEach(async ({ context, baseURL }) => {
      await context.addCookies([{ name: 'BINO_LOCALE', value: locale, url: baseURL! }])
    })

    for (const path of PAGES) {
      test(`${path} renders in one language`, async ({ page }) => {
        await page.goto(path)
        await expect(page.locator('html')).toHaveAttribute('lang', locale)
        await expect(page.locator('html')).toHaveAttribute('dir', locale === 'he' ? 'rtl' : 'ltr')
        await expect(page.getByTestId('language-switcher').first()).toBeVisible()
        const text = await chromeText(page)
        if (locale === 'he') {
          if (path === '/terms' || path === '/privacy') return
          const latin = text.replace(/\S+@\S+|https?:\S+|\S+\.\S+/g, '').replace(BRANDS, '').match(/[A-Za-z]{4,}/g) ?? []
          expect(latin).toEqual([])
        } else {
          expect(text.split('\n').filter((l) => /[\u05d0-\u05ea]/.test(l))).toEqual([])
        }
      })
    }

    test('marketing home', async ({ page }) => {
      await page.goto(locale === 'he' ? '/' : `/${locale}`)
      await expect(page.locator('html')).toHaveAttribute('lang', locale)
      await expect(page.locator('link[rel="alternate"][hreflang="ru"]')).toHaveCount(1)
      if (locale !== 'he') expect((await chromeText(page)).match(/[\u05d0-\u05ea]+/g) ?? []).toEqual([])
    })
  })
}

test('switching language persists across pages', async ({ page }) => {
  await page.goto('/login')
  await page.getByTestId('language-switcher').first().locator('select').selectOption('fr')
  await expect(page.locator('html')).toHaveAttribute('lang', 'fr')
  await page.goto('/signup')
  await expect(page.locator('html')).toHaveAttribute('lang', 'fr')
  await expect(page.locator('html')).toHaveAttribute('dir', 'ltr')
})
