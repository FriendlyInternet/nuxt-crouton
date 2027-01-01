#!/usr/bin/env node
// site-shots.mjs — data and pictures for the layout tasks of the model test set (#6042, epic #5732).
//
// Two subcommands, both run by the work job (.github/workflows/eval-golden-work.yml) on the test site
// it started for this run, with the run's own sign-in session (SITE_SESSION, read from its file inside
// the step's `run:` line; never a job output, never in $GITHUB_ENV, never seen by the model):
//
//   seed  — before the model starts: 3 locations and 6 bookings from site/bookings.data.json, so a
//           list, a chart or a calendar on the model's page shows something. A refused call exits 1.
//   shoot — after the pages are read back: publish the task's page (no draft bar), open it at phone and
//           laptop width (plus 768 for layout-reception and layout-keep-open) and save a full-height PNG per width. Always
//           exits 0: a picture never changes a verdict. Writes <out>/shots.json
//           { "files": ["<task>-<run>-<width>.png"], "failed": [{ "width", "reason" }] } after every width.
//
//   SITE_SESSION=… node scripts/eval-golden/site-shots.mjs seed --data bookings.data.json --team-id <id>
//   SITE_SESSION=… node scripts/eval-golden/site-shots.mjs shoot --task layout-staff --run 1 \
//     --site-file site.json --pages site-out/pages.json --team-id <id> --deadline <epoch s> --out shots-out
//
// Imports resolve both in the checkout and in the job's stash (eg/scripts/eval-golden/ next to
// eg/scripts/lib/). Playwright is loaded from the checkout with createRequire (the stash has no node_modules).
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { parseArgs } from 'node:util'
import { pathToFileURL } from 'node:url'
import { landedWhereAsked, looksLikeErrorPage, looksLikeLoadingScreen } from '../lib/capture-validate.mjs'
import { PICTURE_TASKS } from './tasks.mjs'

const DEFAULT_BASE = 'http://localhost:3000'
const LOADING_WAIT_MS = 120_000
const LAYOUT_WAIT_MS = 20_000
const RELOAD_EVERY_MS = 2_000
const LAYOUT_SELECTOR = '.pane-block, .pane-block-empty'
/** The only picture names the result page prints (dispatch.mjs builtPart). */
export const SHOT_NAME = /^[a-z-]+-\d+-\d+\.png$/

/** The four headers every API call sends with the session (as e2e/page-tools.smoke.spec.ts). */
export function apiHeaders(base, cookie) {
  return { 'content-type': 'application/json', cookie, Origin: base, Referer: `${base}/` }
}

/** `today` (YYYY-MM-DD) plus n days, as YYYY-MM-DD (UTC). */
function addDays(today, n) {
  const d = new Date(`${today}T00:00:00Z`)
  d.setUTCDate(d.getUTCDate() + Number(n))
  return d.toISOString().slice(0, 10)
}

/**
 * The request bodies for the seed: `{ locations, bookings }`, each booking naming its location by index
 * (`locationIndex`). Dates are `today` + `dayOffset`. Throws on two bookings with the same location,
 * date and slot (default stock is 1, the site answers 409).
 */
export function bookingsPlan(data, today) {
  const locations = (data?.locations ?? []).map(l => ({ title: l.title, color: l.color, slots: l.slots, location: l.location }))
  const seen = new Set()
  const bookings = (data?.bookings ?? []).map((b) => {
    if (!locations[b.location]) throw new Error(`booking names location ${b.location}, which is not in the file`)
    const date = addDays(today, b.dayOffset ?? 0)
    const k = `${b.location}|${date}|${b.slot}`
    if (seen.has(k)) throw new Error(`two bookings at location ${b.location} on ${date} in slot ${b.slot}`)
    seen.add(k)
    return { locationIndex: b.location, body: { date, slot: [b.slot], quantity: 1, status: 'confirmed' } }
  })
  return { locations, bookings }
}

async function post(fetchImpl, base, cookie, path, body) {
  const res = await fetchImpl(`${base}${path}`, { method: 'POST', headers: apiHeaders(base, cookie), body: JSON.stringify(body) })
  const text = await res.text()
  if (!res.ok) throw new Error(`POST ${path}: ${res.status} ${text.slice(0, 300)}`)
  try { return JSON.parse(text) } catch { throw new Error(`POST ${path}: not JSON`) }
}

/** POST the locations, then the bookings (location index → the id the site returned). Throws on a refusal. */
export async function seedBookings({ base = DEFAULT_BASE, teamId, cookie, data, today = new Date().toISOString().slice(0, 10), fetch: fetchImpl = globalThis.fetch }) {
  const plan = bookingsPlan(data, today)
  const ids = []
  for (const loc of plan.locations) {
    const made = await post(fetchImpl, base, cookie, `/api/teams/${teamId}/bookings-locations`, loc)
    if (!made?.id) throw new Error(`POST /api/teams/${teamId}/bookings-locations: no id in the answer`)
    ids.push(made.id)
  }
  for (const b of plan.bookings) {
    await post(fetchImpl, base, cookie, `/api/teams/${teamId}/bookings-bookings`, { location: ids[b.locationIndex], ...b.body })
  }
  return { locations: ids.length, bookings: plan.bookings.length }
}

/** Phone and laptop; layout-reception and layout-keep-open also the 768 tablet their rules judge (#6127). */
export function widthsFor(task) {
  return task === 'layout-reception' || task === 'layout-keep-open' ? [390, 768, 1280] : [390, 1280]
}

export function shotName(task, run, width) {
  return `${task}-${run}-${width}.png`
}

/** The task's own page in site.json (by the PICTURE_TASKS slug), never the other seeded page; null when absent. */
export function targetPage({ task, site }) {
  const slug = PICTURE_TASKS[task]?.slug
  if (!slug) return null
  return (site?.pages ?? []).find(p => p.slug === slug) ?? null
}

/** The URL slug the public page answers to: translations.en.slug, else slug (translations may be a JSON string). */
export function currentSlug(row) {
  let tr = row?.translations
  if (typeof tr === 'string') {
    try { tr = JSON.parse(tr) } catch { tr = null }
  }
  return tr?.en?.slug || row?.slug || null
}

/** True when the export's page with this slug holds a layout block. */
function exportHasLayout(pages, slug) {
  const page = (pages?.pages ?? []).find(p => p && !p.extra && p.slug === slug)
  return Boolean(page?.blocks?.some(b => b?.type === 'paneBlock' && b?.attrs?.layout))
}

/** A short, single-line reason with the session's values blanked. */
function reasonOf(e, cookie) {
  let msg = String(e?.message ?? e).split('\n')[0].slice(0, 200)
  for (const part of String(cookie || '').split(';')) {
    const value = part.trim().split('=').slice(1).join('=')
    for (const s of [part.trim(), value]) if (s && s.length >= 8) msg = msg.split(s).join('***')
  }
  return msg
}

/** Playwright cookies from a Cookie header (`a=b; c=d`), for the site's address. */
function browserCookies(cookie, base) {
  return String(cookie || '').split(';').map(s => s.trim()).filter(Boolean).map((pair) => {
    const [name, ...rest] = pair.split('=')
    return { name, value: rest.join('='), url: base }
  })
}

async function readPage(page) {
  const html = await page.content().catch(() => '')
  const title = await page.title().catch(() => '')
  const text = await page.innerText('body').catch(() => '')
  return { html, title, text }
}

/**
 * Photograph the task's page. Always resolves to `{ files, failed }`, never throws; writes
 * `<out>/shots.json` after every width (and once before the first, so a stopped step leaves a file).
 * `deadline` is epoch milliseconds; `launch()` returns a Playwright browser.
 */
export async function shoot(opts) {
  const o = {
    base: DEFAULT_BASE, now: Date.now, fetch: globalThis.fetch, log: () => {}, sleep: ms => new Promise(r => setTimeout(r, ms)),
    ...opts,
  }
  o.base = String(o.base).replace(/\/+$/, '')
  const widths = widthsFor(o.task)
  const state = { files: [], failed: [] }
  const save = () => saveShots(o.out, state)
  const failRest = (from, reason) => {
    for (const w of widths.slice(from)) record(o, state, w, { reason })
    save()
    return state
  }
  save()

  const found = await publishTarget(o)
  if (found.reason) return failRest(0, found.reason)
  const view = { url: `${o.base}/${o.team}/en/${found.slug}`, hasLayout: exportHasLayout(o.pages, found.slug) }
  let browser
  try {
    for (const [i, width] of widths.entries()) {
      if (o.now() >= o.deadline) return failRest(i, 'no time left')
      try {
        browser ??= await o.launch()
        record(o, state, width, await shootWidth(o, browser, view, width))
      } catch (e) {
        record(o, state, width, { reason: reasonOf(e, o.cookie) })
      }
      save()
    }
  } finally {
    await Promise.resolve(browser?.close?.()).catch(() => {})
  }
  return state
}

function saveShots(out, state) {
  if (!out) return
  mkdirSync(out, { recursive: true })
  writeFileSync(join(out, 'shots.json'), JSON.stringify(state, null, 2) + '\n')
}

/** One width's outcome into the state and the log: `{ name }` or `{ reason }`. */
function record(o, state, width, { name, reason }) {
  if (name) state.files.push(name)
  else state.failed.push({ width, reason })
  o.log(`${width}: ${name || reason}`)
}

/**
 * Find the task's page, read its current slug (`GET …/pages-pages?ids=`, the list route: there is no
 * single-page GET) and publish it. After the export, so it cannot change the verdict; never save_page
 * (no MCP call at all). Returns `{ slug }` or `{ reason }`; never throws.
 */
async function publishTarget({ task, site, base, teamId, cookie, now, deadline, fetch: fetchImpl }) {
  try {
    const target = targetPage({ task, site })
    if (!target) return { reason: 'page not found' }
    if (now() >= deadline) return { reason: 'no time left' }
    const headers = apiHeaders(base, cookie)
    const res = await fetchImpl(`${base}/api/teams/${teamId}/pages-pages?ids=${encodeURIComponent(target.id)}`, { method: 'GET', headers })
    if (!res.ok) throw new Error(`GET pages-pages: ${res.status}`)
    const rows = await res.json().catch(() => null)
    const slug = currentSlug(Array.isArray(rows) ? rows.find(r => r?.id === target.id) : null)
    if (!slug) return { reason: 'page not found' }
    const pub = await fetchImpl(`${base}/api/teams/${teamId}/pages-pages/${target.id}`, {
      method: 'PATCH', headers, body: JSON.stringify({ status: 'published', visibility: 'public' }),
    })
    if (!pub.ok) throw new Error(`PATCH pages-pages: ${pub.status}`)
    return { slug }
  } catch (e) {
    return { reason: reasonOf(e, cookie) }
  }
}

const navTimeout = (o) => Math.max(1000, Math.min(60_000, o.deadline - o.now()))

/** The site runs `nuxt dev`: reload past its loading screen, up to 120 s or the deadline. */
async function pastLoading(o, page, response) {
  const until = Math.min(o.now() + LOADING_WAIT_MS, o.deadline)
  let seen = await readPage(page)
  while (looksLikeLoadingScreen(seen)) {
    if (o.now() >= until) return { reason: 'still loading' }
    await o.sleep(RELOAD_EVERY_MS)
    response = await page.reload({ waitUntil: 'load', timeout: navTimeout(o) })
    seen = await readPage(page)
  }
  return { response }
}

/** Why this page must not be photographed, or null. Waits for the layout only when the export has one. */
async function whyNot(o, page, view, response) {
  if (view.hasLayout) {
    try {
      await page.waitForSelector(LAYOUT_SELECTOR, { timeout: Math.max(1, Math.min(LAYOUT_WAIT_MS, o.deadline - o.now())) })
    } catch {
      return 'layout not shown'
    }
  }
  const seen = await readPage(page)
  if (looksLikeErrorPage({ status: response?.status?.(), text: seen.text, title: seen.title })) return 'error page'
  if (!landedWhereAsked(view.url, page.url())) return 'landed elsewhere'
  return null
}

/** One width: open the page as the run's user, check it, save the picture. `{ name }` or `{ reason }`. */
async function shootWidth(o, browser, view, width) {
  const context = await browser.newContext({ viewport: { width, height: 900 } })
  try {
    await context.addCookies(browserCookies(o.cookie, o.base))
    const page = await context.newPage()
    const loaded = await pastLoading(o, page, await page.goto(view.url, { waitUntil: 'load', timeout: navTimeout(o) }))
    if (loaded.reason) return loaded
    const reason = await whyNot(o, page, view, loaded.response)
    if (reason) return { reason }
    const name = shotName(o.task, o.run, width)
    await page.screenshot({ fullPage: true, path: join(o.out, name) })
    return { name }
  } finally {
    await Promise.resolve(context?.close?.()).catch(() => {})
  }
}

function readJsonQuiet(p) {
  try { return JSON.parse(readFileSync(p, 'utf8')) } catch { return null }
}

const OPTIONS = {
  data: { type: 'string' }, 'team-id': { type: 'string' }, base: { type: 'string' },
  task: { type: 'string' }, run: { type: 'string' }, 'site-file': { type: 'string' }, pages: { type: 'string' },
  deadline: { type: 'string' }, out: { type: 'string' }, checkout: { type: 'string' },
}

async function main(argv) {
  const [cmd, ...rest] = argv
  let values
  try {
    ({ values } = parseArgs({ args: rest, options: OPTIONS }))
  } catch (e) {
    process.stderr.write(`site-shots: ${e?.message ?? e}\n`)
    return cmd === 'shoot' ? 0 : 2 // shoot never fails the step: a picture never changes a verdict
  }
  const base = String(values.base || DEFAULT_BASE).replace(/\/+$/, '')
  const cookie = process.env.SITE_SESSION || ''
  const teamId = values['team-id'] || process.env.SITE_TEAM_ID || ''
  const log = line => process.stderr.write(`site-shots: ${line}\n`)
  if (cmd === 'seed') return seedCli(values, { base, cookie, teamId, log })
  if (cmd === 'shoot') {
    try {
      return await shootCli(values, { base, cookie, teamId, log })
    } catch (e) {
      log(reasonOf(e, cookie))
      return 0
    }
  }
  log('usage: site-shots.mjs seed|shoot …')
  return 2
}

/** `seed` from the command line: exit 1 (a failed step) on any refusal. */
async function seedCli(values, { base, cookie, teamId, log }) {
  try {
    if (!cookie) throw new Error('no session (SITE_SESSION is empty)')
    if (!teamId) throw new Error('no team id')
    const data = JSON.parse(readFileSync(values.data, 'utf8'))
    const made = await seedBookings({ base, teamId, cookie, data })
    console.log(`seeded ${made.locations} location(s) and ${made.bookings} booking(s)`)
    return 0
  } catch (e) {
    log(reasonOf(e, cookie))
    return 1
  }
}

/** `shoot` from the command line; `--deadline` is epoch seconds (the workflow's `date +%s` arithmetic). */
async function shootCli(values, { base, cookie, teamId, log }) {
  const site = readJsonQuiet(values['site-file']) || {}
  const out = values.out || 'shots-out'
  const deadline = Number(values.deadline) * 1000
  const launch = async () => {
    const req = createRequire(join(values.checkout || process.cwd(), 'package.json'))
    return req('@playwright/test').chromium.launch()
  }
  const state = await shoot({
    task: values.task, run: values.run, base, teamId, team: process.env.SITE_TEAM || site.team, cookie, site,
    pages: readJsonQuiet(values.pages), deadline: Number.isFinite(deadline) ? deadline : 0, launch, out, log,
  })
  console.log(`pictures: ${state.files.length} taken, ${state.failed.length} not`)
  return 0
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) process.exit(await main(process.argv.slice(2)))
