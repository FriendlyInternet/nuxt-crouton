// Tests for the page-pictures Worker (#6036). Bare Node 22 strips the .ts types; the handler is
// called through its real `fetch` entry with a faked site `fetch` and a faked browser binding.
import { test, afterEach } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import worker from '../workers/page-pictures/src/index.ts'
import { detectContentFormat, isEmptyBlockContent } from '../packages/crouton-pages/app/utils/content-detector.ts'
import { pickContent } from '../workers/page-pictures/src/pictures.ts'
import { spawn } from 'node:child_process'
import { pngWidth, checkPictures, stopTree } from './page-pictures-smoke.mjs'

const SITE = 'https://velo.pmcp.dev'
const SECRET_COOKIE = 'sEcReTcOoKiEvAlUe123'
const textDoc = (text) => ({ type: 'doc', content: [{ type: 'heading', attrs: { level: 1 }, content: [{ type: 'text', text: 'Title' }] }, { type: 'paragraph', content: [{ type: 'text', text }] }] })
const PAGE = { id: 'p1', pageType: 'regular', status: 'draft', content: textDoc('Hello there, visible page text') }
const PNG = 'iVBORw0KGgo='

const realFetch = globalThis.fetch
afterEach(() => { globalThis.fetch = realFetch })

/** Fake the site: every request answers `status`. Records calls. */
function fakeSite(status = 200) {
  const calls = []
  globalThis.fetch = async (url, init = {}) => {
    calls.push({ url: String(url), init })
    return new Response(status >= 300 && status < 400 ? null : 'ok', { status, headers: status >= 300 && status < 400 ? { location: '/auth/login' } : {} })
  }
  return calls
}

const good = (meta = {}) => ({ status: 200, json: { success: true, result: { content: '<html></html>', screenshot: PNG }, meta: { status: 200, title: 'Velo', ...meta } } })

/** Fake browser binding: `answer(body)` → { status, json } | throws. Records bodies. */
function fakeBrowser(answer = () => good()) {
  const calls = []
  return {
    calls,
    quickAction: async (action, body) => {
      calls.push({ action, body })
      const a = await answer(body)
      return new Response(JSON.stringify(a.json ?? { success: false, errors: [] }), { status: a.status })
    }
  }
}

async function call(input, { browser = fakeBrowser(), logs = [] } = {}) {
  const req = new Request('https://page-pictures.internal/pictures', { method: 'POST', body: JSON.stringify(input) })
  const res = await worker.fetch(req, { BROWSER: browser, LOG: line => logs.push(line) })
  return { status: res.status, body: await res.json(), browser, logs }
}

const base = (over = {}) => ({ siteUrl: SITE, team: 'test1', page: PAGE, locale: 'en', cookies: [{ name: 'session', value: SECRET_COOKIE }], ...over })

test('T1: a good answer for both widths gives two pictures, with the right request to the browser', async () => {
  const site = fakeSite(200)
  const { status, body, browser } = await call(base())
  assert.equal(status, 200)
  assert.deepEqual(body.pictures, [{ width: 390, png: PNG }, { width: 1280, png: PNG }])
  assert.equal(site.length, 1)
  assert.equal(site[0].url, `${SITE}/admin/test1/pages-preview`)
  assert.equal(site[0].init.redirect, 'manual')
  assert.equal(site[0].init.headers.cookie, `session=${SECRET_COOKIE}`)
  assert.equal(browser.calls.length, 2)
  const sizes = browser.calls.map(c => `${c.body.viewport.width}x${c.body.viewport.height}`).sort()
  assert.deepEqual(sizes, ['1280x900', '390x844'])
  for (const { action, body: b } of browser.calls) {
    assert.equal(action, 'snapshot')
    assert.equal(b.url, `${SITE}/admin/test1/pages-preview`)
    assert.equal(b.waitForSelector.selector, '.page-renderer > :not(.block-content), .page-renderer > .block-content > *')
    assert.equal(b.waitForSelector.timeout, 20000)
    assert.equal(b.waitForTimeout, 1500)
    assert.deepEqual(b.screenshotOptions, { fullPage: true })
    assert.equal(b.cacheTTL, 0)
    assert.deepEqual(b.cookies, [{ name: 'session', value: SECRET_COOKIE, domain: 'velo.pmcp.dev', path: '/', secure: true, httpOnly: true }])
    const script = b.addScriptTag[0].content
    assert.ok(script.includes('"locale":"en"'))
    assert.ok(script.includes('Hello there, visible page text'))
    assert.ok(script.includes('crouton-pages:preview'))
  }
})

test('T2: the gate refuses redirects, 401, 403 and errors without calling the browser', async () => {
  for (const [code, reason] of [[302, 'not signed in, or no right to edit'], [401, 'not signed in, or no right to edit'], [403, 'not signed in, or no right to edit'], [500, 'error page']]) {
    fakeSite(code)
    const { body, browser } = await call(base())
    assert.deepEqual(body.pictures, [{ width: 390, reason }, { width: 1280, reason }], `gate ${code}`)
    assert.equal(browser.calls.length, 0, `gate ${code} must not call the browser`)
  }
})

test('T2: a 422 is "the page did not draw"; a bad 200 is a reason, never a picture', async () => {
  fakeSite(200)
  let r = await call(base(), { browser: fakeBrowser(() => ({ status: 422 })) })
  assert.deepEqual(r.body.pictures, [{ width: 390, reason: 'the page did not draw' }, { width: 1280, reason: 'the page did not draw' }])
  const bad = [
    { status: 200, json: { success: true, result: { content: '' }, meta: { status: 200, title: 'Velo' } } },
    good({ status: 500 }),
    good({ finalUrl: `${SITE}/auth/login` })
  ]
  for (const answer of bad) {
    r = await call(base(), { browser: fakeBrowser(() => answer) })
    for (const p of r.body.pictures) {
      assert.equal(p.png, undefined)
      assert.equal(typeof p.reason, 'string')
    }
  }
  r = await call(base(), { browser: fakeBrowser(() => good({ finalUrl: `${SITE}/admin/test1/pages-preview` })) })
  assert.equal(r.body.pictures[0].png, PNG)
})

const rendererEmpty = (page, locale) => {
  const c = pickContent(page, locale)
  return detectContentFormat(c) === 'empty' || isEmptyBlockContent(c)
}

test('T3: empty pages are "the page is empty" without the browser, by the renderer\'s own rule', async () => {
  const empties = [
    { id: 'e', pageType: 'regular' },
    { id: 'e', pageType: 'regular', content: '' },
    { id: 'e', pageType: 'regular', content: { type: 'doc', content: [{ type: 'paragraph' }] } },
    { id: 'e', pageType: 'regular', content: { foo: 1 } }
  ]
  for (const page of empties) {
    assert.equal(rendererEmpty(page, 'en'), true)
    fakeSite(200)
    const { body, browser } = await call(base({ page }))
    assert.deepEqual(body.pictures, [{ width: 390, reason: 'the page is empty' }, { width: 1280, reason: 'the page is empty' }], JSON.stringify(page))
    assert.equal(browser.calls.length, 0)
  }
  const fr = { id: 'e', pageType: 'regular', translations: { fr: { content: '' }, en: { content: textDoc('English text') } } }
  assert.equal(rendererEmpty(fr, 'fr'), true)
  fakeSite(200)
  const r = await call(base({ page: fr, locale: 'fr' }))
  assert.equal(r.body.pictures[0].reason, 'the page is empty')
  assert.equal(r.browser.calls.length, 0)
})

test('T3: layout-only, HTML, other and unknown page types call the browser', async () => {
  const drawn = [
    { id: 'l', pageType: 'regular', content: { type: 'doc', content: [{ type: 'heroBlock', attrs: { title: 'Hi' } }] } },
    { id: 'h', pageType: 'regular', content: '<p>Old page</p>' },
    { id: 'o', pageType: 'bookings:calendar' },
    { id: 'n', pageType: 'nope:thing' }
  ]
  for (const page of drawn) {
    fakeSite(200)
    const { body, browser } = await call(base({ page }))
    assert.equal(browser.calls.length, 2, JSON.stringify(page))
    assert.equal(body.pictures[0].png, PNG)
  }
})

test('T3: known limits 2 and 3, and page text never refuses a page', async () => {
  fakeSite(200)
  let r = await call(base({ page: { id: 's', pageType: 'regular', content: '<script>x()</script>' } }))
  assert.equal(r.browser.calls.length, 2)
  assert.equal(r.body.pictures[0].png, PNG, 'limit 2: comes back as a picture')
  const blankish = [
    { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: '   ' }] }] },
    { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'hardBreak' }] }] }
  ]
  for (const content of blankish) {
    r = await call(base({ page: { id: 'w', pageType: 'regular', content } }), { browser: fakeBrowser(() => ({ status: 422 })) })
    assert.equal(r.browser.calls.length, 2)
    assert.deepEqual(r.body.pictures.map(p => p.reason), ['the page did not draw', 'the page did not draw'], 'limit 3')
  }
  r = await call(base({ page: { id: 'r', pageType: 'regular', content: textDoc('You cannot get a refund') } }))
  assert.equal(r.body.pictures[0].png, PNG)
  assert.equal(r.body.pictures[1].png, PNG)
})

test('T4: bad input is a 400 and nothing is called; colon team ids are accepted unencoded', async () => {
  const bad = [
    base({ siteUrl: 'http://velo.pmcp.dev' }),
    base({ team: 'a/b' }),
    base({ team: '..' }),
    base({ team: 'a%2f' }),
    base({ locale: undefined }),
    base({ cookies: [{ name: 'session', value: 'a;b' }] })
  ]
  for (const input of bad) {
    const site = fakeSite(200)
    const { status, body, browser } = await call(input)
    assert.equal(status, 400, JSON.stringify(input))
    assert.equal(typeof body.reason, 'string')
    assert.equal(site.length, 0)
    assert.equal(browser.calls.length, 0)
  }
  const site = fakeSite(200)
  const { status, browser } = await call(base({ team: 'seed:org:test1' }))
  assert.equal(status, 200)
  assert.equal(site[0].url, `${SITE}/admin/seed:org:test1/pages-preview`)
  assert.equal(browser.calls[0].body.url, `${SITE}/admin/seed:org:test1/pages-preview`)
})

test('T4: anything other than POST /pictures is a 404', async () => {
  const res = await worker.fetch(new Request('https://x/other', { method: 'POST', body: '{}' }), { BROWSER: fakeBrowser() })
  assert.equal(res.status, 404)
  const get = await worker.fetch(new Request('https://x/pictures'), { BROWSER: fakeBrowser() })
  assert.equal(get.status, 404)
})

test('T5: one width fails, the other works → one picture and one reason', async () => {
  fakeSite(200)
  const { body } = await call(base(), { browser: fakeBrowser(b => b.viewport.width === 390 ? good() : { status: 422 }) })
  assert.deepEqual(body.pictures, [{ width: 390, png: PNG }, { width: 1280, reason: 'the page did not draw' }])
})

test('T6: 429 and a thrown error get their reasons; logs hold no cookie, page text or HTML', async () => {
  fakeSite(200)
  const logs = []
  let r = await call(base(), { logs, browser: fakeBrowser(() => ({ status: 429 })) })
  assert.deepEqual(r.body.pictures.map(p => p.reason), ['too busy, try again', 'too busy, try again'])
  r = await call(base({ page: { ...PAGE, content: '<p>Secret html body</p>' } }), { logs, browser: fakeBrowser(() => { throw new Error('boom') }) })
  assert.deepEqual(r.body.pictures.map(p => p.reason), ['browser error', 'browser error'])
  r = await call(base(), { logs })
  assert.equal(logs.length, 6)
  for (const line of logs) {
    assert.ok(!line.includes(SECRET_COOKIE), line)
    assert.ok(!line.includes('Hello there'), line)
    assert.ok(!line.includes('Secret html'), line)
    assert.ok(!line.includes('<'), line)
    assert.ok(!line.includes(PNG), line)
    assert.match(line, /host=velo\.pmcp\.dev width=(390|1280) seconds=\d+\.\d reason=/)
  }
})

test('smoke: reads a PNG width from its IHDR and needs both widths', () => {
  const png = (w) => {
    const b = Buffer.alloc(24)
    b.writeUInt32BE(0x89504e47, 0); b.writeUInt32BE(0x0d0a1a0a, 4); b.writeUInt32BE(13, 8); b.write('IHDR', 12); b.writeUInt32BE(w, 16); b.writeUInt32BE(10, 20)
    return b.toString('base64')
  }
  assert.equal(pngWidth(png(390)), 390)
  assert.equal(pngWidth('bm90IGEgcG5n'), null)
  assert.equal(checkPictures([{ width: 390, png: png(390) }, { width: 1280, png: png(1280) }]).ok, true)
  assert.equal(checkPictures([{ width: 390, png: png(390) }, { width: 1280, png: png(1000) }]).ok, false)
  const r = checkPictures([{ width: 390, reason: 'browser error' }, { width: 1280, png: png(1280) }])
  assert.equal(r.ok, false)
  assert.equal(r.browserError, true)
})

test('T7: the Worker is private and the deploy names only its three secrets', () => {
  const raw = readFileSync(new URL('../workers/page-pictures/wrangler.jsonc', import.meta.url), 'utf8')
  const cfg = JSON.parse(raw.replace(/^\s*\/\/.*$/gm, ''))
  assert.equal(cfg.routes, undefined)
  assert.equal(cfg.route, undefined)
  assert.equal(cfg.workers_dev, false)
  assert.equal(cfg.preview_urls, false)
  assert.ok(cfg.compatibility_flags.includes('global_fetch_strictly_public'))
  assert.ok(cfg.compatibility_date >= '2026-03-24')
  assert.deepEqual(cfg.browser, { binding: 'BROWSER', remote: true })
  const pkg = JSON.parse(readFileSync(new URL('../workers/page-pictures/package.json', import.meta.url), 'utf8'))
  assert.ok(pkg.scripts.dev.includes('wrangler@4'))
  assert.ok(pkg.scripts.deploy.includes('wrangler@4'))
  const wf = readFileSync(new URL('../.github/workflows/deploy-page-pictures.yml', import.meta.url), 'utf8')
  const secrets = new Set([...wf.matchAll(/secrets\.([A-Z0-9_]+)/g)].map(m => m[1]))
  assert.deepEqual([...secrets].sort(), ['CLOUDFLARE_ACCOUNT_ID', 'CLOUDFLARE_API_TOKEN', 'REVIEW_SEED_SECRET'])
  assert.ok(wf.includes('node scripts/page-pictures-smoke.mjs'))
  assert.ok(wf.indexOf('page-pictures-smoke.mjs') < wf.indexOf('wrangler@4 deploy'), 'the smoke runs before the deploy')
})

// #6049: stopping the smoke's wrangler must stop everything it started, or the piped output stays
// open and the script never ends.
const gone = async (pid, withinMs = 5000) => {
  const end = Date.now() + withinMs
  while (Date.now() < end) {
    try { process.kill(pid, 0) } catch { return true }
    await new Promise((r) => setTimeout(r, 50))
  }
  return false
}

// covers: T1
test('#6049 T1: stopTree stops a detached child and its grandchild, so close fires', async () => {
  const child = spawn('sh', ['-c', 'sleep 60 & echo $!; wait'], { stdio: ['ignore', 'pipe', 'pipe'], detached: true })
  let timer
  try {
    const sleepPid = await new Promise((resolve, reject) => {
      child.stdout.once('data', (d) => resolve(Number(String(d).trim())))
      child.once('error', reject)
    })
    assert.ok(sleepPid > 0, 'read the grandchild pid')
    const closed = new Promise((resolve) => child.once('close', () => resolve(true)))
    const timeout = new Promise((resolve) => { timer = setTimeout(() => resolve(false), 5000) })
    stopTree(child)
    assert.equal(await Promise.race([closed, timeout]), true, 'close fired within 5 s')
    assert.ok(await gone(sleepPid), `sleep ${sleepPid} still running`)
  } finally {
    clearTimeout(timer)
    try { process.kill(-child.pid, 'SIGKILL') } catch { /* already gone */ }
  }
})

// covers: T2
test('#6049 T2: stopTree on an exited child or one with no pid does not throw', async () => {
  const child = spawn('true', [], { detached: true, stdio: 'ignore' })
  await new Promise((resolve) => child.once('close', resolve))
  assert.doesNotThrow(() => stopTree(child))
  assert.doesNotThrow(() => stopTree({}))
  assert.doesNotThrow(() => stopTree(undefined))
})
