// #5503 T4 — workflow wiring, read from the real workflow files (pattern: plan-hold.test.mjs).
// Run: node --test scripts/review-jobs-wiring.test.mjs
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const wf = (f) => readFileSync(`.github/workflows/${f}`, 'utf8')

/** The text of one job: from `  <job>:` to the next top-level job key. */
function jobBlock(yml, job) {
  const lines = yml.split('\n')
  const start = lines.findIndex((l) => l === `  ${job}:`)
  assert.ok(start >= 0, `job ${job} not found`)
  let end = lines.length
  for (let i = start + 1; i < lines.length; i++) if (/^ {2}[A-Za-z0-9_-]+:\s*$/.test(lines[i])) { end = i; break }
  return lines.slice(start, end).join('\n')
}

/** The steps of a job block, each as its own text. */
function steps(block) {
  return block.split(/\n(?= {6}- )/).slice(1)
}

const REVIEW_JOBS = [
  ['build-review.yml', 'review'],
  ['ticket-review.yml', 'review'],
  ['ticket-revise.yml', 'revise'],
  ['on-comment.yml', 'plan-review'],
]

for (const [file, job] of REVIEW_JOBS) {
  test(`${file} ${job}: pi writes a per-run session folder and a telemetry step reports usage`, () => {
    const block = jobBlock(wf(file), job)
    const piLines = block.split('\n').filter((l) => /^\s*pi --print/.test(l))
    assert.ok(piLines.length >= 1, 'has a pi --print line')
    for (const l of piLines) assert.match(l, /pi --print --approve --session-dir "\$RUNNER_TEMP\/pi-session"/)
    assert.match(block, /^ {6}usage: \$\{\{ steps\.telemetry\.outputs\.usage \}\}$/m)
    const tel = steps(block).find((s) => /^\s*id: telemetry$/m.test(s))
    assert.ok(tel, 'has an id: telemetry step')
    // why: telemetry must never fail the review — so the step has to carry continue-on-error
    assert.match(tel, /continue-on-error:\s+true/)
    assert.match(tel, /mktemp -d/)
    assert.match(tel, /git archive "origin\/\$\{\{ github\.event\.repository\.default_branch \}\}" scripts \.claude\/skills\/loop-station/)
    assert.match(tel, /pi-telemetry\.mjs" "\$RUNNER_TEMP\/pi-session" --session "\$RUNNER_TEMP\/pi-session"/)
    assert.doesNotMatch(tel, /secrets\./)
    assert.doesNotMatch(tel, /RUNNER_TEMP\/trusted/, 'never runs from a folder the reviewer can write to')
    // The telemetry step comes right after the pi step.
    const all = steps(block)
    const piIdx = all.findIndex((s) => /^ {6}- id: pi$/m.test(s))
    assert.equal(all.indexOf(tel), piIdx + 1)
  })
}

test('pi-key-canary.yml: one run at a time, no persisted credentials, no tee, the OAuth token only in the probe step', () => {
  const y = wf('pi-key-canary.yml')
  assert.match(y, /^concurrency:\n {2}group: pi-key-canary\n {2}cancel-in-progress: false$/m)
  assert.match(y, /persist-credentials: false/)
  assert.doesNotMatch(y, /\|\s*tee\b/)
  const all = steps(jobBlock(y, 'canary'))
  const withToken = all.filter((s) => s.includes('CLAUDE_CODE_OAUTH_TOKEN:'))
  assert.equal(withToken.length, 1)
  assert.match(withToken[0], /node scripts\/provider-key-canary\.mjs --out canary\.json/)
  assert.match(withToken[0], /set -o pipefail/)
  const notify = all.find((s) => s.includes('key-canary-notify.mjs'))
  assert.ok(notify, 'mails through scripts/key-canary-notify.mjs')
  assert.doesNotMatch(notify, /CLAUDE_CODE_OAUTH_TOKEN|PI_PROVIDER_KEY|OPENAI_KEY/)
  const install = all.find((s) => s.includes('@anthropic-ai/claude-code@'))
  assert.ok(install, 'installs the Claude CLI')
  assert.match(install, /setup-pi\/action\.yml/, 'reads the pinned version from setup-pi')
  // why: a failed install must not stop the probe, which reports it as an alerting error
  assert.match(install, /continue-on-error:\s+true/)
})

test('ci.yml runs the Loop Station suites', () => {
  // why: the recursive '.claude/**/*.test.mjs' glob is what picks up .claude/skills/loop-station/**
  assert.match(wf('ci.yml'), /run: node --test 'scripts\/\*\*\/\*\.test\.mjs' '\.claude\/\*\*\/\*\.test\.mjs'/)
})

test('setup-pi preflight error names the plan limit, not only the token', () => {
  const a = readFileSync('.github/actions/setup-pi/action.yml', 'utf8')
  assert.match(a, /could not complete a one-line prompt[^\n]*plan limit is reached[^\n]*token expired or was revoked/)
})
