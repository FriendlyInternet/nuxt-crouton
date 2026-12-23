#!/usr/bin/env node
/**
 * #5631 — the "Build review" check run: while a build review runs, the commit shows a running
 * "Build review" check, so the safety-net sweep and a hand-started review can see it and wait.
 *
 * Pure functions (checkName, isReviewRunning, closeConclusion) plus a small CLI used by
 * .github/workflows/build-review.yml:
 *   create   --sha S --reason R        → POST an in_progress check run, print its id
 *   complete --id ID --conclusion success
 *   close    --id ID --posted 0|1      → completes the run unless it is already completed
 *   running                            → reads `gh api …/check-runs` JSON on stdin; exit 0 when a review runs
 * Each command touches only the id it was given. The check never ends as `failure`.
 */
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

export const APP_SLUG = 'nuxt-harness'
export const EXPIRE_MS = 35 * 60 * 1000

const SUFFIX = { body: ' (body)', outside: ' (outside)' }

/** The check name for a review started with `reason` ('' | 'body' | 'outside'). */
export const checkName = (reason) => `Build review${SUFFIX[reason] || ''}`

export const CHECK_NAMES = [checkName(''), checkName('body'), checkName('outside')]

/** Is a build review by our App running on this commit (started less than 35 minutes ago)? */
export function isReviewRunning(checkRuns, now = Date.now()) {
  return (checkRuns || []).some((r) => {
    if (!r || !CHECK_NAMES.includes(r.name) || r.app?.slug !== APP_SLUG || r.status === 'completed') return false
    const started = Date.parse(r.started_at || '')
    return Number.isFinite(started) && now - started < EXPIRE_MS
  })
}

/** How to close the check at the end of the run: null = leave it (already completed). Never 'failure'. */
export function closeConclusion({ status, posted }) {
  if (status === 'completed') return null
  return posted ? 'success' : 'neutral'
}

function args(argv) {
  const o = {}
  for (let i = 0; i < argv.length; i++) {
    if (argv[i].startsWith('--')) { o[argv[i].slice(2)] = argv[i + 1] ?? ''; i++ }
  }
  return o
}

function gh(path, method, fields = {}) {
  const a = ['api', path, '--method', method]
  for (const [k, v] of Object.entries(fields)) a.push('-f', `${k}=${v}`)
  return JSON.parse(execFileSync('gh', a, { encoding: 'utf8' }) || '{}')
}

const runsPath = () => `repos/${process.env.GITHUB_REPOSITORY}/check-runs`

function complete(id, conclusion) {
  gh(`${runsPath()}/${id}`, 'PATCH', { status: 'completed', conclusion, completed_at: new Date().toISOString() })
}

function need(o, key, cmd) {
  if (!o[key]) throw new Error(`${cmd} needs --${key}`)
  return o[key]
}

const COMMANDS = {
  running() {
    const j = JSON.parse(readFileSync(0, 'utf8') || '{}')
    return isReviewRunning(j.check_runs || []) ? 0 : 1
  },
  create(o) {
    const sha = need(o, 'sha', 'create')
    const r = gh(runsPath(), 'POST', { name: checkName(o.reason || ''), head_sha: sha, status: 'in_progress', started_at: new Date().toISOString() })
    process.stdout.write(`${r.id}\n`)
    return 0
  },
  complete(o) {
    complete(need(o, 'id', 'complete'), o.conclusion === 'neutral' ? 'neutral' : 'success')
    return 0
  },
  close(o) {
    const id = need(o, 'id', 'close')
    const r = gh(`${runsPath()}/${id}`, 'GET')
    const c = closeConclusion({ status: r.status, posted: o.posted === '1' })
    if (c) complete(id, c)
    else console.log(`check ${id} already completed — left alone`)
    return 0
  },
}

export function main(argv = process.argv.slice(2)) {
  const [cmd, ...rest] = argv
  const run = Object.hasOwn(COMMANDS, cmd || '') ? COMMANDS[cmd] : null
  if (!run) throw new Error(`unknown command: ${cmd || '(none)'} (create|complete|close|running)`)
  return run(args(rest))
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  try {
    process.exitCode = main()
  } catch (e) {
    console.error(`build-review-check: ${e.message}`)
    process.exitCode = 2
  }
}
