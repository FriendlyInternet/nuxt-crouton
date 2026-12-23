// covers: T5 (#5631) — runs the REAL "Pick the PR to review" run: block of build-review.yml under bash,
// with a fake `gh` on PATH. A hand-started review (pr only — no reason, no branch) skips while our
// App's "Build review" check runs on the head; body/outside reviews, CI-started runs and sweep
// dispatches (which pass `branch` and share the CI run's concurrency group) are not stopped by it.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, writeFileSync, mkdtempSync, chmodSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { inlineBlocks } from './workflow-inline-size.mjs'

const ROOT = fileURLToPath(new URL('..', import.meta.url))
const WF = '.github/workflows/build-review.yml'

function pickScript() {
  const text = readFileSync(join(ROOT, WF), 'utf8')
  const b = inlineBlocks(text, WF).find((x) => x.key === `${WF} › review › pr › run`)
  assert.ok(b, 'pick step run: block not found')
  return text.split('\n').slice(b.line, b.line + b.lines).map((l) => l.replace(/^ {10}/, ''))
    .join('\n').replaceAll('${{ github.repository }}', 'o/r')
}

// Fake gh: answers the calls the pick block makes from env fixtures.
const FAKE_GH = `#!/usr/bin/env node
const a = process.argv.slice(2), has = (s) => a.includes(s), j = (k) => JSON.parse(process.env[k])
const out = (s) => process.stdout.write(typeof s === 'string' ? s : JSON.stringify(s))
if (a[0] === 'pr' && a[1] === 'list') out('9\\n')
else if (a[0] === 'pr' && a[1] === 'view') out(a.includes('body') && a.includes('.body') ? 'the body\\n' : j('FAKE_PR'))
else if (a[0] === 'api' && a.some((x) => x.includes('/check-runs'))) out(has('--jq') ? '1\\n' : j('FAKE_CHECKS'))
else if (a[0] === 'api' && a.some((x) => x.includes('/comments'))) out('')
else { process.stderr.write('fake gh: unexpected ' + a.join(' ') + '\\n'); process.exit(3) }
`

const PR = { number: 9, headRefName: 'work-7', headRefOid: 'abc123', baseRefName: 'main', isDraft: false, author: { login: 'app/nuxt-harness' }, labels: [], state: 'OPEN' }
const running = { check_runs: [{ name: 'Build review', status: 'in_progress', conclusion: null, started_at: new Date(Date.now() - 5 * 60 * 1000).toISOString(), app: { slug: 'nuxt-harness' } }] }

function pick(env) {
  const dir = mkdtempSync(join(tmpdir(), 'pick-step-'))
  try {
    writeFileSync(join(dir, 'gh'), FAKE_GH)
    chmodSync(join(dir, 'gh'), 0o755)
    const outFile = join(dir, 'out')
    writeFileSync(outFile, '')
    const r = spawnSync('bash', ['-c', pickScript()], {
      cwd: ROOT,
      encoding: 'utf8',
      env: {
        PATH: `${dir}:${process.env.PATH}`, GITHUB_OUTPUT: outFile, GITHUB_STEP_SUMMARY: join(dir, 'sum'), RUNNER_TEMP: dir,
        INPUT_PR: '', INPUT_REASON: '', INPUT_BRANCH: '', HEAD_SHA: 'abc123', HEAD_BRANCH: 'work-7',
        FAKE_PR: JSON.stringify(PR), FAKE_CHECKS: JSON.stringify(running), ...env,
      },
    })
    assert.equal(r.status, 0, `pick block failed: ${r.stderr}`)
    const skip = /^skip=(\w+)$/m.exec(readFileSync(outFile, 'utf8'))?.[1]
    return { skip, stdout: r.stdout }
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

test('a hand-started review (pr only) skips while a Build review check runs', () => {
  const r = pick({ INPUT_PR: '9' })
  assert.equal(r.skip, 'true')
  assert.match(r.stdout, /already running/)
})

test('a hand-started review with no running check goes on', () => {
  assert.equal(pick({ INPUT_PR: '9', FAKE_CHECKS: JSON.stringify({ check_runs: [] }) }).skip, 'false')
})

test('body and outside reviews, a CI-started run and a sweep dispatch (branch) are not stopped by the running check', () => {
  assert.equal(pick({ INPUT_PR: '9', INPUT_REASON: 'body' }).skip, 'false')
  assert.equal(pick({ INPUT_PR: '9', INPUT_REASON: 'outside' }).skip, 'false')
  assert.equal(pick({}).skip, 'false')
  assert.equal(pick({ INPUT_PR: '9', INPUT_BRANCH: 'work-7' }).skip, 'false')
})

test('an unreadable check list fails open: the review goes on', () => {
  assert.equal(pick({ INPUT_PR: '9', FAKE_CHECKS: '"not an object"' }).skip, 'false')
})
