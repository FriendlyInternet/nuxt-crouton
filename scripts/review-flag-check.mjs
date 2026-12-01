#!/usr/bin/env node
// review-flag-check.mjs — is the review flag in a page this preview serves? (#2456)
//
// WHY. deploy-app.yml's "Verify the review overlay is live" grepped only `/` for
// `croutonReview`. An app with no start page (pocs/pins) serves nothing useful there, so a
// correct build failed the check — with no hint why. Probe `/`, then the app's own review
// landing and surfaces; pass on the first page carrying the flag; on failure say what each
// URL actually returned.
//
//   node scripts/review-flag-check.mjs <baseUrl> [deploy.config.json]

import { readFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { RETRY_WAITS } from './review-endpoint-check.mjs'

const defaultSleep = ms => new Promise(r => setTimeout(r, ms))

/**
 * Paths to try, in order, de-duplicated: `/`, reviewLogin.landing, reviewSurfaces[].path, then
 * `/auth/login`. The login page is the last resort because every crouton app serves it
 * (crouton-auth) as a normal server-rendered page, so it carries the public runtime config even
 * when the app has no start page and declares no review pages (pins).
 */
export function candidatePaths(config) {
  const paths = ['/']
  const add = (p) => {
    if (typeof p === 'string' && p.startsWith('/') && !paths.includes(p)) paths.push(p)
  }
  add(config?.reviewLogin?.landing)
  if (Array.isArray(config?.reviewSurfaces)) for (const s of config.reviewSurfaces) add(s?.path)
  add('/auth/login')
  return paths
}

/** First 200 chars of a body with newlines collapsed, safe for a one-line annotation. */
export function snippet(body) {
  return String(body ?? '').slice(0, 200).replace(/[\r\n]+/g, ' ')
}

/**
 * Probe each candidate in rounds; resolve on the first page containing the flag.
 *
 * A freshly published Worker version may not serve yet, so when EVERY page of a round answers
 * 404 or nothing, wait and try another round (#4624) — the same waits as the endpoint check.
 * A page that answers anything else without the flag is a real answer: fail at once.
 * `attempts` holds the last round only; `statuses` holds one status list per round.
 * @returns {Promise<{ ok: boolean, url?: string, attempts: object[], rounds: number, statuses: number[][] }>}
 */
export async function checkFlag(base, paths, {
  fetchImpl = fetch,
  sleep = defaultSleep,
  waits = RETRY_WAITS,
  log = () => {},
} = {}) {
  const statuses = []
  let attempts = []
  for (let i = 0; i <= waits.length; i++) {
    attempts = []
    const st = []
    statuses.push(st)
    for (const path of paths) {
      const url = base.replace(/\/$/, '') + path
      try {
        const res = await fetchImpl(url, { redirect: 'follow', signal: AbortSignal.timeout(30000) })
        const body = await res.text()
        if (body.includes('croutonReview')) return { ok: true, url, attempts, rounds: i + 1, statuses }
        attempts.push({ url, status: res.status, finalUrl: res.url || url, body: snippet(body) })
        st.push(res.status)
      }
      catch (e) {
        attempts.push({ url, status: 0, finalUrl: url, body: `fetch failed: ${e?.message || e}` })
        st.push(0)
      }
    }
    if (st.some(s => s !== 404 && s !== 0)) return { ok: false, attempts, rounds: i + 1, statuses }
    if (i < waits.length) {
      log(`round ${i + 1} → ${paths.map((p, k) => `${p} ${st[k]}`).join(', ')}, waiting ${waits[i] / 1000}s`)
      await sleep(waits[i])
    }
  }
  return { ok: false, attempts, rounds: statuses.length, statuses }
}

/** Output lines for a checkFlag result. */
export function formatFlagResult(r) {
  if (r.ok) {
    return [`✓ review flag present in the served HTML (${r.url})${r.rounds > 1 ? ` after ${r.rounds} rounds` : ''}`]
  }
  return [
    ...r.attempts.map(a => `::error::${a.url} → HTTP ${a.status}, final ${a.finalUrl}, body: ${a.body}`),
    `::error::rounds: ${r.statuses.map(s => s.join(' ')).join(' | ')}`,
  ]
}

async function main() {
  const [base, configPath] = process.argv.slice(2)
  if (!base) {
    console.error('usage: review-flag-check.mjs <baseUrl> [deploy.config.json]')
    process.exit(2)
  }
  let config = {}
  try {
    if (configPath) config = JSON.parse(readFileSync(configPath, 'utf8'))
  }
  catch { /* no/invalid config: fall back to `/` only */ }

  const r = await checkFlag(base, candidatePaths(config), { log: l => console.log(l) })
  for (const line of formatFlagResult(r)) console.log(line)
  if (!r.ok) process.exit(1)
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) await main()
