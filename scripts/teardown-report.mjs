/**
 * #5901 — the PR comment teardown-on-removal.yml posts, built from what HAPPENED (each app's
 * results file written by `teardown-app.mjs --results`), never from the plan. The old inline
 * comment printed "✓ deleted" for every planned part whenever the step was green — so a run that
 * found nothing at all under the planned names said "Done" while the site kept serving.
 *
 * Pure apart from readResults (fs) — no GitHub calls; the workflow does the branch deletes and
 * passes what it did in `branchesByApp`. Tested in scripts/teardown-report.test.mjs.
 *
 *   readResults(dir, apps) → { [app]: { app, aborted, results, verdict } | null }
 *   buildReport({ apps, plan, resultsByApp, branchesByApp, runUrl }) → { body, bad }
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { teardownVerdict } from './teardown-app.mjs'

const TYPE_WORDS = { worker: 'worker', d1: 'database', kv: 'storage', bucket: 'bucket', address: 'address' }

/** Each app's `<dir>/<app>.json`; a missing or unreadable file gives null. */
export function readResults(dir, apps) {
  const out = {}
  for (const app of apps) {
    try {
      out[app] = JSON.parse(readFileSync(join(dir, `${app}.json`), 'utf8'))
    } catch {
      out[app] = null
    }
  }
  return out
}

/** One part, in exactly one of four words: deleted / not found under this name / left / NOT DELETED. */
export function partLine(r) {
  const what = `${TYPE_WORDS[r.type] ?? r.type} \`${r.name}\``
  if (r.status === 'deleted') return `- deleted: ${what}`
  if (r.status === 'absent') return `- not found under this name: ${what}`
  if (r.status === 'left') return `- left: ${what} — ${r.reason ?? 'no reason given'}`
  return `- NOT DELETED: ${what}`
}

/** The lines for one app's Cloudflare parts, plus its verdict. */
function appLines(res) {
  if (!res) {
    return { lines: ['- NOT DELETED: no results — the teardown crashed before writing them (see the run)'], bad: true, nothingFound: false }
  }
  const verdict = teardownVerdict({ aborted: res.aborted ?? null, results: res.results ?? [] })
  if (res.aborted) return { lines: [`- NOT DELETED: nothing was removed — ${res.aborted}`], bad: true, nothingFound: false }
  return { lines: (res.results ?? []).map(partLine), bad: verdict.bad > 0, nothingFound: verdict.nothingFound }
}

/** One app's section of the comment, plus whether it went wrong or found nothing. */
function appSection(app, { plan, resultsByApp, branchesByApp }) {
  const { lines, bad, nothingFound } = appLines(resultsByApp[app] ?? null)
  const notes = plan.filter(p => p.app === app).flatMap(row => (row.notes ?? []).map(n => `- ℹ ${n}`))
  const br = { removed: [], kept: [], failed: false, ...branchesByApp[app] }
  const out = [`#### \`${app}\``, ...lines, ...notes, `- branches removed: ${br.removed.join(', ') || 'none'}`]
  if (br.kept.length) out.push(`- branches kept: ${br.kept.join(', ')}`)
  return { text: out.join('\n'), bad: bad || br.failed, nothingFound }
}

function headline(apps, anyBad, anyNothing, runUrl) {
  const names = `\`${apps.join('`, `')}\``
  if (anyBad) return `🔴 **Issue — removing ${names} left something behind.** Check the run: ${runUrl}`
  if (anyNothing) return `🔴 **Issue — nothing was found for ${names} under the names it deployed with, so nothing was removed.** Check the names: ${runUrl}`
  return `✅ **Done — ${names} was removed from Cloudflare** and its branches cleaned up.`
}

export function buildReport({ apps = [], plan = [], resultsByApp = {}, branchesByApp = {}, runUrl = '' } = {}) {
  const sections = apps.map(app => appSection(app, { plan, resultsByApp, branchesByApp }))
  const anyBad = sections.some(s => s.bad)
  const anyNothing = sections.some(s => s.nothingFound)
  const head = headline(apps, anyBad, anyNothing, runUrl)
  const body = [
    head,
    '',
    '<details><summary>What was removed, and what was not</summary>',
    '',
    sections.map(s => s.text).join('\n\n'),
    '',
    'The database export is not uploaded (public repo, #3067); it exists only on the short-lived runner.',
    '',
    '</details>',
    '',
    '<sub>🤖 **pi.dev harness** · teardown-on-removal (CI) · #2865</sub>',
  ].join('\n')
  return { body, bad: anyBad || anyNothing }
}
