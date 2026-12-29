/**
 * Feedback tools open from the initials menu (#4686). On a test build every page
 * has exactly one way in you can tap:
 *   (a) where the initials menu is → its "Developer" row; no floating "Feedback tools" button,
 *       not even while the initials menu is open;
 *   (b) where there is no initials menu (the login page) → the floating button;
 *   (c) while a pop-up blocks the page → the floating button comes back and works
 *       without closing the pop-up (#4616), then hides again when the pop-up closes;
 *   (d) the Developer slide-out is marked as our own UI in the real page, so
 *       Annotate turns on AND off from its row (not swallowed as an annotation);
 *   (e) on a phone the admin pill sits in the closed ☰ menu (#5194): still no floating
 *       button (the hidden sidebar copy counts as the host), and ☰ → initials → Developer works;
 *   (f) signed out, the menu opens above the z-[60] sign-in pop-up and Console turns on (#5942).
 *
 * Registered only on with-devtools (it loads crouton-feedback), like pill-space.smoke.spec.ts.
 */
import { test, expect, type Page } from '@playwright/test'
import { readFileSync } from 'node:fs'
import { collectionUrl, ensureAuthed, TEAM_FILE, FIXTURE } from './helpers'

function teamSlug(): string {
  return JSON.parse(readFileSync(TEAM_FILE, 'utf8')).slug
}

// Our launcher root carries aria-live="off", which Reka's aria-hidden sweep skips (#4733),
// so a plain role lookup finds the 👓 and chips even over a pop-up.
const glasses = (page: Page) => page.getByRole('button', { name: 'Feedback tools' })
const chipFor = (page: Page, tool: string) => page.getByRole('button', { name: `Turn off ${tool}` })

async function openMainItems(page: Page, base: string) {
  await ensureAuthed(page, base)
  await page.goto(collectionUrl(base, teamSlug(), 'mainItems'), { waitUntil: 'domcontentloaded' })
  await page.waitForLoadState('networkidle').catch(() => {})
  // attached, not visible: on a phone the pill sits in the closed ☰ menu (#5194)
  await expect(page.getByTestId('user-pill').first()).toBeAttached({ timeout: 180000 })
}

/** The ☰ that opens the admin menu (Nuxt UI's sidebar toggle; its label in en/nl/fr), as in document-scroll. */
const menuToggle = (page: Page) => page
  .getByRole('button', { name: /^(Open sidebar|Zijbalk openen|Ouvrir la barre latérale)$/ })
  .filter({ visible: true })
  .first()

/** Initials → Developer → the slide-out is open. */
async function openDeveloperMenu(page: Page) {
  await page.getByTestId('user-pill').filter({ visible: true }).first().click()
  const developer = page.getByRole('menuitem', { name: 'Developer' })
  await expect(developer).toBeVisible({ timeout: 30000 })
  await developer.click()
  await expect(page.getByRole('menuitemcheckbox', { name: /Console/ })).toBeVisible({ timeout: 30000 })
}

if (FIXTURE === 'with-devtools') test.describe('feedback tools in the initials menu (with-devtools)', () => {
  // covers: T3 (a)
  test('signed in: no floating button; initials → Developer → Console, still no button', async ({ page, baseURL }) => {
    test.setTimeout(240000)
    const base = baseURL || 'http://localhost:3000'
    await openMainItems(page, base)
    await expect(glasses(page)).toBeHidden()

    await openDeveloperMenu(page)
    await expect(glasses(page)).toBeHidden()
  })

  // covers: T6 (#5194)
  test('phone: no floating button with ☰ closed; ☰ → initials → Developer → Console', async ({ page, baseURL }) => {
    test.setTimeout(240000)
    const base = baseURL || 'http://localhost:3000'
    await page.setViewportSize({ width: 390, height: 844 })
    await openMainItems(page, base)
    await expect(page.getByTestId('user-pill').filter({ visible: true })).toHaveCount(0)
    await expect(glasses(page)).toBeHidden()

    await expect(async () => {
      await menuToggle(page).click()
      await expect(page.getByTestId('user-pill').filter({ visible: true }).first()).toBeVisible({ timeout: 3000 })
    }).toPass({ timeout: 60000 })
    // (the open ☰ slide-over blocks the page, so the floating button may come back here, per (c))
    await openDeveloperMenu(page)
  })

  // covers: T3 (b)
  test('signed out: the login page shows the floating button', async ({ browser, baseURL }) => {
    test.setTimeout(240000)
    const base = baseURL || 'http://localhost:3000'
    const context = await browser.newContext({ storageState: undefined })
    const page = await context.newPage()
    await page.goto(`${base}/auth/login`, { waitUntil: 'domcontentloaded' })
    await expect(glasses(page)).toBeVisible({ timeout: 180000 })
    await context.close()
  })

  // covers: T1 (#5942) (f)
  test('signed out: the menu opens above the sign-in pop-up; Console turns on with it open', async ({ browser, baseURL }) => {
    test.setTimeout(240000)
    const base = baseURL || 'http://localhost:3000'
    const context = await browser.newContext({ storageState: undefined, viewport: { width: 390, height: 844 } })
    const page = await context.newPage()
    await page.goto(`${base}/auth/login`, { waitUntil: 'domcontentloaded' })
    // The sign-in pop-up (z-[60], it has text fields); the 👓 popover is a role=dialog too, once open.
    const dialog = page.getByRole('dialog').filter({ has: page.getByRole('textbox') })
    await expect(dialog).toBeVisible({ timeout: 180000 })
    await expect(glasses(page)).toBeVisible({ timeout: 180000 })

    await glasses(page).click()
    // A normal click (no force): before #5942 the sign-in overlay intercepted it.
    await page.getByRole('switch', { name: 'Toggle Console', includeHidden: true }).click({ timeout: 30000 })
    await expect(chipFor(page, 'Console')).toBeVisible({ timeout: 60000 })
    await expect(dialog).toBeVisible()
    await context.close()
  })

  // covers: T3 (c)
  test('a pop-up brings the button back; Console works without closing it; hidden again after', async ({ page, baseURL }) => {
    test.setTimeout(240000)
    const base = baseURL || 'http://localhost:3000'
    await openMainItems(page, base)
    await expect(glasses(page)).toBeHidden()

    const createButton = page.getByRole('button', { name: /create|add|new/i }).first()
    await expect(createButton).toBeVisible({ timeout: 180000 })
    await createButton.click()
    // The create form (it has text fields); the 👓 popover is a role=dialog too, once open.
    const dialog = page.getByRole('dialog').filter({ has: page.getByRole('textbox') })
    await expect(dialog).toBeVisible({ timeout: 60000 })

    await expect(glasses(page)).toBeVisible({ timeout: 30000 })
    await glasses(page).click()
    await page.getByRole('switch', { name: 'Toggle Console', includeHidden: true }).click()
    const chip = chipFor(page, 'Console')
    await expect(chip).toBeVisible({ timeout: 60000 })
    await expect(dialog).toBeVisible()

    await chip.click()
    await expect(chip).toBeHidden({ timeout: 30000 })
    // Close the form with its own Close button (focus sits in our launcher, so Escape is not reliable).
    await dialog.getByRole('button', { name: 'Close', exact: true }).click()
    await expect(dialog).toBeHidden({ timeout: 30000 })
    await expect(glasses(page)).toBeHidden({ timeout: 30000 })
  })

  // covers: T3 (d)
  test('the Developer slide-out is our own UI: Annotate turns on and off from its row', async ({ page, baseURL }) => {
    test.setTimeout(240000)
    const base = baseURL || 'http://localhost:3000'
    await openMainItems(page, base)
    await openDeveloperMenu(page)

    const consoleRow = page.getByRole('menuitemcheckbox', { name: /Console/ })
    await expect(page.locator('.crouton-ui').filter({ has: consoleRow }).first()).toBeVisible()

    const annotateRow = page.getByRole('menuitemcheckbox', { name: /Annotate/ })
    const chip = chipFor(page, 'Annotate')
    await annotateRow.click()
    await expect(chip).toBeVisible({ timeout: 30000 })
    await expect(annotateRow).toBeVisible()
    await expect(annotateRow).toHaveAttribute('aria-checked', 'true')

    // Without the mark, Annotate would swallow this tap as an annotation and the chip would stay.
    await annotateRow.click()
    await expect(chip).toBeHidden({ timeout: 30000 })
    await expect(annotateRow).toHaveAttribute('aria-checked', 'false')
  })
})
