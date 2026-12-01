/**
 * Top-bar tab icons draw their own picture after in-app navigation (#4669).
 *
 * The bug: @nuxt/icon 2.5.1 (css mode, the Nuxt UI default) wrote an icon's
 * picture under whatever name the component had when the load *finished*. The
 * Team tab list fills in as the permission answers (`/api/teams/:id/can`) come
 * back, and `UNavigationMenu` keys items by position, so a mounted icon got a
 * new name while its old picture was still loading — the shield tab drew the
 * two-arrows picture, and so on. Fixed upstream in 2.6.0; the root
 * `pnpm.overrides` pins `@nuxt/icon@^2` to 2.6.3.
 *
 * Recipe (reproduced 3 of 3 on 2.5.1): slow the permission checks a little and
 * the icon fetches a lot, boot on `/` (outside the admin layout), then move to a
 * Team page through the in-app router. Compare each tab icon's computed
 * `mask-image` with a direct load of the same page, and check all tab pictures
 * are different. Only the top-bar tabs are judged (`[data-slot="left"] nav`):
 * the side menu can legitimately draw the same icon from a different source.
 */
import { expect, type Page } from '@playwright/test'
import { readFileSync } from 'node:fs'
import { test, FIXTURE, ensureAuthed, TEAM_FILE } from './helpers'

const TAB_ICONS = '[data-slot="left"] nav .iconify'

/** Navigate through the in-app router (no reload). Same as team-theme.smoke.spec.ts. */
async function routerPush(page: Page, path: string): Promise<void> {
  await page.evaluate((to) => {
    const app = (document.querySelector('#__nuxt') as any).__vue_app__
    return app.config.globalProperties.$router.push(to)
  }, path)
  await expect(page).toHaveURL(new RegExp(`${path}$`), { timeout: 15_000 })
}

/** Map each top-bar tab icon's `i-*` class to the picture it draws. */
async function tabIconPictures(page: Page): Promise<Array<{ name: string, mask: string }>> {
  await expect(page.locator(TAB_ICONS).first()).toBeVisible({ timeout: 180_000 })
  return page.locator(TAB_ICONS).evaluateAll(els => els.map((el) => {
    const name = Array.from(el.classList).find(c => c.startsWith('i-')) || ''
    const style = getComputedStyle(el) as CSSStyleDeclaration & { webkitMaskImage?: string }
    return { name, mask: style.maskImage || style.webkitMaskImage || '' }
  }))
}

const delay = (ms: number) => new Promise(r => setTimeout(r, ms))

test.describe('tab icons draw their own picture', () => {
  if (FIXTURE === 'with-sales') test.describe('with-sales', () => {

    // covers: T1
    test('after in-app navigation every Team tab icon matches a direct load, all distinct', async ({ page, browser, baseURL }) => {
      test.setTimeout(300_000)
      const base = baseURL || 'http://localhost:3000'
      const slug = JSON.parse(readFileSync(TEAM_FILE, 'utf8')).slug
      const path = `/admin/${slug}/team/invitations`
      await ensureAuthed(page, base)

      // The reference first: the same page loaded directly, no delays, in its own
      // context (no shared client cache). Going first also warms the dev server,
      // so the timing below is the same whether this spec runs first or last
      // (on a cold server the race was missed on 2.5.1).
      const state = await page.context().storageState()
      const ref = await browser.newContext({ storageState: state })
      let expected: Map<string, string>
      try {
        const direct = await ref.newPage()
        await direct.goto(`${base}${path}`, { waitUntil: 'domcontentloaded' })
        await direct.waitForTimeout(10_000)
        expected = new Map((await tabIconPictures(direct)).map(i => [i.name, i.mask]))
      }
      finally {
        await ref.close()
      }

      // Both delays are needed: without the iconify one the fallback answers fast and the race is missed.
      await page.route(/\/api\/teams\/[^/]+\/can/, async (route) => {
        await delay(400)
        await route.continue()
      })
      await page.route(/(_nuxt_icon|api\.iconify\.design)/, async (route) => {
        await delay(1500)
        await route.continue()
      })

      // Not networkidle: the dev server never goes idle.
      await page.goto(`${base}/`, { waitUntil: 'domcontentloaded' })
      await page.waitForTimeout(8000)
      await routerPush(page, path)
      await page.waitForTimeout(6000)
      const navigated = await tabIconPictures(page)

      expect(navigated.length, 'top-bar tab icons after navigation').toBeGreaterThan(1)
      for (const icon of navigated) {
        expect(icon.mask, `${icon.name} draws a picture`).not.toBe('')
        expect(icon.mask, `${icon.name} draws the same picture as a direct load`).toBe(expected.get(icon.name))
      }
      const pictures = new Set(navigated.map(i => i.mask))
      expect(pictures.size, `every tab draws its own picture: ${navigated.map(i => i.name).join(', ')}`).toBe(navigated.length)
    })
  })
})
