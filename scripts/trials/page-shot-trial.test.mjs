// Tests for the temporary page picture trial (#6012). The network is faked; T4–T7 go through runTrial.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  snapshotBody, judgeAnswer, checkPage, pickContent, withChangedHeading, visibleText, drawnText,
  costLine, runTrial, VIEWPORTS
} from './page-shot-trial.mjs'
import { reviewAccount } from '../staging-get.mjs'

const BASE = 'https://velo.pmcp.dev'
const SECRET = 'seed-secret'
const PASSWORD = reviewAccount('velo', SECRET).password
const COOKIE_VALUE = 'sess-cookie-value-123'
const HTML_MARKER = 'SECRET-HTML-MARKER'

const doc = (heading, extra = {}) => ({
  type: 'doc',
  content: [{ type: 'heading', attrs: { level: 1 }, content: [{ type: 'text', text: heading, ...extra }] }, { type: 'paragraph', content: [] }]
})
const row = (over = {}) => ({ slug: 'trial', pageType: 'pages:regular', title: 'Title not drawn', content: JSON.stringify(doc('Welcome home')), translations: null, ...over })
const drawnHtml = (heading, extra = '') =>
  `<html><head><title>Pages Preview</title><script>var x = ${JSON.stringify({ msg: 'An error occurred' })}</script></head>` +
  `<body><div class="page-renderer h-full"><div class="block-content"><h1>${heading}</h1></div></div>${extra}<p>${HTML_MARKER}</p></body></html>`
const answer = (html, meta = { status: 200, title: 'Pages Preview' }) => ({ result: { screenshot: Buffer.from('png').toString('base64'), content: html }, meta })

const ENV = { CLOUDFLARE_ACCOUNT_ID: 'acc', CLOUDFLARE_API_TOKEN: 'cf-token', REVIEW_SEED_SECRET: SECRET }
const ARGS = { base: BASE, team: 'test1', slug: 'trial', locale: undefined, out: '/tmp/shots' }

function response(status, json, headers = {}) {
  const h = new Headers(headers)
  return { ok: status >= 200 && status < 300, status, headers: h, json: async () => json, text: async () => JSON.stringify(json) }
}

/** A fake network: Cloudflare snapshot answers come from `snap(body, n)`, the site from fixed rows. */
function fakeNet({ rows = [row()], snap = (body) => response(200, answer(drawnHtml(headingFromBody(body))), { 'x-browser-ms-used': '4000' }) } = {}) {
  const calls = []
  let n = 0
  const fetch = async (url, init = {}) => {
    const method = (init.method || 'GET').toUpperCase()
    calls.push({ url: String(url), method, body: init.body })
    if (String(url).startsWith('https://api.cloudflare.com/')) return snap(JSON.parse(init.body), n++)
    const path = new URL(url).pathname
    if (path === '/api/auth/sign-in/email') return response(200, {}, { 'set-cookie': `better-auth.session_token=${COOKIE_VALUE}; Path=/; HttpOnly` })
    if (path === '/api/auth/sign-out') return response(200, {})
    if (path === '/api/teams/test1/pages-pages') return response(200, rows)
    return response(404, {})
  }
  return { fetch, calls }
}

/** The heading the injected page carries (case a: saved, case b: changed) — what a real preview would draw. */
function headingFromBody(body) {
  const content = body.addScriptTag?.[0]?.content ?? ''
  const m = content.match(/var msg=(.*);var t=/)
  if (!m) return 'Welcome home'
  const page = JSON.parse(m[1].replace(/<\\\//g, '</')).page
  const d = typeof page.content === 'string' ? JSON.parse(page.content) : page.content
  return d.content[0].content.map(x => x.text).join('')
}

async function run(net, over = {}) {
  const logs = []
  const masked = []
  const files = []
  const res = await runTrial({
    args: { ...ARGS, ...over.args },
    env: { ...ENV, ...over.env },
    fetch: net.fetch,
    log: line => logs.push(line),
    mask: v => masked.push(v),
    writeFile: async (path, data) => files.push({ path, data }),
    now: (() => { let t = Date.parse('2026-12-29T10:00:00Z'); return () => (t += 2000) })()
  })
  return { ...res, logs, masked, files }
}

const cfCalls = calls => calls.filter(c => c.url.startsWith('https://api.cloudflare.com/'))

test('T1: request bodies carry the viewport, the cookies, the injected page + locale and the wait', () => {
  const cookies = [{ name: 'better-auth.session_token', value: 'v', domain: 'velo.pmcp.dev', path: '/', httpOnly: true, secure: true }]
  const page = row()
  for (const viewport of VIEWPORTS) {
    const body = snapshotBody({ url: `${BASE}/admin/test1/pages-preview`, cookies, viewport, page, locale: 'fr' })
    assert.deepEqual(body.viewport, viewport)
    assert.deepEqual(body.cookies, cookies)
    assert.deepEqual(body.waitForSelector, { selector: '.page-renderer .block-content' })
    const script = body.addScriptTag[0].content
    assert.match(script, /crouton-pages:preview/)
    assert.match(script, /"locale":"fr"/)
    assert.match(script, /"slug":"trial"/)
    assert.match(script, /setInterval\(function\(\)\{.*,250\)/)
    assert.match(script, /location\.origin/)
  }
  assert.deepEqual(VIEWPORTS.map(v => v.width), [390, 1280])
  // a heading holding </script> cannot end the tag
  const sneaky = snapshotBody({ url: 'u', cookies, viewport: VIEWPORTS[0], page: row({ title: '</script><b>' }), locale: 'fr' })
  assert.ok(!sneaky.addScriptTag[0].content.includes('</script>'))
})

test('T2: answer judging — sign-in / error page / heading missing or only in <script> fail; entities pass', () => {
  const asked = '/admin/test1/pages-preview'
  const signInPage = answer('<html><body><form><h1>Sign in</h1><input name="email"></form></body></html>')
  assert.equal(judgeAnswer({ json: signInPage, askedPath: asked, heading: 'Welcome home' }).picture, false)
  const errorPage = answer(drawnHtml('Welcome home'), { status: 500, title: 'Server error' })
  assert.equal(judgeAnswer({ json: errorPage, askedPath: asked, heading: 'Welcome home' }).picture, false)
  const missing = answer(drawnHtml('Something else'))
  assert.equal(judgeAnswer({ json: missing, askedPath: asked, heading: 'Welcome home' }).picture, false)
  const onlyInScript = answer(`<html><body><script>var p = {"heading":"Welcome home"}</script><div class="page-renderer"></div></body></html>`)
  assert.equal(judgeAnswer({ json: onlyInScript, askedPath: asked, heading: 'Welcome home' }).picture, false)
  const entities = answer(drawnHtml('Tom &amp; Jerry&#39;s'))
  assert.equal(judgeAnswer({ json: entities, askedPath: asked, heading: "Tom & Jerry's" }).picture, true)
  // meta without finalUrl: the landed check is skipped and listed as not run
  const noFinal = judgeAnswer({ json: answer(drawnHtml('Welcome home')), askedPath: asked, heading: 'Welcome home' })
  assert.equal(noFinal.picture, true)
  assert.deepEqual(noFinal.checks.find(c => c.name === 'landed where asked').ran, false)
  // a redirect to sign-in shows in finalUrl when Cloudflare fills it
  const moved = answer(drawnHtml('Welcome home'), { status: 200, title: 'x', finalUrl: `${BASE}/auth/login` })
  assert.equal(judgeAnswer({ json: moved, askedPath: asked, heading: 'Welcome home' }).picture, false)
  // "An error occurred" only inside a <script> (drawnHtml always carries it) is still a picture
  assert.match(drawnHtml('x'), /An error occurred/)
  assert.equal(visibleText('<p>a</p><script>An error occurred</script><style>.x{}</style>'), 'a')
  assert.equal(drawnText('<p>no renderer</p>'), null)
})

test('T2: page checks — non-regular, HTML, empty, no heading, marks or non-text → "pick another page", no page snapshot', async () => {
  const bad = [
    [row({ pageType: 'pages:booking' }), 'not a regular page'],
    [row({ content: '<h1>Old HTML</h1>' }), 'content is not in the block format'],
    [row({ content: '' }), 'content is not in the block format'],
    [row({ content: { type: 'doc', content: [{ type: 'paragraph', content: [] }] } }), 'no heading block'],
    [row({ content: doc('Bold', { marks: [{ type: 'bold' }] }) }), 'the first heading has formatting or a non-text part'],
    [row({ content: { type: 'doc', content: [{ type: 'heading', content: [{ type: 'hardBreak' }] }] } }), 'the first heading has formatting or a non-text part']
  ]
  for (const [r, reason] of bad) {
    assert.equal(checkPage(r, undefined).reason, reason)
    const net = fakeNet({ rows: [r] })
    const res = await run(net)
    assert.equal(res.code, 1)
    assert.ok(res.summary.includes(`pick another page: ${reason}`), res.summary)
    assert.equal(cfCalls(net.calls).length, 1, 'only the example.com probe')
  }
  assert.equal(checkPage(row({ pageType: 'core:regular' }), undefined).heading, 'Welcome home')
})

test('T2: content is picked as Renderer.vue does (an existing language without content → row.content, not en)', () => {
  const r = { content: 'B', translations: { nl: {}, en: { content: 'A' } } }
  assert.equal(pickContent(r, 'nl'), 'B')
  assert.equal(pickContent(r, 'de'), 'A')
  assert.equal(pickContent({ content: 'B' }, 'nl'), 'B')
  assert.equal(pickContent({ content: 'B', translations: JSON.stringify({ fr: { content: 'C' } }) }, 'fr'), 'C')
})

test('withChangedHeading changes the drawn field only, keeps its type, never touches title', () => {
  const r = row({ translations: { fr: { content: JSON.stringify(doc('Bonjour')) } } })
  const c = withChangedHeading(r, 'fr', 'Trial change')
  assert.equal(typeof c.translations.fr.content, 'string')
  assert.equal(checkPage(c, 'fr').heading, 'Trial change')
  assert.equal(c.title, r.title)
  assert.equal(c.content, r.content)
  assert.equal(checkPage(r, 'fr').heading, 'Bonjour', 'the original is untouched')
  const plain = withChangedHeading(row({ content: doc('Hi') }), undefined, 'New')
  assert.equal(typeof plain.content, 'object')
  assert.equal(checkPage(plain, undefined).heading, 'New')
})

test('T3: cost line — 10 s per picture → $0.025 per 100, 3600 fit in 10 hours', () => {
  assert.deepEqual(costLine(10), { per100Usd: 0.025, fitIn10h: 3600 })
})

test('T4: over a full run the only non-GET calls to the site are sign-in and sign-out', async () => {
  const net = fakeNet()
  const res = await run(net)
  assert.equal(res.code, 0, res.summary)
  const siteWrites = net.calls.filter(c => c.url.startsWith(BASE) && c.method !== 'GET').map(c => `${c.method} ${new URL(c.url).pathname}`)
  assert.deepEqual(siteWrites, ['POST /api/auth/sign-in/email', 'POST /api/auth/sign-out'])
  assert.equal(cfCalls(net.calls).length, 5, 'probe + 2 cases × 2 widths')
  assert.deepEqual(res.files.map(f => f.path), ['/tmp/shots/a-390.png', '/tmp/shots/a-1280.png', '/tmp/shots/b-390.png', '/tmp/shots/b-1280.png'])
  assert.match(res.summary, /4\.0 s browser/)
  assert.match(res.summary, /flat-colour check left out: needs a Playwright browser/)
  // case b carried the changed heading, never a changed title
  const caseB = JSON.parse(cfCalls(net.calls)[3].body)
  assert.match(headingFromBody(caseB), /^Trial change 2026-12-29T/)
})

test('T5: a 403 on the probe stops with the permission message and makes no further call', async () => {
  const net = fakeNet({ snap: () => response(403, { success: false }) })
  const res = await run(net)
  assert.equal(res.code, 1)
  assert.equal(net.calls.length, 1)
  assert.match(res.summary, /the Cloudflare token lacks Account → Browser Run → Edit/)
})

test('T6: a host outside *.pmcp.dev is refused before any call; no log holds the password, a cookie or the HTML', async () => {
  const refused = fakeNet()
  const r1 = await run(refused, { args: { base: 'https://velo.friendlyinter.net' } })
  assert.equal(r1.code, 1)
  assert.equal(refused.calls.length, 0)
  assert.match(r1.summary, /staging hosts/)

  const net = fakeNet()
  const res = await run(net)
  assert.ok(res.masked.includes(PASSWORD))
  assert.ok(res.masked.includes(COOKIE_VALUE))
  for (const line of res.logs) {
    assert.ok(!line.includes(PASSWORD), line)
    assert.ok(!line.includes(COOKIE_VALUE), line)
    assert.ok(!line.includes(HTML_MARKER), line)
    assert.ok(!line.includes('<html'), line)
  }
})

test('T7: a 422 on the wait → one retry without waitForSelector, reported as "the preview did not draw"', async () => {
  const notDrawn = '<html><body><div id="__nuxt"><p>Loading the preview…</p></div></body></html>'
  const net = fakeNet({
    snap: (body, n) => {
      if (n === 0) return response(200, answer('<p>Example Domain</p>'))
      if (body.waitForSelector) return response(422, { success: false })
      if (body.addScriptTag) return response(200, answer(notDrawn))
      return response(422, { success: false }) // the public address fails too
    }
  })
  const res = await run(net)
  assert.equal(res.code, 1)
  const cf = cfCalls(net.calls).map(c => JSON.parse(c.body))
  // per case-a width: wait (422) → retry → public; per case-b width: wait → retry
  assert.equal(cf.length, 1 + 3 + 3 + 2 + 2)
  const retry = cf[2]
  assert.equal(retry.waitForSelector, undefined)
  assert.equal(retry.waitForTimeout, 10000)
  assert.ok(retry.addScriptTag)
  const caseB = res.results.find(r => r.id === 'b-390')
  assert.equal(caseB.picture, false)
  assert.match(caseB.reason, /the preview did not draw \(HTTP 422\); \.page-renderer was not there; visible text: "Loading the preview…"/)
  assert.doesNotMatch(res.summary, /lacks Account/)
  assert.equal(res.files.length, 0)

  const both = fakeNet({ snap: (body, n) => (n === 0 ? response(200, answer('ok')) : body.waitForSelector ? response(422, {}) : response(504, {})) })
  const r2 = await run(both)
  assert.match(r2.results.find(r => r.id === 'b-1280').reason, /HTTP 422, then HTTP 504 without the wait/)
})
