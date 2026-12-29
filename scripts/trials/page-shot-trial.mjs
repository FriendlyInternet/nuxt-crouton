#!/usr/bin/env node
/**
 * page-shot-trial.mjs — TEMPORARY trial (#6012, step 1 of epic #4121): can Cloudflare's Browser Run
 * snapshot action photograph the page editor's preview (`/admin/<team>/pages-preview`) on a staging
 * site, signed in as the review login, with a page handed to it that is not saved — at 390 and
 * 1280 px — and how long / how much does one picture take? Removed by step 2 of #4121 or a chore.
 *
 *   CLOUDFLARE_ACCOUNT_ID=… CLOUDFLARE_API_TOKEN=… REVIEW_SEED_SECRET=… \
 *     node scripts/trials/page-shot-trial.mjs --base https://velo.pmcp.dev --team test1 \
 *       --slug <published-page-slug> [--locale fr] --out <dir>
 *
 * The only write calls to the site are sign-in and sign-out (everything else is a GET). Never logs
 * a request body, the returned HTML (except a ≤200-char visible-text excerpt), the password or a
 * cookie value; the password and cookie values are masked (`::add-mask::`) before they are used.
 * Imports only node:* and relative files — the CI test runs on bare Node.
 */
import { writeFile as fsWriteFile, mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { reviewAccount, stagingGuard } from '../staging-get.mjs'
import { signIn, cookieHeader, jarToContextCookies } from '../lib/review-login.mjs'
import { landedWhereAsked, looksLikeErrorPage, looksLikeLoadingScreen } from '../lib/capture-validate.mjs'

export const VIEWPORTS = [{ width: 390, height: 844 }, { width: 1280, height: 900 }]
const RENDER_SELECTOR = '.page-renderer .block-content'
const PERMISSION_LINE = 'the Cloudflare token lacks Account → Browser Run → Edit'
const FLAT_COLOUR_LINE = 'flat-colour check left out: needs a Playwright browser'

/** Renderer.vue:102-105 — only a regular page draws block content. */
export function isRegularPage(pageType) {
  const pt = pageType
  return !pt || pt === 'regular' || pt === 'core:regular' || pt === 'pages:regular' || String(pt).endsWith(':regular')
}

function parseMaybeJson(value) {
  if (typeof value !== 'string') return value
  try { return JSON.parse(value) } catch { return value }
}

function translationsOf(row) {
  const tr = parseMaybeJson(row?.translations)
  return tr && typeof tr === 'object' ? tr : null
}

/** Where the drawn content lives: `{ lang }` for translations[lang].content, `{ lang: null }` for row.content. */
function contentSource(row, locale) {
  const tr = translationsOf(row)
  if (!tr) return { lang: null }
  const lang = tr[locale] ? locale : (tr.en ? 'en' : null)
  if (lang && tr[lang]?.content) return { lang }
  return { lang: null }
}

/** Renderer.vue:57-64 exactly: no translations → row.content; else (tr[locale] || tr.en)?.content || row.content. */
export function pickContent(row, locale) {
  const tr = translationsOf(row)
  if (!tr) return row?.content
  const localeData = tr[locale] || tr.en
  return localeData?.content || row?.content
}

/** First language in `translations` that has content, else undefined. */
export function defaultLocale(row) {
  const tr = translationsOf(row)
  if (!tr) return undefined
  return Object.keys(tr).find(lang => tr[lang]?.content)
}

function asDoc(content) {
  const doc = parseMaybeJson(content)
  return doc && typeof doc === 'object' && doc.type === 'doc' && Array.isArray(doc.content) ? doc : null
}

/** Is the page drawable as block content with a plain first heading? → { ok, heading, doc } | { ok: false, reason }. */
export function checkPage(row, locale) {
  if (!row) return { ok: false, reason: 'no page with that slug' }
  if (!isRegularPage(row.pageType)) return { ok: false, reason: 'not a regular page' }
  const doc = asDoc(pickContent(row, locale))
  if (!doc) return { ok: false, reason: 'content is not in the block format' }
  const block = doc.content.find(b => b?.type === 'heading')
  if (!block) return { ok: false, reason: 'no heading block' }
  const nodes = Array.isArray(block.content) ? block.content : []
  const plain = nodes.length > 0 && nodes.every(n => n?.type === 'text' && (!n.marks || n.marks.length === 0))
  if (!plain) return { ok: false, reason: 'the first heading has formatting or a non-text part' }
  const heading = nodes.map(n => n.text ?? '').join('')
  if (!heading.trim()) return { ok: false, reason: 'the first heading is empty' }
  return { ok: true, heading, doc }
}

/** Deep copy of the row with the drawn content's first heading replaced by one plain text node. Never touches title. */
export function withChangedHeading(row, locale, text) {
  const copy = structuredClone(row)
  const { lang } = contentSource(row, locale)
  const trWasString = typeof copy.translations === 'string'
  const tr = lang ? translationsOf(copy) : null
  const original = lang ? tr[lang].content : copy.content
  const doc = structuredClone(asDoc(original))
  if (!doc) return copy
  const block = doc.content.find(b => b?.type === 'heading')
  if (block) block.content = [{ type: 'text', text }]
  const written = typeof original === 'string' ? JSON.stringify(doc) : doc
  if (lang) {
    tr[lang].content = written
    copy.translations = trWasString ? JSON.stringify(tr) : tr
  } else {
    copy.content = written
  }
  return copy
}

const collapse = s => String(s ?? '').replace(/\s+/g, ' ').trim()

/** Visible text of HTML: drop script/style elements, strip tags, decode entities, collapse whitespace. */
export function visibleText(html) {
  const stripped = String(html ?? '')
    .replace(/<script\b[^>]*>[\s\S]*?<\/script\s*>/gi, ' ')
    .replace(/<style\b[^>]*>[\s\S]*?<\/style\s*>/gi, ' ')
    .replace(/<[^>]*>/g, ' ')
  const decoded = stripped
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d)))
    .replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&')
  return collapse(decoded)
}

/** Index of the first opening tag whose class list holds `page-renderer`, or -1. */
function rendererIndex(html) {
  const re = /<[a-z][^>]*\bclass\s*=\s*(["'])([^"']*)\1[^>]*>/gi
  for (let m; (m = re.exec(String(html ?? '')));) {
    if (m[2].split(/\s+/).includes('page-renderer')) return m.index
  }
  return -1
}

/** Visible text from the `.page-renderer` element onward, or null when there is none. */
export function drawnText(html) {
  const i = rendererIndex(html)
  return i < 0 ? null : visibleText(String(html).slice(i))
}

/** The script handed to the page: post the page every 250 ms until the preview has drawn. */
export function injectedScript(page, locale) {
  const payload = JSON.stringify({ type: 'crouton-pages:preview', page, locale }).replace(/<\//g, '<\\/')
  return `(function(){var msg=${payload};var t=setInterval(function(){` +
    `if(document.querySelector('.page-renderer')){clearInterval(t);return}` +
    `window.postMessage(msg,location.origin)},250)})();`
}

/** Request body for the Browser Run snapshot action. `wait: false` is the step-8 diagnostic retry. */
export function snapshotBody({ url, cookies, viewport, page, locale, wait = true }) {
  const body = {
    url,
    cookies,
    viewport: { width: viewport.width, height: viewport.height },
    gotoOptions: { waitUntil: 'load' }
  }
  if (page) body.addScriptTag = [{ content: injectedScript(page, locale) }]
  if (wait) {
    body.waitForSelector = { selector: RENDER_SELECTOR }
    body.waitForTimeout = 1500
  } else {
    body.waitForTimeout = 10000
  }
  return body
}

/** Judge a snapshot answer → { picture: true, png, checks } | { picture: false, reason, checks }. */
export function judgeAnswer({ json, askedPath, heading }) {
  const html = json?.result?.content ?? ''
  const png = json?.result?.screenshot
  const meta = json?.meta && typeof json.meta === 'object' ? json.meta : {}
  const checks = []
  const fails = []
  if (typeof meta.finalUrl === 'string') {
    const ok = landedWhereAsked(askedPath, meta.finalUrl)
    checks.push({ name: 'landed where asked', ran: true, ok })
    if (!ok) fails.push('did not land on the asked page')
  } else {
    checks.push({ name: 'landed where asked', ran: false, why: 'no meta.finalUrl in the answer' })
  }
  const errorPage = looksLikeErrorPage({ status: meta.status, title: meta.title ?? '', text: visibleText(html) })
  checks.push({ name: 'error page', ran: true, ok: !errorPage })
  if (errorPage) fails.push('looks like an error or sign-in page')
  const loading = looksLikeLoadingScreen({ html })
  checks.push({ name: 'loading screen', ran: true, ok: !loading })
  if (loading) fails.push('looks like a loading screen')
  const drawn = drawnText(html)
  const headingOk = drawn !== null && drawn.includes(collapse(heading))
  checks.push({ name: 'heading drawn', ran: true, ok: headingOk })
  if (drawn === null) fails.push('no .page-renderer in the answer')
  else if (!headingOk) fails.push('the heading is not in the drawn page')
  checks.push({ name: 'flat colour', ran: false, why: 'needs a Playwright browser' })
  if (!png) fails.push('no screenshot in the answer')
  return fails.length ? { picture: false, reason: fails.join('; '), checks } : { picture: true, png, checks }
}

/** 100 pictures at $0.09 per browser hour, and how many fit in the included 10 hours. */
export function costLine(secondsPerPicture) {
  const s = Number(secondsPerPicture)
  return {
    per100Usd: Math.round((100 * s / 3600) * 0.09 * 1e6) / 1e6,
    fitIn10h: s > 0 ? Math.floor(36000 / s) : Infinity
  }
}

const excerpt = (html) => {
  const drawn = drawnText(html)
  return { rendererThere: drawn !== null, text: (drawn ?? visibleText(html)).slice(0, 200) }
}

/** Run the trial. Every collaborator is injected so the test fakes the network. Returns { code, summary, results }. */
export async function runTrial({ args, env, fetch, log = () => {}, mask = () => {}, writeFile, now = Date.now }) {
  const out = []
  const results = []
  const say = (line) => { out.push(line); log(line) }
  const finish = async (code) => {
    const summary = out.join('\n')
    if (env.GITHUB_STEP_SUMMARY) await writeFile(env.GITHUB_STEP_SUMMARY, `${summary}\n`, { flag: 'a' })
    return { code, summary, results }
  }
  const stop = (line) => { say(line); return finish(1) }
  const base = String(args.base ?? '').replace(/\/+$/, '')
  const bad = inputProblem(base, args, env)
  if (bad) return stop(bad)

  const { email, password } = reviewAccount(new URL(base).hostname.split('.')[0], env.REVIEW_SEED_SECRET)
  mask(password)
  const snapshot = snapshotCaller({ env, fetch, now })

  const probeProblem = await probe(snapshot, say)
  if (probeProblem) return stop(probeProblem)

  const { loggedIn, jar } = await signInWith(fetch, base, email, password)
  for (const value of jar.values()) mask(value)
  if (!loggedIn) return stop(`Stopped: sign-in as ${email} failed.`)
  const siteHeaders = { origin: base, cookie: cookieHeader(jar) }
  try {
    const row = await readPage(fetch, base, args, siteHeaders)
    const locale = args.locale || defaultLocale(row)
    const check = checkPage(row, locale)
    if (!check.ok) return await stop(`pick another page: ${check.reason}`)
    const changed = `Trial change ${new Date(now()).toISOString()}`
    const cases = [
      { name: 'a', label: 'saved page', page: row, heading: check.heading },
      { name: 'b', label: 'unsaved heading change', page: withChangedHeading(row, locale, changed), heading: changed }
    ]
    const ctx = { base, previewPath: `/admin/${args.team}/pages-preview`, cookies: jarToContextCookies(jar, base), locale, snapshot, slug: args.slug }
    results.push(...await shootAll(cases, ctx, (file, png) => writeFile(join(args.out, `${file}.png`), Buffer.from(png, 'base64'))))
    report(say, results, locale)
    return await finish(results.every(r => r.picture && !r.fallback) ? 0 : 1)
  } finally {
    await fetch(`${base}/api/auth/sign-out`, {
      method: 'POST', headers: { ...siteHeaders, 'content-type': 'application/json' }, body: '{}'
    }).catch(() => null)
  }
}

/** The first reason the run must not start, or ''. Refuses a non-staging host before any call. */
function inputProblem(base, args, env) {
  const refusal = stagingGuard(base)
  if (refusal) return refusal
  const missing = ['CLOUDFLARE_ACCOUNT_ID', 'CLOUDFLARE_API_TOKEN', 'REVIEW_SEED_SECRET'].find(key => !env[key])
  if (missing) return `${missing} is not set.`
  if (!args.team || !args.slug || !args.out) return 'Usage: --base <url> --team <team> --slug <slug> [--locale <lang>] --out <dir>'
  return ''
}

/** A timed call to the Browser Run snapshot action → { ok, status, json, seconds, browserSeconds }. */
function snapshotCaller({ env, fetch, now }) {
  const endpoint = `https://api.cloudflare.com/client/v4/accounts/${env.CLOUDFLARE_ACCOUNT_ID}/browser-run/snapshot`
  return async (body) => {
    const t0 = now()
    const res = await fetch(endpoint, {
      method: 'POST',
      headers: { authorization: `Bearer ${env.CLOUDFLARE_API_TOKEN}`, 'content-type': 'application/json' },
      body: JSON.stringify(body)
    })
    const seconds = (now() - t0) / 1000
    const msUsed = Number(res.headers.get('x-browser-ms-used'))
    const json = await res.json().catch(() => null)
    return { ok: res.ok, status: res.status, json, seconds, browserSeconds: msUsed > 0 ? msUsed / 1000 : null }
  }
}

/** Step 1 — does the token have the Browser Run permission at all? Returns a stop line, or ''. */
async function probe(snapshot, say) {
  const res = await snapshot({ url: 'https://example.com', viewport: { width: 390, height: 844 } })
  if (res.status === 401 || res.status === 403) return `Stopped: ${PERMISSION_LINE} (probe answered HTTP ${res.status}).`
  if (!res.ok) return `Stopped: the example.com probe answered HTTP ${res.status}.`
  say(`Probe ok: example.com in ${res.seconds.toFixed(1)} s.`)
  return ''
}

/** signIn (review-login.mjs) calls the global fetch; point it at the injected one for this call only. */
async function signInWith(fetch, base, email, password) {
  const globalFetch = globalThis.fetch
  globalThis.fetch = fetch
  try { return await signIn(base, email, password) } finally { globalThis.fetch = globalFetch }
}

/** GET the team's pages and return the row with the asked slug (undefined when absent). */
async function readPage(fetch, base, args, headers) {
  const res = await fetch(`${base}/api/teams/${encodeURIComponent(args.team)}/pages-pages`, { method: 'GET', headers })
  const list = await res.json().catch(() => null)
  const rows = Array.isArray(list) ? list : (Object.values(list ?? {}).find(Array.isArray) ?? [])
  return rows.find(r => r?.slug === args.slug)
}

/** Every case at every width, in order; good pictures are saved through `save(file, png)`. */
async function shootAll(cases, ctx, save) {
  const results = []
  for (const c of cases) {
    for (const viewport of VIEWPORTS) {
      const result = await shootCase({ ...ctx, c, viewport })
      results.push(result)
      if (result.picture) await save(result.file, result.png)
    }
  }
  return results
}

/** One case at one width: snapshot, judge; on an error answer one diagnostic retry and (case a) the public address. */
async function shootCase({ c, viewport, base, previewPath, cookies, locale, snapshot, slug }) {
  const id = `${c.name}-${viewport.width}`
  const res = await snapshot(snapshotBody({ url: `${base}${previewPath}`, cookies, viewport, page: c.page, locale }))
  const timing = { seconds: res.seconds, browserSeconds: res.browserSeconds }
  if (res.ok) {
    const judged = judgeAnswer({ json: res.json, askedPath: previewPath, heading: c.heading })
    return { id, file: id, label: c.label, width: viewport.width, ...timing, ...judged }
  }
  const retry = await snapshot(snapshotBody({ url: `${base}${previewPath}`, cookies, viewport, page: c.page, locale, wait: false }))
  let reason
  if (retry.ok) {
    const ex = excerpt(retry.json?.result?.content ?? '')
    reason = `the preview did not draw (HTTP ${res.status}); .page-renderer ${ex.rendererThere ? 'was' : 'was not'} there; visible text: "${ex.text}"`
  } else {
    reason = `the preview did not draw: HTTP ${res.status}, then HTTP ${retry.status} without the wait`
  }
  const failed = { id, file: id, label: c.label, width: viewport.width, ...timing, picture: false, reason, checks: [] }
  if (c.name !== 'a') return failed
  const publicPath = `/${slug}`
  const pub = await snapshot(snapshotBody({ url: `${base}${publicPath}`, cookies, viewport }))
  if (!pub.ok) return { ...failed, reason: `${reason}; public address: HTTP ${pub.status}` }
  const judged = judgeAnswer({ json: pub.json, askedPath: publicPath, heading: c.heading })
  return {
    ...failed,
    ...(judged.picture ? { picture: true, png: judged.png, file: `a-public-${viewport.width}`, fallback: true } : {}),
    reason: `${reason}; public address: ${judged.picture ? 'picture' : judged.reason}`,
    checks: judged.checks,
    seconds: pub.seconds,
    browserSeconds: pub.browserSeconds
  }
}

function report(say, results, locale) {
  say(`### Page picture trial (#6012) — locale ${locale ?? '(none)'}`)
  for (const r of results) {
    const browser = r.browserSeconds == null ? 'n/a' : `${r.browserSeconds.toFixed(1)} s`
    const ran = r.checks.filter(k => k.ran).map(k => `${k.name}${k.ok ? '' : ' ✗'}`).join(', ') || 'none'
    const skipped = r.checks.filter(k => !k.ran).map(k => `${k.name} (${k.why})`).join(', ') || 'none'
    const verdict = r.picture ? (r.fallback ? `picture of the public address — ${r.reason}` : 'picture') : `failed — ${r.reason}`
    say(`- ${r.label} @ ${r.width}px: ${verdict} · ${r.seconds.toFixed(1)} s wall · ${browser} browser · checks ran: ${ran} · not run: ${skipped}`)
  }
  const billed = results.map(r => r.browserSeconds).filter(x => x != null)
  const pool = billed.length ? billed : results.map(r => r.seconds)
  const mean = pool.reduce((a, b) => a + b, 0) / (pool.length || 1)
  const cost = costLine(mean)
  say(`- Mean ${mean.toFixed(1)} s per picture (${billed.length ? 'browser time' : 'wall clock'}): 100 pictures ≈ $${cost.per100Usd}; ${cost.fitIn10h} fit in the included 10 hours.`)
  say(`- ${FLAT_COLOUR_LINE}`)
}

function parseArgs(argv) {
  const take = (flag) => { const i = argv.indexOf(flag); return i >= 0 ? argv[i + 1] : undefined }
  return { base: take('--base'), team: take('--team'), slug: take('--slug'), locale: take('--locale') || undefined, out: take('--out') }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const args = parseArgs(process.argv.slice(2))
  if (args.out) await mkdir(args.out, { recursive: true })
  const { code } = await runTrial({
    args,
    env: process.env,
    fetch: globalThis.fetch,
    log: line => console.log(line),
    mask: value => process.stdout.write(`::add-mask::${value}\n`),
    writeFile: fsWriteFile
  })
  process.exitCode = code
}
