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
 *   T8 — on a fixed-box (data-crouton-fill) screen the admin frame runs to the
 *        screen's full height (`100lvh`), not to the small viewport, so on iOS
 *        Safari the page runs under the floating bottom bar; the admin viewport
 *        meta carries `viewport-fit=cover` (#5086). minimal: layout builder;
 *        with-pages: Pages workspace and under the page editor slide-over;
 *        with-bookings: Bookings.
 *   T9 — the other screens get the same full-height page-coloured layer (#5086):
 *        a scrolling admin page has a fixed `100lvh` backdrop behind its frame,
 *        and the ☰ menu slide-over and the page editor slide-over run to
 *        `100lvh` too. minimal: collection list + ☰ menu; with-pages: editor.
 *
 * Headless Chromium has no Safari toolbar: this measures the page-scroll
 * geometry Safari needs, not the bar itself (that is a manual iPhone check).
 */
import { test, expect, type Page } from '@playwright/test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { createRequire } from 'node:module'
import { collectionUrl, config, ensureAuthed, surfaceUrl, TEAM_FILE, FIXTURE } from './helpers'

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
 * The admin frame (`.crouton-doc-scroll`) against the screen's full height: a
 * fixed probe of `100lvh` (the large viewport — what is under Safari's floating
 * bar too). The frame must be fixed at the top and end at that height (#5086).
 */
const frameFill = (page: Page) => page.evaluate(() => {
  const frame = document.querySelector('.crouton-doc-scroll')
  const probe = document.createElement('div')
  probe.style.cssText = 'position:fixed;top:0;left:0;width:1px;height:100lvh;visibility:hidden;pointer-events:none'
  document.body.appendChild(probe)
  const screen = probe.getBoundingClientRect().height
  probe.remove()
  const r = frame?.getBoundingClientRect()
  return {
    position: frame ? getComputedStyle(frame).position : '',
    top: r?.top ?? -1,
    bottom: r?.bottom ?? -1,
    screen,
    innerHeight,
    viewport: document.querySelector('meta[name=viewport]')?.getAttribute('content') || ''
  }
})

async function expectFrameFillsScreen(page: Page, label: string): Promise<void> {
  const m = await frameFill(page)
  const info = `${label}: ${JSON.stringify(m)}`
  expect(m.position, info).toBe('fixed')
  expect(m.top, info).toBe(0)
  expect(Math.abs(m.bottom - m.screen), `${info} — the frame's bottom is the screen's full height`).toBeLessThanOrEqual(1)
  expect(m.bottom, info).toBeGreaterThanOrEqual(m.innerHeight)
  expect(m.viewport, info).toContain('viewport-fit=cover')
}

/**
 * A fixed layer against the screen's full height (`100lvh`): the frame's
 * `::before` backdrop (scrolling screens) or the last open dialog box (#5086).
 */
const layerFill = (page: Page, which: 'backdrop' | 'dialog') => page.evaluate((w) => {
  const probe = document.createElement('div')
  probe.style.cssText = 'position:fixed;top:0;left:0;width:1px;height:100lvh;visibility:hidden;pointer-events:none'
  document.body.appendChild(probe)
  const screen = probe.getBoundingClientRect().height
  probe.remove()
  if (w === 'backdrop') {
    const frame = document.querySelector('.crouton-doc-scroll')
    const s = frame ? getComputedStyle(frame, '::before') : null
    return { position: s?.position || '', top: parseFloat(s?.top || '-1'), bottom: parseFloat(s?.height || '-1'), background: s?.backgroundColor || '', screen }
  }
  const boxes = document.querySelectorAll('[data-slot=content][role=dialog]')
  const box = boxes[boxes.length - 1]
  const r = box?.getBoundingClientRect()
  return { position: box ? getComputedStyle(box).position : '', top: r?.top ?? -1, bottom: r?.bottom ?? -1, background: box ? getComputedStyle(box).backgroundColor : '', screen }
}, which)

async function expectLayerFillsScreen(page: Page, which: 'backdrop' | 'dialog', label: string): Promise<void> {
  const m = await layerFill(page, which)
  const info = `${label}: ${JSON.stringify(m)}`
  expect(m.position, info).toBe('fixed')
  expect(Math.abs(m.top), info).toBeLessThanOrEqual(1)
  expect(Math.abs(m.bottom - m.screen), `${info} — the layer reaches the screen's full height`).toBeLessThanOrEqual(1)
  expect(m.background, `${info} — the layer has the page colour`).not.toBe('rgba(0, 0, 0, 0)')
}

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
  test('the fixed admin frame runs to the screen\'s full height on the layout builder (#5086)', async ({ page }) => {
    test.setTimeout(240000)
    await page.setViewportSize(PHONE)
    await openAdminPage(page, base, `${base}/admin/${teamSlug()}/layout`)
    await expect(page.locator('[data-crouton-fill]').first()).toBeAttached({ timeout: 60000 })
    await expectFrameFillsScreen(page, 'layout builder')
  })

  // covers: T9
  test('a scrolling admin page and the ☰ menu run to the screen\'s full height (#5086)', async ({ page }) => {
    test.setTimeout(240000)
    await page.setViewportSize(PHONE)
    await openAdminPage(page, base, collectionUrl(base, teamSlug(), 'mainItems'))
    await expect(page.locator('.crouton-collection li').first()).toBeVisible({ timeout: 60000 })
    expect(await groupPosition(page), 'the page still scrolls itself').toBe('static')
    await expectLayerFillsScreen(page, 'backdrop', 'collection list backdrop')

    await page.locator('[data-slot=toggle]:visible').first().click() // the navbar's ☰ (any locale)
    await expect(page.locator('[data-slot=content][role=dialog]').last()).toBeVisible({ timeout: 30000 })
    await page.waitForTimeout(500) // slide-in animation
    await expectLayerFillsScreen(page, 'dialog', '☰ menu slide-over')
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

/** The fixture's local sqlite file (with-pages seeds a page there, as pill-on-top does). */
function openDb(): any {
  const dir = join(__dirname, '..', 'fixtures', FIXTURE)
  const req = createRequire(join(dir, 'package.json'))
  let mod: any
  try { mod = req('@libsql/client') }
  catch { mod = createRequire(__filename)('@libsql/client') }
  return mod.createClient({ url: `file:${join(dir, '.data', 'db', 'sqlite.db')}` })
}

const FRAME_SEED = 'frame-fill-seed'

if (FIXTURE === 'with-pages') test.describe('document scroll (with-pages)', () => {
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
      const title = 'Frame fill seed'
      await db.execute({
        sql: `insert into pages_pages (id, teamId, owner, parentId, path, depth, "order", title, slug, pageType, status, visibility, showInNavigation, translations, createdAt, updatedAt, createdBy, updatedBy)
              values (?, ?, ?, null, ?, 0, 0, ?, ?, 'regular', 'draft', 'public', 1, ?, ?, ?, ?, ?)`,
        args: [FRAME_SEED, t, u, `/${FRAME_SEED}`, title, FRAME_SEED, JSON.stringify({ en: { title, slug: FRAME_SEED } }), now, now, u, u]
      })
    }
    finally { db.close() }
  })

  test.afterAll(() => {
    const db = openDb()
    return db.execute({ sql: 'delete from pages_pages where id = ?', args: [FRAME_SEED] }).finally(() => db.close())
  })

  // covers: T8
  test('the fixed admin frame runs to the screen\'s full height on Pages and under the page editor (#5086)', async ({ page, baseURL }) => {
    test.setTimeout(240000)
    const base = baseURL || 'http://localhost:3000'
    await page.setViewportSize(PHONE)
    await openAdminPage(page, base, `${base}/admin/${teamSlug()}/workspace`)
    await expect(page.locator('[data-crouton-fill]').first()).toBeAttached({ timeout: 60000 })
    await expectFrameFillsScreen(page, 'pages workspace')

    // Open the seeded page: the editor slide-over (where the « + » insert sheet opens) sits over the
    // frame, and the frame under it still fills the screen. The sheet itself can't be opened in this
    // fixture: the seeded page's editor stays read-only (contenteditable=false), see PR #5089.
    await page.getByText('Frame fill seed', { exact: true }).first().click()
    const editor = page.locator('[data-slot=content][role=dialog]').last()
    await expect(editor).toBeVisible({ timeout: 60000 })
    await page.waitForTimeout(500) // slide-in animation
    await expectFrameFillsScreen(page, 'under the page editor')
    // covers: T9 — the editor slide-over itself runs to the screen's full height
    await expectLayerFillsScreen(page, 'dialog', 'page editor slide-over')
  })
})

if (FIXTURE === 'with-bookings') test.describe('document scroll (with-bookings)', () => {
  // covers: T8
  test('the fixed admin frame runs to the screen\'s full height on Bookings (#5086)', async ({ page, baseURL }) => {
    test.setTimeout(240000)
    const base = baseURL || 'http://localhost:3000'
    await page.setViewportSize(PHONE)
    await openAdminPage(page, base, surfaceUrl(base, teamSlug(), '/admin/{team}/bookings'))
    await expect(page.getByRole('button', { name: 'Open bookings tool' })).toBeVisible({ timeout: 120000 })
    await expect(page.locator('[data-crouton-fill]').first()).toBeAttached({ timeout: 60000 })
    await expectFrameFillsScreen(page, 'bookings')
  })
})
