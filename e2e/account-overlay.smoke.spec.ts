/**
 * Account-settings overlay smoke (#3242, epic #3207) — proves the user pill's
 * "Account Settings" item opens ONE overlay over the current page (no
 * navigation), that the overlay is reused on close + reopen rather than
 * stacked, that no section label is clipped at phone and desktop widths, and
 * that a direct `/account?tab=` link lands on the after-login page with the
 * overlay open on that section.
 *
 * Driven by the active fixture's manifest `accountOverlay` block (omit it and
 * this file registers no tests). Scroll position, the public-nav pill and
 * super-admin stay manual checks (#3207 Decisions).
 *
 * Since #5194 the admin pill sits in the sidebar footer: below `lg` it is inside
 * the ☰ menu, so the phone check opens ☰ first. The account sheet is found by
 * its title, since the ☰ slide-over is a dialog too.
 */
import { expect, type Locator, type Page } from '@playwright/test'
import { readFileSync } from 'node:fs'
import { test, ensureAuthed, fixtureManifest, surfaceUrl, TEAM_FILE, FIXTURE } from './helpers'

const spec = fixtureManifest().accountOverlay

// Locale-tolerant: i18n.smoke may leave the session on NL.
const MENU_ITEM = /account settings|accountinstellingen|paramètres du compte/i

/** The pill you can see: in the sidebar footer, or in the open ☰ menu on a phone (#5194). */
const visiblePill = (page: Page) => page.getByTestId('user-pill').filter({ visible: true }).first()

/** The ☰ that opens the admin menu (Nuxt UI's sidebar toggle; its label in en/nl/fr), as in document-scroll. */
const menuToggle = (page: Page) => page
  .getByRole('button', { name: /^(Open sidebar|Zijbalk openen|Ouvrir la barre latérale)$/ })
  .filter({ visible: true })
  .first()

/** The account settings sheet/modal, by its title (the ☰ slide-over is a dialog too). */
const accountDialog = (page: Page) => page.getByRole('dialog', { name: MENU_ITEM })

/** Below `lg` the pill is in the ☰ menu: open it when the pill is not on screen. */
async function showPill(page: Page): Promise<void> {
  if ((page.viewportSize()?.width ?? 1280) >= 1024) return
  if (await visiblePill(page).isVisible()) return
  await expect(async () => {
    await menuToggle(page).click()
    await expect(visiblePill(page)).toBeVisible({ timeout: 3000 })
  }).toPass({ timeout: 60000 })
}

async function openFromPill(page: Page): Promise<Locator> {
  const item = page.getByRole('menuitem', { name: MENU_ITEM })
  // A click before hydration opens nothing — retry the pill until its menu shows.
  await expect(async () => {
    if (!(await item.isVisible())) {
      await showPill(page)
      await visiblePill(page).click()
    }
    await expect(item).toBeVisible({ timeout: 3000 })
  }).toPass({ timeout: 60000 })
  await item.click()
  const dialog = accountDialog(page)
  await expect(dialog).toBeVisible({ timeout: 30000 })
  return dialog
}

/** Every section label in the overlay's nav fits its box and sits inside the dialog. */
async function expectLabelsUnclipped(dialog: Locator): Promise<void> {
  const buttons = dialog.getByRole('navigation').getByRole('button')
  await expect(buttons.first()).toBeVisible({ timeout: 30000 })
  const count = await buttons.count()
  // An empty nav must not pass.
  expect(count).toBeGreaterThanOrEqual(3)
  const dialogBox = await dialog.boundingBox()
  expect(dialogBox).not.toBeNull()
  for (let i = 0; i < count; i++) {
    // The first <span> in a button is the icon — measure the label slot.
    const label = buttons.nth(i).locator('[data-slot="label"]').first()
    const m = await label.evaluate(el => ({
      text: el.textContent?.trim() ?? '',
      scrollWidth: el.scrollWidth,
      clientWidth: el.clientWidth,
      scrollHeight: el.scrollHeight,
      clientHeight: el.clientHeight
    }))
    expect(m.scrollWidth, `label "${m.text}" clipped horizontally`).toBeLessThanOrEqual(m.clientWidth)
    expect(m.scrollHeight, `label "${m.text}" clipped vertically`).toBeLessThanOrEqual(m.clientHeight)
    const box = await label.boundingBox()
    expect(box, `label "${m.text}" has no box`).not.toBeNull()
    expect(box!.x + box!.width, `label "${m.text}" runs past the dialog`)
      .toBeLessThanOrEqual(dialogBox!.x + dialogBox!.width + 1)
  }
}

// Fixtures that declare no `accountOverlay` block register no tests here.
if (spec) test.describe(`fixture "${FIXTURE}" account overlay`, () => {

  let slug: string
  test.beforeAll(() => {
    slug = JSON.parse(readFileSync(TEAM_FILE, 'utf8')).slug
  })

  async function pillOverlayCheck(page: Page, base: string): Promise<Locator> {
    await ensureAuthed(page, base)
    await page.goto(surfaceUrl(base, slug, spec!.path), { waitUntil: 'domcontentloaded' })
    await page.waitForLoadState('networkidle').catch(() => {})
    // Generous timeout: the dev server compiles the route on first hit (attached: hidden in ☰ on a phone).
    await expect(page.getByTestId('user-pill').first()).toBeAttached({ timeout: 180000 })
    const before = page.url()

    const dialog = await openFromPill(page)
    expect(page.url()).toBe(before)
    await expect(accountDialog(page)).toHaveCount(1)
    await expectLabelsUnclipped(dialog)

    // Close + reopen: the single overlay is reused, not stacked (openFromPill re-opens ☰ if Escape closed it).
    await page.keyboard.press('Escape')
    await expect(dialog).toBeHidden({ timeout: 30000 })
    const reopened = await openFromPill(page)
    await expect(accountDialog(page)).toHaveCount(1)
    expect(page.url()).toBe(before)
    return reopened
  }

  // covers: T1
  test('pill → overlay at 380px keeps the URL, one overlay, labels unclipped', async ({ page, baseURL }) => {
    const base = baseURL || 'http://localhost:3000'
    await page.setViewportSize({ width: 380, height: 800 })
    await pillOverlayCheck(page, base)
  })

  // covers: T2
  test('pill → overlay at desktop width keeps the URL and opens on Profile', async ({ page, baseURL }) => {
    const base = baseURL || 'http://localhost:3000'
    await page.setViewportSize({ width: 1280, height: 800 })
    const dialog = await pillOverlayCheck(page, base)
    await expect(dialog.locator('[aria-current="page"]')).toHaveText(/profile|profiel/i)
  })

  // covers: T3
  test('/account?tab=sessions lands on afterLogin with the overlay on Active Sessions', async ({ page, baseURL }) => {
    const base = baseURL || 'http://localhost:3000'
    await ensureAuthed(page, base)
    await page.goto(`${base}/account?tab=sessions`, { waitUntil: 'domcontentloaded' })
    const dialog = page.locator('[role="dialog"]')
    await expect(dialog).toBeVisible({ timeout: 180000 })
    await expect.poll(() => new URL(page.url()).pathname, { timeout: 30000 }).toBe(spec!.afterLogin)
    await expect(page.locator('[role="dialog"]')).toHaveCount(1)
    await expect(dialog.locator('[aria-current="page"]'))
      .toHaveText(/active sessions|actieve sessies|sessions actives/i)
  })
})
