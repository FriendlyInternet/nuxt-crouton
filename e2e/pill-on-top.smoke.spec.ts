/**
 * Admin user pill in the side menu (#5194; replaces the #5077 pill-on-top check).
 * On admin pages nothing floats over the screen any more: the user pill sits in
 * the admin sidebar's footer. On a phone it is inside the ☰ menu (with ☰ closed
 * no pill is visible and none sits in #teleports); tapping it there opens its
 * menu UPWARD (menu-side="top"). On a laptop it sits in the sidebar footer, on
 * screen.
 *
 *   minimal — T4
 */
import { test, expect, type Page } from '@playwright/test'
import { readFileSync } from 'node:fs'
import { collectionUrl, ensureAuthed, TEAM_FILE, FIXTURE } from './helpers'

const PHONE = { width: 390, height: 844 }
const DESKTOP = { width: 1280, height: 844 }

function teamSlug(): string {
  return JSON.parse(readFileSync(TEAM_FILE, 'utf8')).slug
}

/** The ☰ that opens the admin menu (Nuxt UI's sidebar toggle; its label in en/nl/fr), as in document-scroll. */
const menuToggle = (page: Page) => page
  .getByRole('button', { name: /^(Open sidebar|Zijbalk openen|Ouvrir la barre latérale)$/ })
  .filter({ visible: true })
  .first()

const visiblePills = (page: Page) => page.getByTestId('user-pill').filter({ visible: true })

async function openMainItems(page: Page, base: string): Promise<void> {
  await ensureAuthed(page, base)
  await page.goto(collectionUrl(base, teamSlug(), 'mainItems'), { waitUntil: 'domcontentloaded' })
  await page.waitForLoadState('networkidle').catch(() => {})
  await expect(page.getByRole('dialog', { name: 'Welcome back!' }), 'landed on the login page').toBeHidden({ timeout: 5000 })
  // Attached, not visible: on a phone the sidebar copy is mounted but hidden
  await expect(page.getByTestId('user-pill').first()).toBeAttached({ timeout: 180000 })
}

if (FIXTURE === 'minimal') test.describe('admin user pill in the side menu (minimal)', () => {
  // covers: T4
  test('phone: no floating pill; ☰ → the pill is in the menu and its menu opens upward', async ({ page, baseURL }) => {
    test.setTimeout(240000)
    const base = baseURL || 'http://localhost:3000'
    await page.setViewportSize(PHONE)
    await openMainItems(page, base)

    // ☰ closed: no pill on screen, none in #teleports
    await expect(visiblePills(page)).toHaveCount(0)
    await expect(page.locator('#teleports [data-testid="user-pill"]')).toHaveCount(0)

    // ☰ → the pill sits inside the slide-over
    await expect(async () => {
      await menuToggle(page).click()
      await expect(visiblePills(page).first()).toBeVisible({ timeout: 3000 })
    }).toPass({ timeout: 60000 })
    const pill = visiblePills(page).first()
    expect(await pill.evaluate(el => !!el.closest('[role=dialog]')), 'the visible pill is in the ☰ menu').toBe(true)

    // Tap it: the menu opens above the pill
    await expect(async () => {
      await pill.click()
      await expect(page.getByRole('menu').first()).toBeVisible({ timeout: 3000 })
    }).toPass({ timeout: 60000 })
    const menuBox = await page.getByRole('menu').first().boundingBox()
    const pillBox = await pill.boundingBox()
    expect(menuBox, 'menu has a box').not.toBeNull()
    expect(pillBox, 'pill has a box').not.toBeNull()
    expect(menuBox!.y + menuBox!.height, 'the menu opens upward (ends above the pill)').toBeLessThanOrEqual(pillBox!.y + 1)
  })

  // covers: T4
  test('laptop: the pill sits in the sidebar footer, on screen', async ({ page, baseURL }) => {
    test.setTimeout(240000)
    const base = baseURL || 'http://localhost:3000'
    await page.setViewportSize(DESKTOP)
    await openMainItems(page, base)

    const pill = visiblePills(page).first()
    await expect(pill).toBeVisible({ timeout: 60000 })
    expect(await pill.evaluate(el => !!el.closest('[data-slot=footer]')), 'the pill is in the sidebar footer').toBe(true)
    await expect(page.locator('#teleports [data-testid="user-pill"]')).toHaveCount(0)
    await expect(pill).toBeInViewport()
  })
})
