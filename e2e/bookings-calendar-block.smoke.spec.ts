/**
 * The « Calendar » layout block composes the small bookings blocks (#5256).
 *
 * A layout tree holding one « Calendar » leaf is saved for the fixture team, then
 * opened in crouton-layout's layout builder (`/admin/{team}/layout`) and shown with
 * its Preview toggle — the real renderer, a real `bookings` store copy, a real
 * browser laying it out. Its top row holds the location tabs and the Options block,
 * whose look depends only on its own box (container query `@3xs`, 16rem):
 *   - 1024px wide → Options shows its buttons (« Show cancelled »)
 *   - 360px wide  → Options folds into the ⚙︎ (`i-lucide-settings`) button
 * The `with-bookings` fixture has no crouton-maps layer, so there is no Map button.
 *
 * The saved tree is put back afterwards (the PUT rejects `tree: null`, so with
 * nothing saved before, the one-leaf tree stays — as in pill-space.smoke.spec.ts).
 *
 * Fixture-scoped: only `with-bookings` has the bookings blocks.
 */
import { expect, type Locator, type Page } from '@playwright/test'
import { readFileSync } from 'node:fs'
import { test, FIXTURE, ensureAuthed, ensureBookingLocations, TEAM_FILE } from './helpers'

const FIRST_HIT = 180000
const WIDE = { width: 1024, height: 900 }
const PHONE = { width: 360, height: 800 }

/** Team id, slug + headers for the fixture team. */
async function team(page: Page, base: string) {
  const slug = JSON.parse(readFileSync(TEAM_FILE, 'utf8')).slug as string
  const headers = { Origin: base, Referer: `${base}/` }
  const orgsRes = await page.request.get(`${base}/api/auth/organization/list`, { headers })
  const orgs = orgsRes.ok() ? await orgsRes.json().catch(() => []) : []
  const teamId = (Array.isArray(orgs) ? orgs : []).find((o: any) => o.slug === slug)?.id
  expect(teamId, `team id for slug ${slug}`).toBeTruthy()
  return { teamId: teamId as string, slug, headers }
}

/** Open the layout builder and switch to Preview; returns the Calendar block's top row. */
async function openPreview(page: Page, base: string, slug: string): Promise<Locator> {
  await page.goto(`${base}/admin/${slug}/layout`, { waitUntil: 'domcontentloaded' })
  await page.waitForLoadState('networkidle').catch(() => {})
  const top = page.locator('[data-part-root] > [data-part="top"]').first()
  // A click before hydration does nothing, so retry until the preview shows the block.
  await expect(async () => {
    await page.getByRole('button', { name: 'Preview', exact: true }).first().click()
    await expect(top).toBeAttached({ timeout: 5000 })
  }).toPass({ timeout: FIRST_HIT })
  return top
}

/** The computed width of the top row's Options cell (its second child). */
async function optionsCellWidth(top: Locator): Promise<number> {
  return top.evaluate(el => (el.children[1] as HTMLElement | undefined)?.getBoundingClientRect().width ?? 0)
}

test.describe('the « Calendar » block composes Locations tabs + Options / Calendar / Map / List (#5256)', () => {
  if (FIXTURE !== 'with-bookings') return

  // covers: T11
  test('Options shows its buttons in a wide block and folds to the ⚙︎ in a phone-wide one', async ({ page, baseURL }) => {
    test.setTimeout(300000)
    const base = baseURL || 'http://localhost:3000'
    await ensureBookingLocations(page, base, 2)
    await ensureAuthed(page, base)
    const { teamId, slug, headers } = await team(page, base)

    const layoutUrl = `${base}/api/teams/${teamId}/crouton-layouts/default`
    const before = await page.request.get(layoutUrl, { headers })
    const saved = before.ok() ? (await before.json().catch(() => null))?.tree ?? null : null
    try {
      const put = await page.request.put(layoutUrl, {
        headers,
        data: { tree: { renderer: 'panes', root: { type: 'leaf', blockId: 'bookings-calendar' } } },
      })
      expect(put.ok(), `layout PUT failed: ${put.status()} ${await put.text()}`).toBeTruthy()

      // Wide: the buttons, next to the tabs
      await page.setViewportSize(WIDE)
      let top = await openPreview(page, base, slug)
      expect(await optionsCellWidth(top)).toBeGreaterThan(0)
      await expect(top.getByRole('button', { name: 'Show cancelled' })).toBeVisible({ timeout: 60000 })
      // the ⚙︎ (aria-label « Options ») is in the DOM but hidden by the container query
      await expect(top.getByRole('button', { name: 'Options', exact: true })).toBeHidden()

      // Phone-wide: the ⚙︎ only
      await page.setViewportSize(PHONE)
      top = await openPreview(page, base, slug)
      expect(await optionsCellWidth(top)).toBeGreaterThan(0)
      await expect(top.getByRole('button', { name: 'Options', exact: true })).toBeVisible({ timeout: 60000 })
      await expect(top.getByRole('button', { name: 'Show cancelled' })).toBeHidden()

      // the arrangement under the top row: the calendar, then one scroll area holding the list
      const root = page.locator('[data-part-root]').first()
      await expect(root.locator(':scope > [data-part="calendar"]')).toBeAttached()
      await expect(root.locator(':scope > [data-part="scroll"]')).toBeAttached()
    }
    finally {
      if (saved) await page.request.put(layoutUrl, { headers, data: { tree: saved } }).catch(() => {})
    }
  })
})
