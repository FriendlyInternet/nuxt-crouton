// #6042 — layout-task data and pictures (site-shots.mjs), driven with a fake site and a fake browser.
// Run: node --test scripts/eval-golden/site-shots.test.mjs
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { apiHeaders, bookingsPlan, currentSlug, seedBookings, shoot, shotName, targetPage, widthsFor, SHOT_NAME } from './site-shots.mjs'
import { LAYOUT_TASKS } from './tasks.mjs'

const HERE = dirname(fileURLToPath(import.meta.url))
const BASE = 'http://localhost:3000'
const TEAM_ID = 'team-1'
const COOKIE = 'better-auth.session_token=abcdefgh12345678'
const DATA = JSON.parse(readFileSync(join(HERE, 'site', 'bookings.data.json'), 'utf8'))
const tmp = () => mkdtempSync(join(tmpdir(), 'site-shots-'))

/**
 * A fake site that answers ONLY the routes that exist on the real one: the pages list read by ids,
 * the page PATCH, and the two bookings POSTs. Anything else is a 404, so a call to a route the site
 * does not have fails the test instead of passing on a fake.
 */
function fakeSite({ rows = [{ id: 'p-staff', slug: 'bookings-overview', translations: { en: { slug: 'bookings-overview' } } }], over = {} } = {}) {
  const calls = []
  let n = 0
  const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
  const fetch = async (url, init = {}) => {
    const u = new URL(String(url))
    const method = init.method || 'GET'
    calls.push({ method, path: u.pathname, search: u.search, headers: init.headers || {}, body: init.body ? JSON.parse(init.body) : null })
    const key = `${method} ${u.pathname}`
    if (over[key]) return over[key]()
    if (key === `GET /api/teams/${TEAM_ID}/pages-pages` && u.searchParams.get('ids')) {
      const ids = u.searchParams.get('ids').split(',')
      return json(rows.filter(r => ids.includes(r.id)))
    }
    if (method === 'PATCH' && u.pathname.startsWith(`/api/teams/${TEAM_ID}/pages-pages/`)) return json({ ok: true })
    if (key === `POST /api/teams/${TEAM_ID}/bookings-locations`) return json({ id: `loc-${++n}` })
    if (key === `POST /api/teams/${TEAM_ID}/bookings-bookings`) return json({ id: `bk-${++n}` })
    return new Response('not found', { status: 404 })
  }
  return { fetch, calls }
}

/**
 * A fake Playwright browser. `loadingFor` = how many reads show Nuxt's loading screen before the app;
 * `selector` = whether the layout element appears; `failShot` = screenshot throws.
 */
function fakeBrowser({ loadingFor = 0, selector = true, failShot = false, landAt } = {}) {
  const log = { launches: 0, gotos: [], reloads: 0, waits: [], shots: [], cookies: [], viewports: [] }
  let reads = 0
  const browser = {
    async newContext(opts) {
      log.viewports.push(opts.viewport.width)
      let current = ''
      const page = {
        async goto(url) { current = landAt || url; log.gotos.push(url); return { status: () => 200 } },
        async reload() { log.reloads++; return { status: () => 200 } },
        async content() { reads++; return reads <= loadingFor ? '<div id="__nuxt_loading__">Loading</div>' : '<div id="__nuxt">App</div>' },
        async title() { return 'Bookings overview' },
        async innerText() { return 'Bookings' },
        async waitForSelector(sel, o) { log.waits.push({ sel, timeout: o.timeout }); if (!selector) throw new Error('timeout') },
        async screenshot(o) { if (failShot) throw new Error('screenshot failed'); log.shots.push(o); writeFileSync(o.path, 'png') },
        url() { return current },
      }
      return {
        async addCookies(c) { log.cookies.push(...c) },
        async newPage() { reads = 0; return page },
        async close() {},
      }
    },
    async close() {},
  }
  return { launch: async () => { log.launches++; return browser }, log }
}

const SITE = { team: 'pt-abc', pages: [{ id: 'p-staff', title: 'Bookings overview', slug: 'bookings-overview' }, { id: 'p-about', title: 'About', slug: 'about' }] }
const PAGES_WITH_LAYOUT = { pages: [{ slug: 'bookings-overview', blocks: [{ type: 'paneBlock', text: '', attrs: { layout: { renderer: 'panes' } } }] }, { slug: 'about', blocks: [] }] }
const PAGES_NO_LAYOUT = { pages: [{ slug: 'bookings-overview', blocks: [{ type: 'paragraph', text: 'hi' }] }] }

/** A clock that moves by `step` ms per read, starting at `start`. */
const clock = (start = 1_000_000, step = 0) => { let t = start; return () => (t += step) }

const run = (over = {}) => {
  const out = tmp()
  const site = over.site ?? fakeSite()
  const browser = over.browser ?? fakeBrowser()
  return {
    out, site, browser,
    result: shoot({
      task: 'layout-staff', run: 1, base: BASE, teamId: TEAM_ID, team: 'pt-abc', cookie: COOKIE, site: SITE,
      pages: PAGES_WITH_LAYOUT, deadline: 1_000_000 + 600_000, now: clock(), fetch: site.fetch, launch: browser.launch,
      out, sleep: async () => {}, ...over.args,
    }),
  }
}

const assertHeaders = (calls) => {
  assert.ok(calls.length > 0)
  for (const c of calls) assert.deepEqual(c.headers, apiHeaders(BASE, COOKIE), `${c.method} ${c.path}`)
  assert.deepEqual(apiHeaders(BASE, COOKIE), { 'content-type': 'application/json', cookie: COOKIE, Origin: BASE, Referer: `${BASE}/` })
}

// ── seed (T2) ─────────────────────────────────────────────────────────────────

// covers: T2
test('bookingsPlan: the data file gives 3 locations and 6 bookings with no (location, date, slot) clash; a clash throws', () => {
  const plan = bookingsPlan(DATA, '2026-12-30')
  assert.equal(plan.locations.length, 3)
  assert.equal(plan.bookings.length, 6)
  for (const l of plan.locations) {
    assert.ok(l.title && l.color && Array.isArray(l.slots) && l.slots.length)
    assert.equal(JSON.parse(l.location).type, 'Point')
  }
  const keys = plan.bookings.map(b => `${b.locationIndex}|${b.body.date}|${b.body.slot[0]}`)
  assert.equal(new Set(keys).size, 6)
  for (const b of plan.bookings) {
    assert.equal(b.body.quantity, 1)
    assert.equal(b.body.status, 'confirmed')
    assert.ok(DATA.locations[b.locationIndex].slots.some(s => s.id === b.body.slot[0]), 'slot belongs to its location')
  }
  assert.equal(plan.bookings[3].body.date, '2027-01-01', 'offset dates cross the year')
  const clash = { locations: DATA.locations, bookings: [{ location: 0, slot: 'north-am', dayOffset: 0 }, { location: 0, slot: 'north-am', dayOffset: 0 }] }
  assert.throws(() => bookingsPlan(clash, '2026-12-30'), /two bookings at location 0/)
})

// covers: T2
test('seedBookings: 3 location POSTs then 6 booking POSTs naming the returned ids, every call with cookie, Origin, Referer and content-type', async () => {
  const site = fakeSite()
  const made = await seedBookings({ base: BASE, teamId: TEAM_ID, cookie: COOKIE, data: DATA, today: '2026-12-30', fetch: site.fetch })
  assert.deepEqual(made, { locations: 3, bookings: 6 })
  assert.equal(site.calls.length, 9)
  assert.deepEqual(site.calls.slice(0, 3).map(c => c.path), Array(3).fill(`/api/teams/${TEAM_ID}/bookings-locations`))
  assert.deepEqual(site.calls.slice(3).map(c => c.path), Array(6).fill(`/api/teams/${TEAM_ID}/bookings-bookings`))
  assert.deepEqual(site.calls.slice(3).map(c => c.body.location), ['loc-1', 'loc-1', 'loc-2', 'loc-2', 'loc-3', 'loc-3'])
  assertHeaders(site.calls)
})

// covers: T2
test('seedBookings: a refused call throws naming the call and status', async () => {
  const site = fakeSite({ over: { [`POST /api/teams/${TEAM_ID}/bookings-bookings`]: () => new Response('slot taken', { status: 409 }) } })
  await assert.rejects(
    seedBookings({ base: BASE, teamId: TEAM_ID, cookie: COOKIE, data: DATA, today: '2026-12-30', fetch: site.fetch }),
    /^Error: POST \/api\/teams\/team-1\/bookings-bookings: 409 slot taken/,
  )
})

// covers: T2
test('widths and names per task: 768 for layout-reception and layout-keep-open; names match the result-page pattern', () => {
  assert.deepEqual(widthsFor('layout-staff'), [390, 1280])
  assert.deepEqual(widthsFor('layout-visitor'), [390, 1280])
  assert.deepEqual(widthsFor('layout-reception'), [390, 768, 1280])
  assert.deepEqual(widthsFor('layout-keep-open'), [390, 768, 1280])
  assert.equal(shotName('layout-staff', 1, 390), 'layout-staff-1-390.png')
  assert.match(shotName('layout-reception', 3, 768), SHOT_NAME)
})

// ── shoot (T3) ────────────────────────────────────────────────────────────────

// covers: T3
test('targetPage and currentSlug: the LAYOUT_TASKS page, never about; translations.en.slug first, also from a JSON string', () => {
  assert.equal(targetPage({ task: 'layout-staff', site: SITE }).id, 'p-staff')
  assert.equal(LAYOUT_TASKS['layout-staff'].slug, 'bookings-overview')
  assert.equal(targetPage({ task: 'layout-visitor', site: SITE }), null)
  assert.equal(currentSlug({ slug: 'old', translations: { en: { slug: 'renamed' } } }), 'renamed')
  assert.equal(currentSlug({ slug: 'old', translations: JSON.stringify({ en: { slug: 'from-string' } }) }), 'from-string')
  assert.equal(currentSlug({ slug: 'old', translations: { nl: { slug: 'x' } } }), 'old')
  assert.equal(currentSlug({ slug: 'old', translations: 'not json' }), 'old')
})

// covers: T5 (#6075)
test('targetPage: a keep-the-layout task finds bookings-overview (PICTURE_TASKS); keep-add and keep-text photographed at 390 and 1280', () => {
  for (const task of ['layout-keep-add', 'layout-keep-text', 'layout-keep-open']) {
    assert.equal(targetPage({ task, site: SITE }).id, 'p-staff', task)
  }
  for (const task of ['layout-keep-add', 'layout-keep-text']) assert.deepEqual(widthsFor(task), [390, 1280], task)
})

// covers: T3
test('shoot: reads the page by ?ids=, publishes with PATCH, opens the current slug at 390 and 1280, all calls carry the session', async () => {
  const site = fakeSite({ rows: [{ id: 'p-staff', slug: 'bookings-overview', translations: JSON.stringify({ en: { slug: 'staff-view' } }) }] })
  const pages = { pages: [{ slug: 'staff-view', blocks: [{ type: 'paneBlock', attrs: { layout: {} } }] }] }
  const { result, out, browser } = run({ site, args: { pages } })
  const state = await result
  assert.deepEqual(state, { files: ['layout-staff-1-390.png', 'layout-staff-1-1280.png'], failed: [] })
  assert.deepEqual(site.calls.map(c => [c.method, c.path, c.search]), [
    ['GET', `/api/teams/${TEAM_ID}/pages-pages`, '?ids=p-staff'],
    ['PATCH', `/api/teams/${TEAM_ID}/pages-pages/p-staff`, ''],
  ])
  assert.deepEqual(site.calls[1].body, { status: 'published', visibility: 'public' })
  assert.ok(!site.calls.some(c => c.path === '/mcp' || JSON.stringify(c.body ?? '').includes('save_page')), 'no save_page, no MCP call')
  assertHeaders(site.calls)
  assert.deepEqual(browser.log.gotos, [`${BASE}/pt-abc/en/staff-view`, `${BASE}/pt-abc/en/staff-view`])
  assert.deepEqual(browser.log.viewports, [390, 1280])
  assert.deepEqual(browser.log.cookies[0], { name: 'better-auth.session_token', value: 'abcdefgh12345678', url: BASE })
  assert.ok(browser.log.shots.every(s => s.fullPage === true))
  assert.ok(existsSync(join(out, 'layout-staff-1-1280.png')))
  assert.deepEqual(JSON.parse(readFileSync(join(out, 'shots.json'), 'utf8')), state)
  assert.deepEqual(browser.log.waits.map(w => w.sel), ['.pane-block, .pane-block-empty', '.pane-block, .pane-block-empty'])
  assert.ok(browser.log.waits.every(w => w.timeout <= 20_000))
})

// covers: T3
test('shoot: the page missing from the ?ids= answer → page not found for every width, no browser, resolves', async () => {
  const { result, browser, out } = run({ site: fakeSite({ rows: [] }) })
  const state = await result
  assert.deepEqual(state, { files: [], failed: [{ width: 390, reason: 'page not found' }, { width: 1280, reason: 'page not found' }] })
  assert.equal(browser.log.launches, 0)
  assert.deepEqual(JSON.parse(readFileSync(join(out, 'shots.json'), 'utf8')), state)
})

// covers: T3
test('shoot: a refused read names the step and status only, never the session', async () => {
  const site = fakeSite({ over: { [`GET /api/teams/${TEAM_ID}/pages-pages`]: () => new Response(COOKIE, { status: 500 }) } })
  const state = await run({ site }).result
  assert.deepEqual(state.failed.map(f => f.reason), ['GET pages-pages: 500', 'GET pages-pages: 500'])
  assert.ok(!JSON.stringify(state).includes('abcdefgh12345678'))
})

// covers: T3
test('shoot: a loading screen is reloaded away before the picture; one that stays loading gives still loading and no picture', async () => {
  const passing = run({ browser: fakeBrowser({ loadingFor: 2 }) })
  const ok = await passing.result
  assert.equal(ok.files.length, 2)
  assert.ok(passing.browser.log.reloads >= 2)

  const stuck = run({ browser: fakeBrowser({ loadingFor: 10_000 }), args: { now: clock(1_000_000, 5_000) } })
  const state = await stuck.result
  assert.deepEqual(state.files, [])
  assert.deepEqual(state.failed.map(f => f.reason), ['still loading', 'still loading'])
  assert.equal(stuck.browser.log.shots.length, 0)
})

// covers: T3
test('shoot: waits for the layout only when the export has one; not there → layout not shown', async () => {
  const none = run({ browser: fakeBrowser({ selector: false }), args: { pages: PAGES_NO_LAYOUT } })
  const skipped = await none.result
  assert.equal(none.browser.log.waits.length, 0)
  assert.equal(skipped.files.length, 2)

  const missing = run({ browser: fakeBrowser({ selector: false }) })
  const state = await missing.result
  assert.deepEqual(state.failed.map(f => f.reason), ['layout not shown', 'layout not shown'])
  assert.equal(missing.browser.log.shots.length, 0)
})

// covers: T3
test('shoot: past the deadline → no time left, no picture, no browser, resolves; the deadline mid-run stops the later widths', async () => {
  const late = run({ args: { deadline: 1 } })
  const state = await late.result
  assert.deepEqual(state, { files: [], failed: [{ width: 390, reason: 'no time left' }, { width: 1280, reason: 'no time left' }] })
  assert.equal(late.browser.log.launches, 0)
  assert.equal(late.site.calls.length, 0)

  // the clock passes the deadline once the first picture is taken
  const b = fakeBrowser()
  const mid = run({ browser: b, args: { now: () => (b.log.shots.length ? 2_000_000 : 1_000_000), deadline: 1_500_000 } })
  const midState = await mid.result
  assert.deepEqual(midState.files, ['layout-staff-1-390.png'])
  assert.deepEqual(midState.failed, [{ width: 1280, reason: 'no time left' }])
})

// covers: T3
test('shoot: a throwing screenshot or a landing elsewhere gives a reason and resolves', async () => {
  const thrown = await run({ browser: fakeBrowser({ failShot: true }) }).result
  assert.deepEqual(thrown.failed.map(f => f.reason), ['screenshot failed', 'screenshot failed'])
  const moved = await run({ browser: fakeBrowser({ landAt: `${BASE}/auth/login` }) }).result
  assert.deepEqual(moved.failed.map(f => f.reason), ['landed elsewhere', 'landed elsewhere'])
  const noBrowser = await run({ browser: { launch: async () => { throw new Error('chromium not installed') }, log: {} } }).result
  assert.deepEqual(noBrowser.failed.map(f => f.reason), ['chromium not installed', 'chromium not installed'])
})

// covers: T3
test('shoot: shots.json is rewritten after every width', async () => {
  const out = tmp()
  const seen = []
  const site = fakeSite()
  const b = fakeBrowser()
  const launch = async () => {
    const real = await b.launch()
    return {
      ...real,
      async newContext(o) {
        seen.push(JSON.parse(readFileSync(join(out, 'shots.json'), 'utf8')).files.length)
        return real.newContext(o)
      },
    }
  }
  const state = await shoot({
    task: 'layout-reception', run: 2, base: BASE, teamId: TEAM_ID, team: 'pt-abc', cookie: COOKIE,
    site: { pages: [{ id: 'p-staff', slug: 'reception' }] }, pages: PAGES_NO_LAYOUT, deadline: Date.now() + 600_000,
    fetch: site.fetch, launch, out, sleep: async () => {},
  })
  assert.deepEqual(seen, [0, 1, 2])
  assert.deepEqual(state.files, ['layout-reception-2-390.png', 'layout-reception-2-768.png', 'layout-reception-2-1280.png'])
})
