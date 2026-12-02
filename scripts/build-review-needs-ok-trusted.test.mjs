// #4164 T2 (real entry point) — the verdict step's needs-ok check, run the way the workflow runs it:
// build the trusted copy with the step's own `git archive` paths, then run the step's inline script against
// that copy. A text grep of the YAML could not catch the copy missing an import (the root harness.config.mjs).
// node --test scripts/build-review-needs-ok-trusted.test.mjs
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, writeFileSync, mkdtempSync, rmSync } from 'node:fs'
import { execFileSync, spawnSync } from 'node:child_process'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = fileURLToPath(new URL('..', import.meta.url))
const wf = readFileSync(join(ROOT, '.github/workflows/build-review.yml'), 'utf8')
const step = wf.slice(wf.indexOf('- name: Post the verdict'), wf.indexOf('release-traffic:', wf.indexOf('- name: Post the verdict')))

// the paths the verdict step copies into $RUNNER_TEMP/trusted
const archivePaths = () => {
  const m = step.match(/git archive "\$DEF" ([^|]+)\| tar -x -C "\$RUNNER_TEMP\/trusted"/)
  assert.ok(m, 'verdict step builds the trusted copy with git archive')
  return m[1].trim().split(/\s+/)
}

// the inline node script that computes NEEDS_OK
const needsOkScript = () => {
  const from = step.indexOf('NEEDS_OK="$(T="$RUNNER_TEMP/trusted/scripts/lib"')
  assert.ok(from > 0, 'needs-ok block present')
  const open = step.indexOf("-e '", from) + 4
  const close = step.indexOf("')\"", open)
  assert.ok(open > 4 && close > open, 'inline script found')
  return step.slice(open, close)
}

function runInTrustedCopy(fixtures) {
  const dir = mkdtempSync(join(tmpdir(), 'trusted-'))
  try {
    const tar = execFileSync('git', ['archive', 'HEAD', ...archivePaths()], { cwd: ROOT, maxBuffer: 256 * 1024 * 1024 })
    execFileSync('tar', ['-x', '-C', dir], { input: tar })
    const D = join(dir, 'data')
    execFileSync('mkdir', ['-p', D])
    for (const [k, v] of Object.entries(fixtures)) writeFileSync(join(D, `nok-${k}.json`), JSON.stringify(v))
    // cwd outside the repo so nothing resolves from the full checkout
    return spawnSync('node', ['--input-type=module', '-e', needsOkScript()], {
      cwd: dir, encoding: 'utf8', env: { ...process.env, T: join(dir, 'scripts/lib'), D, OWNER_LOGIN: 'pmcp' },
    })
  } finally { rmSync(dir, { recursive: true, force: true }) }
}

const base = (over = {}) => ({
  pr: { labels: [], baseRefName: 'main', headRefName: 'work-4164' },
  files: [[{ filename: 'scripts/lib/example.mjs' }]],
  comments: [[]],
  commits: [[]],
  ...over,
})

test('T2: a work-* → main go with no owner ok prints 1 from the trusted copy (Next: reply ok to merge)', () => {
  const r = runInTrustedCopy(base())
  assert.equal(r.stderr, '', 'the trusted copy resolves every import')
  assert.equal(r.status, 0)
  assert.equal(r.stdout, '1')
})

test('T2: a work-* → epic go (build:approved merges it) prints nothing from the trusted copy', () => {
  const r = runInTrustedCopy(base({ pr: { labels: [], baseRefName: 'epic/4164-x', headRefName: 'work-4164' } }))
  assert.equal(r.stderr, '')
  assert.equal(r.status, 0)
  assert.equal(r.stdout, '')
})
