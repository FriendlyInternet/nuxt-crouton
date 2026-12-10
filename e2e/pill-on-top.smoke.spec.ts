/**
 * Pill-on-top smoke (#5077). The admin user pill is moved into #teleports at
 * z-50, so on a phone it stays the topmost thing at its spot over every panel —
 * also the pages editor slide-over (a data-crouton-fill tool, whose fixed
 * UDashboardGroup used to cap the pill's z-50) and a modal opened from it.
 * Tapping it opens its menu on top without closing the editor; the slide-over
 * ends above it (--crouton-pill-space as bottom padding); its own account
 * sheet covers it, and Escape brings it back.
 *
 *   with-pages — T4
 *
 * Follows pill-space.smoke.spec.ts: re-authenticates per test, seeds pages
 * straight into the fixture's local sqlite file and removes them again.
 */
import { test, expect, type Page } from '@playwright/test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { createRequire } from 'node:module'
import { config, ensureAuthed, TEAM_FILE, FIXTURE } from './helpers'

const PHONE = { width: 390, height: 844 }
const FIXTURE_DIR = join(__dirname, '..', 'fixtures', FIXTURE)
const DB_FILE = join(FIXTURE_DIR, '.data', 'db', 'sqlite.db')
const SEED = 'pill-top-seed'

function teamSlug(): string {
  return JSON.parse(readFileSync(TEAM_FILE, 'utf8')).slug
}

function headers(base: string) {
  return { Origin: base, Referer: `${base}/` }
}

function openDb(): any {
  const req = createRequire(join(FIXTURE_DIR, 'package.json'))
  let mod: any
  try { mod = req('@libsql/client') }
  catch { mod = createRequire(__filename)('@libsql/client') }
  return mod.createClient({ url: `file:${DB_FILE}` })
}

/** Make the fixture team the session's active team (#4601, as in pill-space). */
async function activateFixtureTeam(page: Page, base: string): Promise<void> {
  const res = await page.request.get(`${base}/api/auth/organization/list`, { headers: headers(base) })
  const orgs = res.ok() ? await res.json().catch(() => []) : []
  const id = (Array.isArray(orgs) ? orgs : []).find((o: any) => o.slug === teamSlug())?.id
  expect(id, 'fixture team id').toBeTruthy()
  const set = await page.request.post(`${base}/api/auth/organization/set-active`, { headers: headers(base), data: { organizationId: id } })
  expect(set.ok(), `set-active failed: ${set.status()}`).toBeTruthy()
}

/** Is the user pill the topmost element at the centre of its own box? */
async function pillIsTopmost(page: Page): Promise<boolean> {
  return page.getByTestId('user-pill').evaluate((el) => {
    const r = el.getBoundingClientRect()
    const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)
    return !!hit && el.contains(hit)
  })
}

/** What sits at the centre of the user pill's box (for failure messages). */
async function hitAtPill(page: Page): Promise<string> {
  return page.getByTestId('user-pill').evaluate((el) => {
    const r = el.getBoundingClientRect()
    const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2) as HTMLElement | null
    return hit ? `${hit.tagName}.${String(hit.className).slice(0, 60)}` : 'nothing'
  })
}

if (FIXTURE === 'with-pages') test.describe('pill on top (with-pages)', () => {

  test.beforeAll(async ({ browser, baseURL }) => {
    const page = await browser.newPage()
    await ensureAuthed(page, baseURL || 'http://localhost:3000')
    await page.close()
    const db = openDb()
    try {
      const team = await db.execute({ sql: 'select id from organization where slug = ?', args: [teamSlug()] })
      const user = await db.execute({ sql: 'select id from user where email = ?', args: [config.testUser.email] })
      const t = team.rows[0]?.id as string
      const u = user.rows[0]?.id as string
      expect(t, 'fixture team row').toBeTruthy()
      expect(u, 'fixture user row').toBeTruthy()
      const now = Math.floor(Date.now() / 1000)
      const title = 'Pill top seed'
      await db.execute({
        sql: `insert into pages_pages (id, teamId, owner, parentId, path, depth, "order", title, slug, pageType, status, visibility, showInNavigation, translations, createdAt, updatedAt, createdBy, updatedBy)
              values (?, ?, ?, null, ?, 0, 0, ?, ?, 'regular', 'draft', 'public', 1, ?, ?, ?, ?, ?)`,
        args: [SEED, t, u, `/${SEED}`, title, SEED, JSON.stringify({ en: { title, slug: SEED } }), now, now, u, u]
      })
    }
    finally { db.close() }
  })

  test.afterAll(() => {
    const db = openDb()
    return db.execute({ sql: 'delete from pages_pages where id = ?', args: [SEED] }).finally(() => db.close())
  })

  // covers: T4
  test('the pill stays topmost over the editor slide-over and a modal; its menu opens on top; its account sheet covers it', async ({ page, baseURL }) => {
    test.setTimeout(240000)
    const base = baseURL || 'http://localhost:3000'
    await page.setViewportSize(PHONE)
    await ensureAuthed(page, base)
    await activateFixtureTeam(page, base)
    await page.goto(`${base}/admin/${teamSlug()}/workspace`, { waitUntil: 'domcontentloaded' })
    await page.waitForLoadState('networkidle').catch(() => {})
    await expect(page.getByRole('dialog', { name: 'Welcome back!' }), 'landed on the login page').toBeHidden({ timeout: 5000 })
    const pill = page.getByTestId('user-pill')
    await expect(pill).toBeVisible({ timeout: 120000 })
    // The pill now renders inside #teleports, outside UDashboardGroup
    expect(await pill.evaluate(el => !!el.closest('#teleports'))).toBe(true)

    // 1. Open the seeded page: the editor slide-over covers the screen, the pill stays on top
    await page.getByText('Pill top seed', { exact: true }).first().click()
    const editor = page.locator('[data-slot=content][role=dialog]').last()
    await expect(editor).toBeVisible({ timeout: 60000 })
    await page.waitForTimeout(500) // slide-in animation
    expect(await pillIsTopmost(page), `topmost at the pill: ${await hitAtPill(page)}`).toBe(true)

    // 2. The slide-over ends above the pill: its box's bottom padding is the :root pill space (44px below sm)
    const space = await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--crouton-pill-space').trim())
    expect(space).not.toBe('')
    const box = editor.locator(':scope > div').first()
    expect(await box.evaluate(el => getComputedStyle(el).paddingBottom)).toBe('44px')

    // 3. Tap the pill: its menu opens on top and the editor stays open
    await pill.click()
    const menu = page.getByRole('menu').first()
    await expect(menu).toBeVisible({ timeout: 10000 })
    const menuOnTop = await menu.evaluate((el) => {
      const r = el.getBoundingClientRect()
      const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)
      return !!hit && el.contains(hit)
    })
    expect(menuOnTop, 'the pill menu is topmost at its centre').toBe(true)
    await expect(editor).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(menu).toBeHidden()
    await expect(editor).toBeVisible()

    // 4. A modal opened from the editor (make a change → Save ▾ → Reset to last save): the pill is still topmost
    await editor.getByRole('button', { name: 'Settings', exact: true }).click()
    await editor.locator('input[name="translations.en.title"]').fill('Pill top seed changed')
    // two "More" buttons: the ⋯ overflow, then the arrow on the Save split button
    await editor.getByRole('button', { name: 'More' }).last().click()
    await page.getByRole('menuitem', { name: 'Reset to last save' }).click()
    const modal = page.getByRole('dialog', { name: 'Reset to last save?' })
    await expect(modal).toBeVisible({ timeout: 10000 })
    await page.waitForTimeout(300)
    expect(await pillIsTopmost(page), `topmost at the pill over the modal: ${await hitAtPill(page)}`).toBe(true)
    await modal.getByRole('button', { name: 'Cancel' }).click()
    await expect(modal).toBeHidden()

    // 5. Pill → Account settings: the sheet, not the pill, is topmost at the pill's spot; Escape → the pill again
    await pill.click()
    await page.getByRole('menuitem', { name: 'Account settings' }).click()
    await page.waitForTimeout(600) // sheet slide-in
    expect(await pillIsTopmost(page), 'the account sheet covers the pill').toBe(false)
    await page.keyboard.press('Escape')
    await page.waitForTimeout(600)
    expect(await pillIsTopmost(page), `topmost at the pill after Escape: ${await hitAtPill(page)}`).toBe(true)
  })
})
