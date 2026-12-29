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
 * At phone width it also checks the owner's phone round: the tabs take the free width
 * (Options is only the ⚙︎ column), the week calendar row has no scroll of its own,
 * and in month view inside a 480 px-high box the last list item can still be
 * scrolled into view. Owner's phone round (16 Dec): in month view the month title row
 * sticks under the tabs row while the month grid (in no sticky box) scrolls away; and
 * with 8+ locations at 360 px the tabs are one sideways-scrolling row (as on main) and the
 * ⋯ menu holds only the manage items (owner's phone test, 16 Dec 18:11).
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
  // the top row sits in the block's sticky wrapper (#5256 sticky round)
  const top = page.locator('[data-part-root] > [data-part="sticky"] > [data-part="top"]').first()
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

      // the tabs take all the free width: Options is only the ⚙︎ column (2.5rem), no 40% share
      const cols = await top.evaluate((el) => {
        const [tabs, options] = [...el.children].map(c => (c as HTMLElement).getBoundingClientRect().width)
        return { row: el.getBoundingClientRect().width, tabs: tabs ?? 0, options: options ?? 0 }
      })
      expect(cols.options).toBeLessThanOrEqual(41)
      expect(cols.tabs).toBeGreaterThan(cols.row * 0.75)

      // the arrangement under the top row: the calendar, then one scroll area holding the list
      const root = page.locator('[data-part-root]').first()
      const calendarRow = root.locator(':scope > [data-part="sticky"] > [data-part="calendar"]')
      await expect(calendarRow).toBeAttached()
      await expect(root.locator(':scope > [data-part="scroll"]')).toBeAttached()

      // week view: the calendar row (and everything in it) has no scroll of its own
      const calendarScrolls = await calendarRow.evaluate((row) => {
        const els = [row, ...row.querySelectorAll('*')] as HTMLElement[]
        return els.filter((e) => {
          const y = getComputedStyle(e).overflowY
          return (y === 'auto' || y === 'scroll') && e.scrollHeight > e.clientHeight + 1
        }).length
      })
      expect(calendarScrolls).toBe(0)

      // month view in a 480 px-high box: the list stays reachable (the whole block scrolls as one)
      await root.evaluate((el) => { (el as HTMLElement).style.height = '480px' })
      await calendarRow.getByRole('button', { name: 'Switch between week and month' }).first().click()
      await expect(calendarRow.getByRole('button', { name: 'Switch between week and month' }).first()).toHaveAttribute('aria-expanded', 'true')
      const scroll = root.locator(':scope > [data-part="scroll"]')
      const lastItem = scroll.locator('*:visible').last()
      await lastItem.scrollIntoViewIfNeeded()
      await expect(lastItem).toBeInViewport()
      // the tabs row stays on top while the block scrolls
      const [rootTop, topTop] = await Promise.all([root.evaluate(e => e.getBoundingClientRect().top), top.evaluate(e => e.getBoundingClientRect().top)])
      expect(topTop).toBeGreaterThanOrEqual(rootTop - 1)

      // phone round (16 Dec): in month view the month title row (« décembre 2026 » + arrows)
      // sticks under the tabs row; the month grid is in no sticky box and scrolls away with the list
      const titleRow = root.getByRole('button', { name: 'Previous month' }).first().locator('xpath=../..')
      const grid = root.locator('[data-flat-month] table').first()
      expect(await titleRow.evaluate(e => getComputedStyle(e).position)).toBe('sticky')
      expect(await grid.evaluate((el) => {
        for (let e: Element | null = el; e && !e.hasAttribute('data-part-root'); e = e.parentElement) {
          if (getComputedStyle(e).position === 'sticky') return true
        }
        return false
      })).toBe(false)
      // one scroll for grid + list: the Map + List area has none of its own in month view
      expect(await scroll.evaluate(e => getComputedStyle(e).overflowY)).not.toMatch(/auto|scroll/)
      // scroll the block: the title stays right under the tabs row, the grid moves up
      await root.evaluate((el) => { (el as HTMLElement).style.height = '300px'; el.scrollTop = 0 })
      const rect = (l: Locator) => l.evaluate(e => ({ top: e.getBoundingClientRect().top, bottom: e.getBoundingClientRect().bottom }))
      const gridBefore = await rect(grid)
      const scrolled = await root.evaluate((el) => { el.scrollTop = 150; return el.scrollTop })
      expect(scrolled).toBeGreaterThan(0)
      await expect.poll(async () => (await rect(grid)).top).toBeLessThan(gridBefore.top - scrolled + 2)
      const [topRect, titleRect] = await Promise.all([rect(top), rect(titleRow)])
      expect(Math.abs(titleRect.top - topRect.bottom)).toBeLessThanOrEqual(2)
    }
    finally {
      if (saved) await page.request.put(layoutUrl, { headers, data: { tree: saved } }).catch(() => {})
    }
  })

  // #5907: the block draws no outer padding (the layout's gap gives it) and spaces its parts
  // with `--ui-layout-gap`, falling back to 12 px when the variable is unset
  // covers: T5
  test('the block has no outer padding and spaces its parts with the layout gap (12 px fallback)', async ({ page, baseURL }) => {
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

      await page.setViewportSize(WIDE)
      const top = await openPreview(page, base, slug)
      const root = page.locator('[data-part-root]').first()
      const sticky = root.locator(':scope > [data-part="sticky"]')
      const scroll = root.locator(':scope > [data-part="scroll"]')
      const px = (l: Locator, prop: string) => l.evaluate((e, p) => getComputedStyle(e).getPropertyValue(p), prop)

      // The preview box draws the layout scaled down (a CSS transform) when its area is narrower
      // than the layout, so getBoundingClientRect() gives scaled screen pixels while
      // getComputedStyle() gives layout pixels. Divide rect distances by this scale; it must be > 0.
      const scale = await root.evaluate(e => e.getBoundingClientRect().width / (e as HTMLElement).offsetWidth)
      expect(scale).toBeGreaterThan(0)

      // week view: the top row's first child starts at the block's left edge
      const [rootLeft, firstLeft] = await Promise.all([
        root.evaluate(e => e.getBoundingClientRect().left),
        top.evaluate(e => (e.children[0] as HTMLElement).getBoundingClientRect().left),
      ])
      expect(Math.abs(firstLeft - rootLeft) / scale).toBeLessThanOrEqual(1)
      expect(await px(top, 'padding-bottom')).toBe('12px')
      expect(await px(sticky, 'padding-bottom')).toBe('12px')
      // the List block (the scroll area's last element: the Map renders nothing while « Carte » is off)
      const listPadding = await scroll.evaluate((s) => {
        const cs = getComputedStyle(s.lastElementChild as HTMLElement)
        return [cs.paddingTop, cs.paddingRight, cs.paddingBottom, cs.paddingLeft]
      })
      expect(listPadding).toEqual(['0px', '0px', '0px', '0px'])

      // the fallback: with the variable unset the gap is still 12 px; a set value is followed
      await root.evaluate((e) => { (e as HTMLElement).style.setProperty('--ui-layout-gap', 'initial') })
      expect(await px(top, 'padding-bottom')).toBe('12px')
      await root.evaluate((e) => { (e as HTMLElement).style.setProperty('--ui-layout-gap', '20px') })
      expect(await px(top, 'padding-bottom')).toBe('20px')
      await root.evaluate((e) => { (e as HTMLElement).style.removeProperty('--ui-layout-gap') })

      // month view: the grid has no side margin; the list starts 12 px under it
      await root.evaluate((el) => { (el as HTMLElement).style.height = '300px' })
      const calendarRow = root.locator(':scope > [data-part="sticky"] > [data-part="calendar"]')
      await calendarRow.getByRole('button', { name: 'Switch between week and month' }).first().click()
      await expect(calendarRow.getByRole('button', { name: 'Switch between week and month' }).first()).toHaveAttribute('aria-expanded', 'true')
      const grid = root.locator('[data-flat-month] > :last-child').first()
      await expect(grid).toBeAttached()
      expect(await px(grid, 'margin-left')).toBe('0px')
      const { gridBottom, listTop } = await root.evaluate((e) => {
        const g = e.querySelector('[data-flat-month] > :last-child') as HTMLElement
        const s = e.querySelector(':scope > [data-part="scroll"]') as HTMLElement
        return { gridBottom: g.getBoundingClientRect().bottom, listTop: s.getBoundingClientRect().top }
      })
      expect(Math.abs((listTop - gridBottom) / scale - 12)).toBeLessThanOrEqual(1)

      // the month title still sticks right under the top row while the block scrolls
      const titleRow = root.getByRole('button', { name: 'Previous month' }).first().locator('xpath=../..')
      const scrolled = await root.evaluate((el) => { el.scrollTop = 150; return el.scrollTop })
      expect(scrolled).toBeGreaterThan(0)
      const bottomOf = (l: Locator) => l.evaluate(e => e.getBoundingClientRect().bottom)
      await expect.poll(async () => {
        const [topBottom, titleTop] = await Promise.all([bottomOf(top), titleRow.evaluate(e => e.getBoundingClientRect().top)])
        return Math.abs(titleTop - topBottom) / scale
      }).toBeLessThanOrEqual(2)
    }
    finally {
      if (saved) await page.request.put(layoutUrl, { headers, data: { tree: saved } }).catch(() => {})
    }
  })

  // owner phone test (16 Dec 18:11 Bangkok): locations that don't fit stay in one sideways row
  // (as on main, #4471) — not in the ⋯ menu, which holds only the manage items
  test('at 360 px the location tabs are one sideways-scrolling row; the ⋯ menu only manages', async ({ page, baseURL }) => {
    test.setTimeout(300000)
    const base = baseURL || 'http://localhost:3000'
    await ensureAuthed(page, base)
    const { teamId, slug, headers } = await team(page, base)
    // The locations this test adds are removed afterwards: specs share the fixture team, and
    // bookings-fullscreen (next in file order) sizes its phone month view for 3 locations.
    const locationsUrl = `${base}/api/teams/${teamId}/bookings-locations`
    const locationIds = async (): Promise<string[]> => {
      const res = await page.request.get(locationsUrl, { headers })
      const data = res.ok() ? await res.json().catch(() => []) : []
      return (Array.isArray(data) ? data : (data?.items ?? [])).map((l: any) => l.id as string)
    }
    const hadLocations = new Set(await locationIds())
    await ensureBookingLocations(page, base, 8)

    const layoutUrl = `${base}/api/teams/${teamId}/crouton-layouts/default`
    const before = await page.request.get(layoutUrl, { headers })
    const saved = before.ok() ? (await before.json().catch(() => null))?.tree ?? null : null
    try {
      const put = await page.request.put(layoutUrl, {
        headers,
        data: { tree: { renderer: 'panes', root: { type: 'leaf', blockId: 'bookings-calendar' } } },
      })
      expect(put.ok(), `layout PUT failed: ${put.status()} ${await put.text()}`).toBeTruthy()

      await page.setViewportSize(PHONE)
      const top = await openPreview(page, base, slug)
      const cell = top.locator(':scope > :first-child')
      // every location is a tab in the one row: « All » + 8 or more locations
      const tabs = cell.getByRole('tab')
      await expect.poll(() => tabs.count(), { timeout: 60000 }).toBeGreaterThanOrEqual(9)
      const total = await tabs.count()

      // they don't fit 360 px, so the row scrolls sideways — and never up or down
      const row = await tabs.first().evaluateHandle(e => e.closest('.overflow-x-auto'))
      expect(row.asElement(), 'scrolling row').toBeTruthy()
      const m = await row.evaluate((e: any) => ({ oy: getComputedStyle(e).overflowY, sw: e.scrollWidth, cw: e.clientWidth }))
      expect(m.oy, 'computed overflow-y').toBe('hidden')
      expect(m.sw, 'more tabs than fit, so it scrolls sideways').toBeGreaterThan(m.cw)

      // the row ends before the ⋯ and inside the tabs cell: no tab drawn past it, no stray bar
      const menuButton = cell.getByRole('button', { name: 'Location options' })
      await expect(menuButton).toBeVisible()
      const edges = await cell.evaluate((c) => {
        const box = c.getBoundingClientRect()
        const list = c.querySelector('.overflow-x-auto')!.getBoundingClientRect()
        const menu = c.querySelector('[aria-label="Location options"]')!.getBoundingClientRect()
        return { cellLeft: box.left, cellRight: box.right, rowLeft: list.left, rowRight: list.right, menuLeft: menu.left }
      })
      expect(edges.rowLeft, JSON.stringify(edges)).toBeGreaterThanOrEqual(edges.cellLeft - 0.5)
      expect(edges.rowRight, JSON.stringify(edges)).toBeLessThanOrEqual(edges.menuLeft + 0.5)
      expect(edges.menuLeft, JSON.stringify(edges)).toBeLessThanOrEqual(edges.cellRight)

      // picking the last location selects it, and it sits wholly inside the row
      await tabs.last().click()
      await expect(tabs.last()).toHaveAttribute('aria-selected', 'true')
      await expect.poll(() => tabs.last().evaluate((t) => {
        const r = t.getBoundingClientRect()
        const list = t.closest('.overflow-x-auto')!.getBoundingClientRect()
        return r.left >= list.left - 0.5 && r.right <= list.right + 0.5
      })).toBe(true)

      // the ⋯ menu holds only the manage items: one edit line per location, then « Add Location »
      await menuButton.click()
      const items = page.getByRole('menuitem')
      await expect(items.first()).toBeVisible()
      expect(await items.count()).toBe(total)
      await expect(items.last()).toHaveText(/Add Location/)
      await expect(page.getByRole('menuitem', { name: 'All', exact: true })).toHaveCount(0)
    }
    finally {
      if (saved) await page.request.put(layoutUrl, { headers, data: { tree: saved } }).catch(() => {})
      for (const id of await locationIds().catch(() => [] as string[])) {
        if (!hadLocations.has(id)) await page.request.delete(`${locationsUrl}/${id}`, { headers }).catch(() => {})
      }
    }
  })
})
