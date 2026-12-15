/**
 * Document-scroll smoke (#4594). iOS Safari only runs content behind its bottom
 * bar (and shrinks the bar) when the PAGE itself scrolls. Nuxt UI's
 * UDashboardGroup is `fixed inset-0 overflow-hidden`, so below `lg` crouton-core
 * switches the admin layouts to page scrolling (`app/assets/css/admin-doc-scroll.css`):
 * the group goes `static`, the inner scrollers stop clipping, and the top bar
 * (panel navbar, or a `data-crouton-sticky-top` row) sticks to the top.
 *
 *   T1 — collection list at 390×844 scrolls the page, CollectionViewer's header
 *        row stays at the top, the last row ends on screen (no pill floats
 *        over admin pages since #5194); the
 *        layout builder (opted out with `data-crouton-fill`) keeps the fixed
 *        group; at 1280×844 the group stays fixed and the page does not scroll.
 *   T2 — Team › Uiterlijk scrolls the page with the TabsPanel navbar pinned.
 *   T7 — a change there puts Save in the user pill's slide-out, fully on screen;
 *        saving shows the saved message and removes it (#4612).
 *   T8 — nothing lighter shows behind Safari's bottom bar (#5086): on phones,
 *        `html` and `body` have the admin frame's colour and exactly the colour
 *        the screen paints (light and dark), so whatever stops above the bar,
 *        the area under it matches the screen; Safari's bottom-edge pick finds
 *        that one colour on the fixed layout builder; the page editor
 *        slide-over runs past the bottom and the pick finds its own colour,
 *        not the overlay's, while its last item can still end on screen; the
 *        ☰ menu is exactly the screen's height, its list scrolls and its
 *        footer (the initials button, #5194) stays fully on screen and pads
 *        its end for the bar; a laptop keeps `html` untouched. minimal: layout builder,
 *        collection list, Members, ☰ menu; with-pages: Pages workspace + page
 *        editor; with-bookings: Bookings.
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

/** The bottom of the screen: the last item ends on screen; nothing floats over it (#5194). */
function screenBottom(page: Page): number {
  return page.viewportSize()!.height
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
 * sidebar's pill to be attached (on a phone it sits in the closed ☰ menu, #5194).
 */
async function openAdminPage(page: Page, base: string, url: string): Promise<void> {
  await ensureAuthed(page, base)
  await activateFixtureTeam(page, base)
  await page.goto(url, { waitUntil: 'domcontentloaded' })
  await page.waitForLoadState('networkidle').catch(() => {})
  await expect(page.getByRole('dialog', { name: 'Welcome back!' }), `landed on the login page at ${url}`).toBeHidden({ timeout: 5000 })
  await expect(page.getByTestId('user-pill').first()).toBeAttached({ timeout: 120000 })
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

const NO_COLOUR = 'rgba(0, 0, 0, 0)'
const DIALOG_SELECTOR = '[data-slot=content][role=dialog]'

/** The colours of `html`, `body` and the admin frame. */
const pageColours = (page: Page) => page.evaluate(() => {
  const bg = (el: Element | null) => el ? getComputedStyle(el).backgroundColor : ''
  return {
    html: bg(document.documentElement),
    body: bg(document.body),
    frame: bg(document.querySelector('.crouton-doc-scroll')),
    innerHeight
  }
})

/** The first solid background of a screen-sized box above the bottom middle point, below `body`. */
const screenColour = (page: Page) => page.evaluate((none) => {
  for (let s: Element | null = document.elementFromPoint(innerWidth / 2, innerHeight - 5); s && s !== document.body; s = s.parentElement) {
    const r = s.getBoundingClientRect()
    const colour = getComputedStyle(s).backgroundColor
    if (colour !== none && r.width >= 0.9 * innerWidth && r.height >= innerHeight / 2) return colour
  }
  return ''
}, NO_COLOUR)

/** Simplified WebKit bottom-edge pick: walk up from the bottom middle, stop at the first fixed/sticky full-width box. */
const bottomEdge = (page: Page) => page.evaluate(({ none, selector }) => {
  const minW = 0.9 * innerWidth
  const colors: string[] = []
  let container: Element | null = null
  for (let el: Element | null = document.elementFromPoint(innerWidth / 2, innerHeight - 5); el && el !== document.documentElement; el = el.parentElement) {
    const cs = getComputedStyle(el)
    const r = el.getBoundingClientRect()
    const wide = r.width >= minW
    if (cs.backgroundColor !== none && wide && r.width > 10 && r.height > 10 && !colors.includes(cs.backgroundColor)) colors.push(cs.backgroundColor)
    if ((cs.position === 'fixed' || cs.position === 'sticky') && wide) { container = el; break }
  }
  const boxes = document.querySelectorAll(selector)
  const dialog = boxes[boxes.length - 1] || null
  return { container: !!container, containerIsDialog: !!dialog && container === dialog, colors }
}, { none: NO_COLOUR, selector: DIALOG_SELECTOR })

/** The last open slide-over: its bottom, its colour, and where its content ends once scrolled to the end. */
const dialogBox = (page: Page) => page.evaluate((selector) => {
  const boxes = document.querySelectorAll(selector)
  const dialog = boxes[boxes.length - 1]
  if (!dialog) return { dialogBottom: -1, dialogBg: '', contentEnd: -1, scrollerBottom: -1, footerTop: -1, footerBottom: -1 }
  const base = { dialogBottom: dialog.getBoundingClientRect().bottom, dialogBg: getComputedStyle(dialog).backgroundColor }
  // where the slide-over's content ends: its own scroller scrolled to the end (☰ list), else its inner box
  const scroller = dialog.querySelector<HTMLElement>(':scope > [data-slot=body]')
  if (!scroller) {
    const inner = dialog.querySelector(':scope > div')
    return { ...base, contentEnd: inner ? inner.getBoundingClientRect().bottom : -1, scrollerBottom: -1, footerTop: -1, footerBottom: -1 }
  }
  scroller.scrollTop = scroller.scrollHeight
  const last = scroller.lastElementChild
  const footer = dialog.querySelector(':scope > [data-slot=footer]')?.getBoundingClientRect()
  return { ...base, contentEnd: last ? last.getBoundingClientRect().bottom : -1, scrollerBottom: scroller.getBoundingClientRect().bottom, footerTop: footer ? footer.top : -1, footerBottom: footer ? footer.bottom : -1 }
}, DIALOG_SELECTOR)

/**
 * What sits behind Safari's bottom bar (#5086): the colours of `html`, `body`
 * and the admin frame, plus a simplified copy of WebKit's bottom-edge pick
 * (`LocalFrameView::fixedContainerEdges`, Safari 26's bar tint): hit-test the
 * bottom middle, walk up, keep solid backgrounds of boxes at least 90% wide,
 * stop at the first fixed/sticky full-width box. Also `screen`: the colour the
 * screen actually paints there (the first solid background of a screen-sized box
 * — ≥90% wide, ≥half as tall — above the bottom middle point, below `body`), and the last open dialog box (a slide-over) —
 * its bottom, its colour, and where its content ends once scrolled to the end.
 * Assembled from the four small reads above, in the same order as before (the
 * slide-over's list is scrolled last).
 */
async function behindBar(page: Page) {
  const colours = await pageColours(page)
  const screen = await screenColour(page)
  const edge = await bottomEdge(page)
  const dialog = await dialogBox(page)
  return { ...colours, screen, ...edge, ...dialog }
}

/** `html` and `body` carry the frame's colour, so no lighter strip shows under Safari's bar (#5086). */
async function expectPageColourBehindBar(page: Page, label: string): Promise<void> {
  const m = await behindBar(page)
  const info = `${label}: ${JSON.stringify(m)}`
  expect(m.frame, `${info} — the frame has a colour`).not.toBe('rgba(0, 0, 0, 0)')
  expect(m.body, `${info} — body has the frame's colour`).toBe(m.frame)
  expect(m.html, `${info} — html has the frame's colour`).toBe(m.frame)
  expect(m.screen, `${info} — the screen paints a colour at the bottom`).not.toBe('')
  expect(m.body, `${info} — body has exactly the colour the screen paints`).toBe(m.screen)
}

/** The open slide-over reaches the bottom, and the bottom edge shows its colour, not the overlay's (#5086). */
async function expectDialogReachesBottom(page: Page, label: string): Promise<void> {
  const m = await behindBar(page)
  const info = `${label}: ${JSON.stringify(m)}`
  expect(m.dialogBg, `${info} — the slide-over has a solid colour`).not.toBe('rgba(0, 0, 0, 0)')
  // runs past the bottom by --crouton-under-bar (8rem at least), so it still reaches the screen edge under Safari's bar
  expect(m.dialogBottom, `${info} — the slide-over runs past the bottom`).toBeGreaterThanOrEqual(m.innerHeight + 127)
  expect(m.containerIsDialog, `${info} — the bottom edge is the slide-over`).toBe(true)
  expect(m.colors, `${info} — the bottom edge shows the slide-over's colour`).toContain(m.dialogBg)
  // a scroller of its own runs to the panel's bottom (under the bar); either way the content can end on screen
  if (m.scrollerBottom >= 0) expect(m.scrollerBottom, `${info} — the list scrolls under the bar`).toBeGreaterThanOrEqual(m.dialogBottom - 1)
  expect(m.contentEnd, `${info} — the content has an end`).toBeGreaterThan(0)
  expect(m.contentEnd, `${info} — the last item can be scrolled clear of the bar`).toBeLessThanOrEqual(m.innerHeight + 1)
}

/**
 * The ☰ menu (#5194, #5086): exactly as tall as the screen, its footer (the user pill) is the panel's last
 * box, fully on screen, and carries the space under Safari's bar as bottom padding; the bottom edge shows
 * the panel's colour, not the overlay's.
 */
async function expectMenuFitsScreen(page: Page, label: string): Promise<void> {
  const m = await behindBar(page)
  const info = `${label}: ${JSON.stringify(m)}`
  expect(m.dialogBg, `${info} — the panel has a solid colour`).not.toBe('rgba(0, 0, 0, 0)')
  expect(Math.abs(m.dialogBottom - m.innerHeight), `${info} — the panel is exactly as tall as the screen`).toBeLessThanOrEqual(1)
  expect(m.containerIsDialog, `${info} — the bottom edge is the panel`).toBe(true)
  expect(m.colors, `${info} — the bottom edge shows the panel's colour`).toContain(m.dialogBg)
  expect(m.footerTop, `${info} — the panel has a footer`).toBeGreaterThan(0)
  expect(m.footerBottom, `${info} — the footer is the panel's last box`).toBeGreaterThanOrEqual(m.dialogBottom - 1)
  expect(m.scrollerBottom, `${info} — the list ends above the footer`).toBeLessThanOrEqual(m.footerTop + 1)
  expect(m.contentEnd, `${info} — the last item can be scrolled clear of the footer`).toBeLessThanOrEqual(m.footerTop + 1)
  const footerPad = await page.locator(`${DIALOG_SELECTOR} > [data-slot=footer]`).last()
    .evaluate(el => parseFloat(getComputedStyle(el).paddingBottom))
  expect(footerPad, `${info} — the footer pads its end (the space under Safari's bar)`).toBeGreaterThanOrEqual(11)
}

/** The initials button in the ☰ footer is fully on screen. */
async function expectMenuPillOnScreen(page: Page, label: string): Promise<void> {
  const pill = page.locator(`${DIALOG_SELECTOR} > [data-slot=footer] [data-testid="user-pill"]`).last()
  await expect(pill, `${label}: the initials button is in the ☰ footer`).toBeVisible()
  const r = await pill.evaluate((el) => {
    const b = el.getBoundingClientRect()
    return { top: b.top, bottom: b.bottom, left: b.left, right: b.right, innerHeight, innerWidth }
  })
  const info = `${label}: ${JSON.stringify(r)}`
  expect(r.top, `${info} — top on screen`).toBeGreaterThanOrEqual(0)
  expect(r.left, `${info} — left on screen`).toBeGreaterThanOrEqual(0)
  expect(r.bottom, `${info} — bottom on screen`).toBeLessThanOrEqual(r.innerHeight)
  expect(r.right, `${info} — right on screen`).toBeLessThanOrEqual(r.innerWidth)
}

/** The ☰ that opens the admin menu (Nuxt UI's sidebar toggle; its label in en/nl/fr). */
const menuToggle = (page: Page) => page
  .getByRole('button', { name: /^(Open sidebar|Zijbalk openen|Ouvrir la barre latérale)$/ })
  .filter({ visible: true })
  .first()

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
    expect(lastRow).toBeLessThanOrEqual(screenBottom(page))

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
  test('no lighter strip behind Safari\'s bar: html and body have the frame\'s colour (#5086)', async ({ page }) => {
    test.setTimeout(240000)
    const slug = teamSlug()
    const layoutUrl = `${base}/admin/${slug}/layout`
    const waitFill = () => expect(page.locator('[data-crouton-fill]').first()).toBeAttached({ timeout: 60000 })
    const expectFixedEdge = async (label: string) => {
      const m = await behindBar(page)
      expect(m.container, `${label}: a fixed box at the bottom edge ${JSON.stringify(m)}`).toBe(true)
      expect(m.colors, `${label}: Safari's pick finds one colour, the screen's ${JSON.stringify(m)}`).toEqual([m.frame])
    }

    // phone, light: the fixed layout builder and the scrolling collection list
    await page.setViewportSize(PHONE)
    await openAdminPage(page, base, layoutUrl)
    await waitFill()
    await expectPageColourBehindBar(page, 'layout builder, light')
    await expectFixedEdge('layout builder, light')

    await page.goto(collectionUrl(base, slug, 'mainItems'), { waitUntil: 'domcontentloaded' })
    await page.waitForLoadState('networkidle').catch(() => {})
    await expect(page.locator('.crouton-collection li').first()).toBeVisible({ timeout: 60000 })
    expect(await groupPosition(page), 'the page still scrolls itself').toBe('static')
    await expectPageColourBehindBar(page, 'collection list, light')

    // a short scrolling admin page: Team › Members
    const membersUrl = `${base}/admin/${slug}/team`
    const openMembers = async () => {
      await page.goto(membersUrl, { waitUntil: 'domcontentloaded' })
      await page.waitForLoadState('networkidle').catch(() => {})
      await expect(page.locator('.crouton-doc-scroll').first()).toBeAttached({ timeout: 60000 })
      expect(await groupPosition(page), 'Members scrolls the page itself').toBe('static')
    }
    await openMembers()
    await expectPageColourBehindBar(page, 'members, light')

    // phone, dark
    await page.emulateMedia({ colorScheme: 'dark' })
    await openMembers()
    await expectPageColourBehindBar(page, 'members, dark')
    await page.goto(layoutUrl, { waitUntil: 'domcontentloaded' })
    await page.waitForLoadState('networkidle').catch(() => {})
    await waitFill()
    await expectPageColourBehindBar(page, 'layout builder, dark')
    await expectFixedEdge('layout builder, dark')

    // laptop: the rule stays off — html keeps no colour of its own, as before
    await page.setViewportSize(DESKTOP)
    await page.waitForTimeout(300)
    expect((await behindBar(page)).html, 'laptop: html untouched').toBe('rgba(0, 0, 0, 0)')
  })

  // covers: T8
  test('the ☰ menu slide-over reaches the bottom of the screen (#5086)', async ({ page }) => {
    test.setTimeout(240000)
    await page.setViewportSize(PHONE)
    await openAdminPage(page, base, collectionUrl(base, teamSlug(), 'mainItems'))
    await expect(page.locator('.crouton-collection li').first()).toBeVisible({ timeout: 60000 })
    await menuToggle(page).click()
    await expect(page.locator('[data-slot=content][role=dialog]').last()).toBeVisible({ timeout: 30000 })
    await page.waitForTimeout(500) // slide-in animation
    await expectMenuFitsScreen(page, '☰ menu slide-over')
    await expectPageColourBehindBar(page, 'under the ☰ menu')
  })

  // covers: T8
  test('390×844: the ☰ initials button is fully on screen and a long menu list scrolls (#5194)', async ({ page }) => {
    test.setTimeout(240000)
    await page.setViewportSize(PHONE)
    await openAdminPage(page, base, collectionUrl(base, teamSlug(), 'mainItems'))
    await expect(page.locator('.crouton-collection li').first()).toBeVisible({ timeout: 60000 })
    await menuToggle(page).click()
    await expect(page.locator(DIALOG_SELECTOR).last()).toBeVisible({ timeout: 30000 })
    await page.waitForTimeout(500) // slide-in animation
    await expectMenuPillOnScreen(page, 'short menu')

    // a menu longer than the screen: grow the list (the fixture's menu fits) and check it scrolls
    const list = page.locator(`${DIALOG_SELECTOR} > [data-slot=body]`).last()
    await list.evaluate((el) => {
      const filler = document.createElement('div')
      filler.setAttribute('data-test-filler', '')
      filler.style.height = '2000px'
      filler.style.flexShrink = '0'
      el.appendChild(filler)
    })
    const s = await list.evaluate((el) => {
      const before = el.scrollTop
      el.scrollTop = el.scrollHeight
      return { before, after: el.scrollTop, scrollHeight: el.scrollHeight, clientHeight: el.clientHeight }
    })
    expect(s.scrollHeight, `long menu: ${JSON.stringify(s)} — the list is taller than its box`).toBeGreaterThan(s.clientHeight)
    expect(s.after, `long menu: ${JSON.stringify(s)} — the list scrolls`).toBeGreaterThan(s.before)
    await expectMenuFitsScreen(page, 'long menu')
    await expectMenuPillOnScreen(page, 'long menu')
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
  test('no lighter strip on Pages and under the page editor; the editor reaches the bottom (#5086)', async ({ page, baseURL }) => {
    test.setTimeout(240000)
    const base = baseURL || 'http://localhost:3000'
    await page.setViewportSize(PHONE)
    await openAdminPage(page, base, `${base}/admin/${teamSlug()}/workspace`)
    await expect(page.locator('[data-crouton-fill]').first()).toBeAttached({ timeout: 60000 })
    await expectPageColourBehindBar(page, 'pages workspace, light')
    await page.emulateMedia({ colorScheme: 'dark' })
    await page.waitForTimeout(300)
    await expectPageColourBehindBar(page, 'pages workspace, dark')
    await page.emulateMedia({ colorScheme: 'light' })
    await page.waitForTimeout(300)

    // Open the seeded page: the editor slide-over (where the « + » insert sheet opens). The sheet itself
    // can't be opened in this fixture: the seeded page's editor stays read-only (contenteditable=false).
    await page.getByText('Frame fill seed', { exact: true }).first().click()
    await expect(page.locator('[data-slot=content][role=dialog]').last()).toBeVisible({ timeout: 60000 })
    await page.waitForTimeout(500) // slide-in animation
    await expectPageColourBehindBar(page, 'under the page editor')
    await expectDialogReachesBottom(page, 'page editor slide-over')
  })
})

if (FIXTURE === 'with-bookings') test.describe('document scroll (with-bookings)', () => {
  // covers: T8
  test('no lighter strip on Bookings: html and body have the frame\'s colour (#5086)', async ({ page, baseURL }) => {
    test.setTimeout(240000)
    const base = baseURL || 'http://localhost:3000'
    await page.setViewportSize(PHONE)
    await openAdminPage(page, base, surfaceUrl(base, teamSlug(), '/admin/{team}/bookings'))
    await expect(page.getByRole('button', { name: 'Open bookings tool' })).toBeVisible({ timeout: 120000 })
    await expect(page.locator('[data-crouton-fill]').first()).toBeAttached({ timeout: 60000 })
    await expectPageColourBehindBar(page, 'bookings')
  })
})
