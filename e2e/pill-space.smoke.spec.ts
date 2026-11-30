/**
 * Pill-space smoke (#4571, keeps #2745 fixed). Below `lg` the admin layouts set
 * `--crouton-pill-space` and use it as END padding on the page-level content —
 * not as padding on the layout's outer box, which left an empty band under
 * every page. Since #4594 admin pages scroll the PAGE itself below `lg` (so iOS
 * Safari can run content behind its bottom bar): at 390×844 the page must
 * scroll, and after scrolling it to the end the last item must sit clear of the
 * floating user pill. Opted-out tools (`data-crouton-fill`, e.g. the pages
 * workspace) keep their own scroller, so T6 still scrolls that.
 *
 *   minimal     — T1 collection list (list + grid; a layout-pane collection gets
 *                 no space; 1280 unchanged), T2 Uiterlijk (+ save bar), T3 /super-admin
 *   with-assets — T5 media grid scrolls in its panel body
 *   with-pages  — T6 pages workspace sidebar list
 *
 * Re-authenticates per test (auth.smoke signs the saved session out) and waits
 * for the page itself before looking for scrollers. Rows the app has no create API for (assets without a
 * real upload, pages) and the super-admin flag are written straight into the
 * fixture's local sqlite file, then removed again.
 */
import { test, expect, type Locator, type Page } from '@playwright/test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { createRequire } from 'node:module'
import { collectionUrl, config, ensureAuthed, TEAM_FILE, FIXTURE } from './helpers'

const PHONE = { width: 390, height: 844 }
const DESKTOP = { width: 1280, height: 844 }
const FIXTURE_DIR = join(__dirname, '..', 'fixtures', FIXTURE)
const DB_FILE = join(FIXTURE_DIR, '.data', 'db', 'sqlite.db')

function teamSlug(): string {
  return JSON.parse(readFileSync(TEAM_FILE, 'utf8')).slug
}

function headers(base: string) {
  return { Origin: base, Referer: `${base}/` }
}

/** A libsql client on the fixture's local db (resolved from the fixture, like the app does). */
function openDb(): any {
  const req = createRequire(join(FIXTURE_DIR, 'package.json'))
  let mod: any
  try { mod = req('@libsql/client') }
  catch { mod = createRequire(__filename)('@libsql/client') }
  return mod.createClient({ url: `file:${DB_FILE}` })
}

async function teamId(page: Page, base: string, slug: string): Promise<string> {
  const res = await page.request.get(`${base}/api/auth/organization/list`, { headers: headers(base) })
  const orgs = res.ok() ? await res.json().catch(() => []) : []
  const id = (Array.isArray(orgs) ? orgs : []).find((o: any) => o.slug === slug)?.id
  expect(id, `team id for slug ${slug}`).toBeTruthy()
  return id
}

/** Make the fixture team the session's active team, and check it took. */
async function activateFixtureTeam(page: Page, base: string): Promise<void> {
  const id = await teamId(page, base, teamSlug())
  const res = await page.request.post(`${base}/api/auth/organization/set-active`, { headers: headers(base), data: { organizationId: id } })
  expect(res.ok(), `set-active failed: ${res.status()}`).toBeTruthy()
  const session = await (await page.request.get(`${base}/api/auth/get-session`, { headers: headers(base) })).json().catch(() => null)
  expect(session?.session?.activeOrganizationId, 'fixture team is the active team').toBe(id)
}

/** Top of the fixed user pill (`fixed left-3 bottom-…`), 788 at an 844px viewport. */
async function pillTop(page: Page): Promise<number> {
  const top = await page.evaluate(() => {
    const el = [...document.querySelectorAll<HTMLElement>('[class*="left-3"][class*="bottom-"]')]
      .find(e => getComputedStyle(e).position === 'fixed' && e.getBoundingClientRect().height > 0)
    return el ? el.getBoundingClientRect().top : null
  })
  expect(top, 'the floating user pill is on the page').not.toBeNull()
  return top as number
}

/**
 * Open an admin page and wait for the page itself — not for a data-dependent
 * selector. CI's first failures (#4590) all sat 120 s on a selector while the
 * page showed the login dialog (the saved session had been signed out by
 * auth.smoke), so: re-auth, refuse the login page loudly, then wait for the
 * admin layout's floating user pill, which renders with or without rows.
 *
 * Also make the fixture team the ACTIVE team first (#4601): auth.smoke's
 * "create a second team" leaves the newest team active for the user's later
 * sessions, and a hard load of /admin/<fixture team>/… while another team is
 * active rendered Uiterlijk as "Access Restricted" and the media grid as the
 * empty state (server-rendered for the other team).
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

async function wheelOver(page: Page, loc: Locator, turns = 40): Promise<void> {
  const box = await loc.boundingBox()
  expect(box, 'scroll container has a box').not.toBeNull()
  await page.mouse.move(box!.x + box!.width / 2, box!.y + Math.min(box!.height / 2, 300))
  for (let i = 0; i < turns; i++) await page.mouse.wheel(0, 600)
  await page.waitForTimeout(300)
}

/** The page itself scrolls (document scrolling, #4594) — not an inner box. */
async function expectPageScrolls(page: Page): Promise<void> {
  const m = await page.evaluate(() => ({ sh: document.scrollingElement!.scrollHeight, ih: innerHeight }))
  expect(m.sh, 'the page itself scrolls (scrollHeight > innerHeight)').toBeGreaterThan(m.ih)
}

async function scrollPageToEnd(page: Page): Promise<void> {
  await page.evaluate(async () => {
    window.scrollTo(0, document.scrollingElement!.scrollHeight)
    await new Promise(r => requestAnimationFrame(() => r(null)))
  })
}

const bottom = (loc: Locator) => loc.evaluate(el => el.getBoundingClientRect().bottom)
const padBottom = (loc: Locator) => loc.evaluate(el => getComputedStyle(el).paddingBottom)
const lastChildBottom = (loc: Locator) => loc.evaluate(el => el.lastElementChild!.getBoundingClientRect().bottom)

// Each block registers only on its own fixture (like tab-rows.smoke.spec.ts).
if (FIXTURE === 'minimal') test.describe('pill space (minimal)', () => {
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
        data: { name: `pill seed ${i} ${Date.now()}` }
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
  test('collection list scrolls the page; last row clears the pill; panes and desktop get no space', async ({ page }) => {
    test.setTimeout(240000)
    const slug = teamSlug()
    await page.setViewportSize(PHONE)
    await openAdminPage(page, base, collectionUrl(base, slug, 'mainItems'))

    const viewer = page.locator('div.min-h-0.overflow-auto:has(> .crouton-collection)').first()
    await expect(viewer).toBeVisible({ timeout: 60000 })
    await expect(page.locator('.crouton-collection [data-slot=body] > *').first()).toBeVisible({ timeout: 60000 })

    // List layout (the phone default)
    await expectPageScrolls(page)
    await scrollPageToEnd(page)
    const listBody = viewer.locator(':scope > .crouton-collection > [data-slot=root] > [data-slot=body]')
    const lastRow = await listBody.evaluate((el) => {
      const items = el.querySelectorAll('li, [role=listitem], [data-slot=item]')
      const last = items.length ? items[items.length - 1]! : el.lastElementChild!
      return last.getBoundingClientRect().bottom
    })
    expect(lastRow).toBeLessThanOrEqual(await pillTop(page))

    // Grid layout, picked from the phone layout menu
    await page.getByRole('button', { name: 'Change layout' }).first().click()
    await page.getByRole('menuitem', { name: 'Grid' }).first().click()
    const grid = viewer.locator(':scope > .crouton-collection > div:not([data-slot])').first()
    await expect(grid).toBeVisible({ timeout: 30000 })
    await expectPageScrolls(page)
    await scrollPageToEnd(page)
    const lastCard = await grid.evaluate((el) => {
      const g = el.querySelector('.grid') || el
      return g.lastElementChild!.getBoundingClientRect().bottom
    })
    expect(lastCard).toBeLessThanOrEqual(await pillTop(page))

    // A collection embedded in a layout pane gets no end space
    const layoutUrl = `${base}/api/teams/${tid}/crouton-layouts/default`
    const before = await page.request.get(layoutUrl, { headers: headers(base) })
    const saved = before.ok() ? (await before.json().catch(() => null))?.tree ?? null : null
    try {
      const put = await page.request.put(layoutUrl, {
        headers: headers(base),
        data: { tree: { renderer: 'panes', root: { type: 'leaf', blockId: 'collection-list', config: { collection: 'mainItems', heading: 'Items' } } } }
      })
      expect(put.ok(), `layout PUT failed: ${put.status()} ${await put.text()}`).toBeTruthy()
      await page.goto(`${base}/admin/${slug}/layout`, { waitUntil: 'domcontentloaded' })
      await page.waitForLoadState('networkidle').catch(() => {})
      const paneBody = page.locator('.crouton-collection > [data-slot=root] > [data-slot=body]').first()
      await expect(paneBody).toBeAttached({ timeout: 60000 })
      expect(await padBottom(paneBody)).toBe('0px')
    }
    finally {
      // The PUT rejects `tree: null`, so with nothing saved before the one-pane tree stays.
      if (saved) await page.request.put(layoutUrl, { headers: headers(base), data: { tree: saved } }).catch(() => {})
    }

    // Desktop: no pill space anywhere
    await page.setViewportSize(DESKTOP)
    await page.goto(collectionUrl(base, slug, 'mainItems'), { waitUntil: 'domcontentloaded' })
    await page.waitForLoadState('networkidle').catch(() => {})
    await expect(viewer).toBeVisible({ timeout: 60000 })
    const box = page.locator('div.flex-1.min-h-0.overflow-hidden:has(.crouton-collection)').first()
    expect(await padBottom(box)).toBe('0px')
    expect(await padBottom(viewer)).toBe('0px')
    const outer = viewer.locator(':scope > .crouton-collection > *').first()
    const outerTarget = await outer.evaluate(el =>
      el.matches('[data-slot=root]') ? getComputedStyle(el.querySelector(':scope > [data-slot=body]')!).paddingBottom : getComputedStyle(el).paddingBottom)
    expect(outerTarget).toBe('0px')
  })

  // covers: T2
  test('Uiterlijk scrolls the page; last card and the save bar clear the pill', async ({ page }) => {
    test.setTimeout(240000)
    await page.setViewportSize(PHONE)
    await openAdminPage(page, base, `${base}/admin/${teamSlug()}/team/look-and-feel`)
    await expect(page.getByTestId('team-theme-controls')).toBeVisible({ timeout: 60000 })

    const body = page.locator('[data-slot=body]:has([data-testid=team-theme-controls])').last()
    await expectPageScrolls(page)
    await scrollPageToEnd(page)
    expect(await lastChildBottom(body)).toBeLessThanOrEqual(await pillTop(page))

    // Make a change so the sticky save bar appears. Retry: the saved theme can land after
    // the first click and reset the local choice.
    await page.waitForLoadState('networkidle').catch(() => {})
    const bar = page.locator('.sticky.bottom-4').first()
    await expect(async () => {
      const current = await page.getByText(/Main color · /).first().textContent().catch(() => '')
      const color = /red/i.test(current || '') ? 'blue' : 'red'
      await page.locator(`button[title="${color}"]`).first().click()
      await expect(bar).toBeVisible({ timeout: 3000 })
    }).toPass({ timeout: 60000 })
    await scrollPageToEnd(page)
    expect(await bottom(bar)).toBeLessThanOrEqual(await pillTop(page))
  })

  // covers: T3
  test('/super-admin scrolls the page; last child clears the pill', async ({ page }) => {
    test.setTimeout(240000)
    const db = openDb()
    await db.execute({ sql: 'update user set superAdmin = 1 where email = ?', args: [config.testUser.email] })
    try {
      await page.setViewportSize(PHONE)
      await openAdminPage(page, base, `${base}/super-admin`)
      const scroller = page.locator('[data-slot=root] > div.flex-1.overflow-y-auto:not([data-slot])').first()
      await expect(scroller).toBeVisible({ timeout: 60000 })
      await expect(scroller.locator(':scope > *').first()).toBeAttached({ timeout: 60000 })
      await expectPageScrolls(page)
      await scrollPageToEnd(page)
      expect(await lastChildBottom(scroller)).toBeLessThanOrEqual(await pillTop(page))
    }
    finally {
      await db.execute({ sql: 'update user set superAdmin = 0 where email = ?', args: [config.testUser.email] })
      db.close()
    }
  })
})

/** ids, team and user for direct sqlite seeding. */
async function seedContext(db: any) {
  const team = await db.execute({ sql: 'select id from organization where slug = ?', args: [teamSlug()] })
  const user = await db.execute({ sql: 'select id from user where email = ?', args: [config.testUser.email] })
  const teamIdV = team.rows[0]?.id as string
  const userId = user.rows[0]?.id as string
  expect(teamIdV, 'fixture team row').toBeTruthy()
  expect(userId, 'fixture user row').toBeTruthy()
  return { teamId: teamIdV, userId, now: Math.floor(Date.now() / 1000) }
}

if (FIXTURE === 'with-assets') test.describe('pill space (with-assets)', () => {

  test.beforeAll(async ({ browser, baseURL }) => {
    const page = await browser.newPage()
    await ensureAuthed(page, baseURL || 'http://localhost:3000')
    await page.close()
    const db = openDb()
    try {
      const { teamId: t, userId: u, now } = await seedContext(db)
      for (let n = 1; n <= 40; n++) {
        await db.execute({
          sql: `insert into crouton_assets (id, teamId, owner, "order", userId, filename, pathname, contentType, size, uploadedAt, createdAt, updatedAt, createdBy, updatedBy)
                values (?, ?, ?, ?, ?, ?, ?, 'image/png', 68, ?, ?, ?, ?, ?)`,
          args: [`pill-seed-${n}`, t, u, n, u, `pill-seed-${n}.png`, `pill-seed-${n}.png`, now, now, now, u, u]
        })
      }
    }
    finally { db.close() }
  })

  test.afterAll(() => {
    const db = openDb()
    return db.execute(`delete from crouton_assets where id like 'pill-seed-%'`).finally(() => db.close())
  })

  // covers: T5
  test('media grid scrolls the page; last tile clears the pill', async ({ page, baseURL }) => {
    test.setTimeout(240000)
    const base = baseURL || 'http://localhost:3000'
    await page.setViewportSize(PHONE)
    await openAdminPage(page, base, `${base}/admin/${teamSlug()}/media`)

    const container = page.locator('[data-slot=body]:has(.crouton-collection)').first()
    await expect(container).toBeVisible({ timeout: 60000 })
    const lastTile = page.locator('.crouton-collection .grid > :last-child').first()
    await expect(lastTile).toBeAttached({ timeout: 60000 })
    await expectPageScrolls(page)
    await scrollPageToEnd(page)
    expect(await bottom(lastTile)).toBeLessThanOrEqual(await pillTop(page))

    await page.setViewportSize(DESKTOP)
    await page.reload({ waitUntil: 'domcontentloaded' })
    await page.waitForLoadState('networkidle').catch(() => {})
    await expect(container).toBeVisible({ timeout: 60000 })
    await expect(lastTile).toBeAttached({ timeout: 60000 })
    await wheelOver(page, container)
    expect(await bottom(lastTile)).toBeLessThanOrEqual(DESKTOP.height)
    expect(await padBottom(container)).toBe('0px')
  })
})

if (FIXTURE === 'with-pages') test.describe('pill space (with-pages)', () => {

  test.beforeAll(async ({ browser, baseURL }) => {
    const page = await browser.newPage()
    await ensureAuthed(page, baseURL || 'http://localhost:3000')
    await page.close()
    const db = openDb()
    try {
      const { teamId: t, userId: u, now } = await seedContext(db)
      for (let n = 1; n <= 30; n++) {
        const title = `Pill seed ${n}`
        const slug = `pill-seed-${n}`
        await db.execute({
          sql: `insert into pages_pages (id, teamId, owner, parentId, path, depth, "order", title, slug, pageType, status, visibility, showInNavigation, translations, createdAt, updatedAt, createdBy, updatedBy)
                values (?, ?, ?, null, ?, 0, ?, ?, ?, 'regular', 'draft', 'public', 1, ?, ?, ?, ?, ?)`,
          args: [slug, t, u, `/${slug}`, n, title, slug, JSON.stringify({ en: { title, slug } }), now, now, u, u]
        })
      }
    }
    finally { db.close() }
  })

  test.afterAll(() => {
    const db = openDb()
    return db.execute(`delete from pages_pages where id like 'pill-seed-%'`).finally(() => db.close())
  })

  // covers: T6
  test('workspace sidebar list reaches the bottom; its end clears the pill', async ({ page, baseURL }) => {
    test.setTimeout(240000)
    const base = baseURL || 'http://localhost:3000'
    await page.setViewportSize(PHONE)
    await openAdminPage(page, base, `${base}/admin/${teamSlug()}/workspace`)

    const list = page.locator(`[id$='-panel-pages-sidebar'] .flex-1.overflow-auto`).first()
    await expect(list).toBeVisible({ timeout: 60000 })
    await expect(page.getByText('Pill seed 1', { exact: true }).first()).toBeAttached({ timeout: 60000 })
    expect(Math.abs(await bottom(list) - PHONE.height)).toBeLessThanOrEqual(1)
    await wheelOver(page, list)
    const contentEnd = await list.evaluate(el => el.firstElementChild!.getBoundingClientRect().bottom)
    expect(contentEnd).toBeLessThanOrEqual(await pillTop(page))

    await page.setViewportSize(DESKTOP)
    await page.reload({ waitUntil: 'domcontentloaded' })
    await page.waitForLoadState('networkidle').catch(() => {})
    await expect(list).toBeVisible({ timeout: 60000 })
    expect(await bottom(list)).toBeLessThanOrEqual(DESKTOP.height)
    expect(await padBottom(list)).toBe('0px')
  })
})
