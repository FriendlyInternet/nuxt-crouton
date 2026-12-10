/**
 * Document-scroll smoke (#4594). iOS Safari only runs content behind its bottom
 * bar (and shrinks the bar) when the PAGE itself scrolls. Nuxt UI's
 * UDashboardGroup is `fixed inset-0 overflow-hidden`, so below `lg` crouton-core
 * switches the admin layouts to page scrolling (`app/assets/css/admin-doc-scroll.css`):
 * the group goes `static`, the inner scrollers stop clipping, and the top bar
 * (panel navbar, or a `data-crouton-sticky-top` row) sticks to the top.
 *
 *   T1 — collection list at 390×844 scrolls the page, CollectionViewer's header
 *        row stays at the top, the last row ends at/above the user pill; the
 *        layout builder (opted out with `data-crouton-fill`) keeps the fixed
 *        group; at 1280×844 the group stays fixed and the page does not scroll.
 *   T2 — Team › Uiterlijk scrolls the page with the TabsPanel navbar pinned.
 *   T7 — a change there puts Save in the user pill's slide-out, fully on screen;
 *        saving shows the saved message and removes it (#4612).
 *   T8 — Safari's bottom-edge pick (the first fixed/sticky full-width box at the
 *        bottom middle) finds exactly one solid colour, equal to the colour
 *        actually painted at the bottom middle (the nearest solid background
 *        from the hit element up), on the fixed layout builder (phone, light +
 *        dark, desktop); on the page-scrolling collection list either no fixed
 *        box or that same colour (#5086).
 *
 * Headless Chromium has no Safari toolbar: this measures the page-scroll
 * geometry Safari needs, not the bar itself (that is a manual iPhone check).
 */
import { test, expect, type Page } from '@playwright/test'
import { readFileSync } from 'node:fs'
import { collectionUrl, ensureAuthed, TEAM_FILE, FIXTURE } from './helpers'

const PHONE = { width: 390, height: 844 }
const DESKTOP = { width: 1280, height: 844 }

function teamSlug(): string {
  return JSON.parse(readFileSync(TEAM_FILE, 'utf8')).slug
}

function headers(base: string) {
  return { Origin: base, Referer: `${base}/` }
}

async function teamId(page: Page, base: string, slug: string): Promise<string> {
  const res = await page.request.get(`${base}/api/auth/organization/list`, { headers: headers(base) })
  const orgs = res.ok() ? await res.json().catch(() => []) : []
  const id = (Array.isArray(orgs) ? orgs : []).find((o: any) => o.slug === slug)?.id
  expect(id, `team id for slug ${slug}`).toBeTruthy()
  return id
}

/** Top of the fixed user pill (`fixed left-3 bottom-…`). */
async function pillTop(page: Page): Promise<number> {
  const top = await page.evaluate(() => {
    const el = [...document.querySelectorAll<HTMLElement>('[class*="left-3"][class*="bottom-"]')]
      .find(e => getComputedStyle(e).position === 'fixed' && e.getBoundingClientRect().height > 0)
    return el ? el.getBoundingClientRect().top : null
  })
  expect(top, 'the floating user pill is on the page').not.toBeNull()
  return top as number
}

/** Make the fixture team the session's active team, and check it took (see pill-space spec). */
async function activateFixtureTeam(page: Page, base: string): Promise<void> {
  const id = await teamId(page, base, teamSlug())
  const res = await page.request.post(`${base}/api/auth/organization/set-active`, { headers: headers(base), data: { organizationId: id } })
  expect(res.ok(), `set-active failed: ${res.status()}`).toBeTruthy()
  const session = await (await page.request.get(`${base}/api/auth/get-session`, { headers: headers(base) })).json().catch(() => null)
  expect(session?.session?.activeOrganizationId, 'fixture team is the active team').toBe(id)
}

/**
 * Re-auth, make the fixture team active (auth.smoke's "create a second team"
 * leaves another team active, and Uiterlijk then hard-loads as "Access
 * Restricted" — #4601), refuse the login page loudly, then wait for the admin
 * layout's pill (see pill-space spec).
 */
async function openAdminPage(page: Page, base: string, url: string): Promise<void> {
  await ensureAuthed(page, base)
  await activateFixtureTeam(page, base)
  await page.goto(url, { waitUntil: 'domcontentloaded' })
  await page.waitForLoadState('networkidle').catch(() => {})
  await expect(page.getByRole('dialog', { name: 'Welcome back!' }), `landed on the login page at ${url}`).toBeHidden({ timeout: 5000 })
  await page.waitForFunction(() => [...document.querySelectorAll<HTMLElement>('[class*="left-3"][class*="bottom-"]')]
    .some(e => getComputedStyle(e).position === 'fixed' && e.getBoundingClientRect().height > 0), null, { timeout: 120000 })
}

const metrics = (page: Page) => page.evaluate(() => ({
  scrollHeight: document.scrollingElement!.scrollHeight,
  innerHeight,
  scrollY: window.scrollY
}))

async function scrollPageToEnd(page: Page): Promise<void> {
  await page.evaluate(async () => {
    window.scrollTo(0, document.scrollingElement!.scrollHeight)
    await new Promise(r => requestAnimationFrame(() => r(null)))
  })
}

/**
 * Simplified copy of WebKit `LocalFrameView::fixedContainerEdges` (Safari 26's
 * bar tint) for the bottom edge: hit-test the bottom middle (4px margin), walk
 * up, keep solid backgrounds of boxes at least 90% wide, and stop at the first
 * fixed/sticky full-width box. A transparent fixed frame yields `colors: []`,
 * which makes Safari sample pixels / keep an older colour (#5086). `painted` is
 * the colour the user sees there: the nearest solid background from the hit
 * element up (body's when every box is transparent).
 */
const bottomEdge = (page: Page) => page.evaluate(() => {
  const minW = 0.9 * innerWidth
  const colors: string[] = []
  let container = false
  let painted = ''
  let el: Element | null = document.elementFromPoint(innerWidth / 2, innerHeight - 5)
  while (el && el !== document.documentElement) {
    const cs = getComputedStyle(el)
    const r = el.getBoundingClientRect()
    const bg = cs.backgroundColor
    const solid = !!bg && bg !== 'rgba(0, 0, 0, 0)' && bg !== 'transparent'
    if (solid && !painted) painted = bg
    if (solid && r.width >= minW && r.width > 10 && r.height > 10 && !colors.includes(bg)) colors.push(bg)
    if ((cs.position === 'fixed' || cs.position === 'sticky') && r.width >= minW) {
      container = true
      break
    }
    el = el.parentElement
  }
  return { container, colors, painted: painted || getComputedStyle(document.body).backgroundColor }
})

const groupPosition = (page: Page) => page.locator('.crouton-doc-scroll').first()
  .evaluate(el => getComputedStyle(el).position)

if (FIXTURE === 'minimal') test.describe('document scroll (minimal)', () => {
  test.describe.configure({ mode: 'serial' })

  const created: string[] = []
  let base = 'http://localhost:3000'
  let tid = ''

  test.beforeAll(async ({ browser, baseURL }) => {
    base = baseURL || base
    const page = await browser.newPage()
    await ensureAuthed(page, base)
    tid = await teamId(page, base, teamSlug())
    for (let i = 1; i <= 30; i++) {
      const res = await page.request.post(`${base}/api/teams/${tid}/main-items`, {
        headers: headers(base),
        data: { name: `docscroll seed ${i} ${Date.now()}` }
      })
      expect(res.ok(), `seed row failed: ${res.status()} ${await res.text()}`).toBeTruthy()
      const body = await res.json().catch(() => ({}))
      if (body?.id) created.push(body.id)
    }
    await page.close()
  })

  test.afterAll(async ({ browser }) => {
    if (!created.length) return
    const page = await browser.newPage()
    for (const id of created) {
      await page.request.delete(`${base}/api/teams/${tid}/main-items/${id}`, { headers: headers(base) }).catch(() => {})
    }
    await page.close()
  })

  // covers: T1
  test('collection list scrolls the page with a sticky header; opted-out builder and desktop keep the fixed box', async ({ page }) => {
    test.setTimeout(240000)
    const slug = teamSlug()
    await page.setViewportSize(PHONE)
    await openAdminPage(page, base, collectionUrl(base, slug, 'mainItems'))
    await expect(page.locator('.crouton-collection li').first()).toBeVisible({ timeout: 60000 })

    const before = await metrics(page)
    expect(before.scrollHeight, 'the page itself scrolls').toBeGreaterThan(before.innerHeight)
    await scrollPageToEnd(page)
    const after = await metrics(page)
    expect(after.scrollY, 'window scrolled').toBeGreaterThan(0)

    const header = page.locator('[data-crouton-sticky-top]').first()
    await expect(header).toBeVisible()
    const headerTop = await header.evaluate(el => el.getBoundingClientRect().top)
    expect(Math.abs(headerTop)).toBeLessThanOrEqual(1)

    const lastRow = await page.evaluate(() => {
      const rows = document.querySelectorAll('.crouton-collection li')
      return rows[rows.length - 1]!.getBoundingClientRect().bottom
    })
    expect(lastRow).toBeLessThanOrEqual(await pillTop(page))

    // The layout builder opts out (data-crouton-fill): the group stays fixed.
    await page.goto(`${base}/admin/${slug}/layout`, { waitUntil: 'domcontentloaded' })
    await page.waitForLoadState('networkidle').catch(() => {})
    await expect(page.locator('[data-crouton-fill]').first()).toBeAttached({ timeout: 60000 })
    expect(await groupPosition(page)).toBe('fixed')

    // Desktop: unchanged — fixed group, the page does not scroll.
    await page.setViewportSize(DESKTOP)
    await page.goto(collectionUrl(base, slug, 'mainItems'), { waitUntil: 'domcontentloaded' })
    await page.waitForLoadState('networkidle').catch(() => {})
    // desktop shows the table layout, not list rows
    await expect(page.getByText(/docscroll seed/).first()).toBeVisible({ timeout: 60000 })
    expect(await groupPosition(page)).toBe('fixed')
    const desk = await metrics(page)
    expect(desk.scrollHeight).toBe(desk.innerHeight)
  })

  // covers: T8
  test('the fixed admin frame gives Safari\'s bottom edge one solid screen colour (#5086)', async ({ page }) => {
    test.setTimeout(240000)
    const slug = teamSlug()
    const layoutUrl = `${base}/admin/${slug}/layout`
    const waitFill = () => expect(page.locator('[data-crouton-fill]').first()).toBeAttached({ timeout: 60000 })
    const expectSolid = async (label: string) => {
      const edge = await bottomEdge(page)
      expect(edge.container, `${label}: a fixed box at the bottom edge`).toBe(true)
      expect(edge.colors, `${label}: one solid colour equal to the colour painted at the bottom middle`).toEqual([edge.painted])
    }

    // (a) phone, light
    await page.setViewportSize(PHONE)
    await openAdminPage(page, base, layoutUrl)
    await waitFill()
    await expectSolid('phone light')

    // (b) phone, dark
    await page.emulateMedia({ colorScheme: 'dark' })
    await page.reload({ waitUntil: 'domcontentloaded' })
    await page.waitForLoadState('networkidle').catch(() => {})
    await waitFill()
    await expectSolid('phone dark')

    // (c) desktop
    await page.setViewportSize(DESKTOP)
    await page.reload({ waitUntil: 'domcontentloaded' })
    await page.waitForLoadState('networkidle').catch(() => {})
    await waitFill()
    await expectSolid('desktop')

    // (d) phone, page-scrolling collection list: no fixed box, or the same colour
    await page.setViewportSize(PHONE)
    await page.goto(collectionUrl(base, slug, 'mainItems'), { waitUntil: 'domcontentloaded' })
    await page.waitForLoadState('networkidle').catch(() => {})
    await expect(page.locator('.crouton-collection li').first()).toBeVisible({ timeout: 60000 })
    const list = await bottomEdge(page)
    expect(!list.container || (list.colors.length === 1 && list.colors[0] === list.painted),
      `collection list bottom edge: ${JSON.stringify(list)}`).toBe(true)
  })

  // covers: T2
  test('Uiterlijk scrolls the page with the navbar pinned', async ({ page }) => {
    test.setTimeout(240000)
    await page.setViewportSize(PHONE)
    await openAdminPage(page, base, `${base}/admin/${teamSlug()}/team/look-and-feel`)
    await expect(page.getByTestId('team-theme-controls')).toBeVisible({ timeout: 60000 })

    await scrollPageToEnd(page)
    expect((await metrics(page)).scrollY, 'window scrolled').toBeGreaterThan(0)
    const navbar = page.locator('[data-crouton-sticky-top]').first()
    const navTop = await navbar.evaluate(el => el.getBoundingClientRect().top)
    expect(Math.abs(navTop)).toBeLessThanOrEqual(1)
  })

  // covers: T7
  test('Uiterlijk: Save sits in the page bar, fully on screen, and saving disables it', async ({ page }) => {
    test.setTimeout(240000)
    await page.setViewportSize(PHONE)
    await openAdminPage(page, base, `${base}/admin/${teamSlug()}/team/look-and-feel`)
    await expect(page.getByTestId('team-theme-controls')).toBeVisible({ timeout: 60000 })

    // Make a change so Save enables (retry: the saved theme can reset the first click).
    await page.waitForLoadState('networkidle').catch(() => {})
    const bar = page.locator('[data-crouton-sticky-top]').first()
    const save = bar.getByRole('button', { name: 'Save' })
    await expect(async () => {
      const current = await page.getByText(/Main color · /).first().textContent().catch(() => '')
      const color = /red/i.test(current || '') ? 'blue' : 'red'
      await page.locator(`button[title="${color}"]`).first().click()
      await expect(save).toBeEnabled({ timeout: 3000 })
    }).toPass({ timeout: 60000 })

    // No floating bar, and the whole Save button is inside the viewport.
    await expect(page.locator('.sticky.bottom-4')).toHaveCount(0)
    const box = await save.boundingBox()
    expect(box, 'Save has a box').not.toBeNull()
    expect(box!.x).toBeGreaterThanOrEqual(0)
    expect(box!.y).toBeGreaterThanOrEqual(0)
    expect(box!.x + box!.width).toBeLessThanOrEqual(PHONE.width)
    expect(box!.y + box!.height).toBeLessThanOrEqual(PHONE.height)

    await save.click()
    await expect(save).toBeDisabled({ timeout: 30000 })
  })
})
