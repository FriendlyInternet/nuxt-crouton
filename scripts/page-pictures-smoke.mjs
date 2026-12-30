#!/usr/bin/env node
/**
 * page-pictures-smoke.mjs — the real check before workers/page-pictures deploys (#6036). Starts the
 * Worker under `wrangler dev` (its browser binding is `remote: true`, so Cloudflare's real Browser
 * Run is used), signs in to velo staging as the review login, asks for two pictures of a fixed page
 * written below, and passes only when both are PNGs of width 390 and 1280.
 *
 *   CLOUDFLARE_API_TOKEN=… CLOUDFLARE_ACCOUNT_ID=… REVIEW_SEED_SECRET=… node scripts/page-pictures-smoke.mjs
 *
 * Never prints a cookie value, the password or a picture; both secrets are masked (`::add-mask::`).
 * The pictures are not saved. Imports only node:* and relative files.
 * Starts wrangler in its own process group and stops the whole group, so the script ends by itself (#6049).
 */
import { spawn as nodeSpawn } from 'node:child_process'
import { pathToFileURL } from 'node:url'
import { reviewAccount } from './staging-get.mjs'
import { signIn, cookieHeader } from './lib/review-login.mjs'

const SITE = 'https://velo.pmcp.dev'
const WORKER = 'http://localhost:8787'
const PERMISSION_LINE = 'the staging Cloudflare token may lack Account → Browser Run → Edit (the trial used the repo-level token)'
const WIDTHS = [390, 1280]

export const SMOKE_PAGE = {
  id: 'smoke',
  pageType: 'regular',
  status: 'draft',
  content: {
    type: 'doc',
    content: [
      { type: 'heading', attrs: { level: 1 }, content: [{ type: 'text', text: 'Page pictures smoke' }] },
      { type: 'paragraph', content: [{ type: 'text', text: 'A fixed page drawn by the deploy check of the page-pictures Worker.' }] }
    ]
  }
}

/** A PNG's own width: IHDR width, big-endian uint32 at byte 16. Null when it is not a PNG. */
export function pngWidth(base64) {
  const buf = Buffer.from(String(base64 ?? ''), 'base64')
  if (buf.length < 24 || buf.readUInt32BE(0) !== 0x89504e47) return null
  return buf.readUInt32BE(16)
}

/** One width's verdict → { ok, line, browserError }. */
function checkEntry(entry, width) {
  if (!entry) return { ok: false, line: `${width}px: no entry` }
  if (entry.reason) return { ok: false, line: `${width}px: ${entry.reason}`, browserError: entry.reason === 'browser error' }
  const got = pngWidth(entry.png)
  if (got !== width) return { ok: false, line: `${width}px: the picture is ${got === null ? 'not a PNG' : `${got}px wide`}` }
  return { ok: true, line: `${width}px: picture, ${got}px wide` }
}

/** Pass/fail per entry → { ok, lines, browserError }. */
export function checkPictures(pictures) {
  const list = Array.isArray(pictures) ? pictures : []
  const results = WIDTHS.map(width => checkEntry(list.find(p => p?.width === width), width))
  return {
    ok: list.length === WIDTHS.length && results.every(r => r.ok),
    lines: results.map(r => r.line),
    browserError: results.some(r => r.browserError)
  }
}

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))

/** Stop a detached child and everything it started (its process group). No pid → nothing; already gone (ESRCH) → fine. */
export function stopTree(child) {
  if (!child?.pid) return
  try { process.kill(-child.pid, 'SIGTERM') } catch (e) { if (e?.code !== 'ESRCH') throw e }
}

/** Run the smoke. Every collaborator is injected. Returns the exit code. */
export async function runSmoke({ spawn = nodeSpawn, fetch = globalThis.fetch, env = process.env, log = console.log, now = Date.now, wait = sleep } = {}) {
  const missing = ['CLOUDFLARE_API_TOKEN', 'CLOUDFLARE_ACCOUNT_ID', 'REVIEW_SEED_SECRET'].find(k => !env[k])
  if (missing) { log(`::error::${missing} is not set.`); return 1 }

  const secrets = []
  const mask = (value) => { if (value) { secrets.push(value); log(`::add-mask::${value}`) } }
  const scrub = line => secrets.reduce((s, v) => s.split(v).join('***'), line)
  const tail = []
  const keep = (chunk) => {
    for (const line of String(chunk).split('\n')) if (line.trim()) tail.push(line)
    while (tail.length > 40) tail.shift()
  }
  const printTail = () => {
    log('--- last lines of wrangler dev ---')
    for (const line of tail) log(scrub(line))
    log(PERMISSION_LINE)
  }

  const { email, password } = reviewAccount('velo', env.REVIEW_SEED_SECRET)
  mask(password)

  const child = spawn('npx', ['--yes', 'wrangler@4', 'dev', '--port', '8787'], { cwd: 'workers/page-pictures', env, stdio: ['ignore', 'pipe', 'pipe'], detached: true })
  child.stdout?.on('data', keep)
  child.stderr?.on('data', keep)
  let jar = new Map()
  try {
    const started = now()
    let up = false
    while (now() - started < 60000) {
      try { await fetch(`${WORKER}/`); up = true; break } catch { await wait(1000) }
    }
    if (!up) { log('::error::wrangler dev did not answer within 60 s.'); printTail(); return 1 }

    const globalFetch = globalThis.fetch
    globalThis.fetch = fetch
    let loggedIn
    try { ({ loggedIn, jar } = await signIn(SITE, email, password)) } finally { globalThis.fetch = globalFetch }
    for (const value of jar.values()) mask(value)
    if (!loggedIn) { log(`::error::sign-in as ${email} failed.`); return 1 }

    const t0 = now()
    const res = await fetch(`${WORKER}/pictures`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        siteUrl: SITE,
        team: 'test1',
        page: SMOKE_PAGE,
        locale: 'en',
        cookies: Array.from(jar.entries()).map(([name, value]) => ({ name, value }))
      })
    })
    const seconds = ((now() - t0) / 1000).toFixed(1)
    const body = await res.json().catch(() => null)
    if (res.status !== 200) {
      log(`::error::the Worker answered HTTP ${res.status}${body?.reason ? `: ${body.reason}` : ''}`)
      printTail()
      return 1
    }
    const { ok, lines, browserError } = checkPictures(body?.pictures)
    for (const line of lines) log(line)
    log(`both widths in ${seconds} s`)
    if (!ok) {
      log('::error::the page-pictures smoke did not get both pictures.')
      if (browserError) printTail()
      return 1
    }
    log('page-pictures smoke passed: two pictures came back.')
    return 0
  } finally {
    if (jar.size) {
      await fetch(`${SITE}/api/auth/sign-out`, {
        method: 'POST', headers: { origin: SITE, cookie: cookieHeader(jar), 'content-type': 'application/json' }, body: '{}'
      }).catch(() => null)
    }
    stopTree(child)
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  process.exitCode = await runSmoke()
}
