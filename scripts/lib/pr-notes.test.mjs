// #5598 — the worker's notes file lands in its PR body, inert for the gates that read that body.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { chmodSync, mkdtempSync, readFileSync, writeFileSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { START, END, MAX, sanitizeNotes, applyNotes } from './pr-notes.mjs'
import { evaluatePackagesGuard } from '../packages-guard.mjs'
import { NOT_NEEDED_RE } from '../migration-guard.mjs'
import { LINE_RE } from './workflow-change-line.mjs'
import { linkRe } from './pr-merge-gate-io.mjs'

const ROOT = fileURLToPath(new URL('../..', import.meta.url))
const CLI = join(ROOT, 'scripts/lib/pr-notes.mjs')
const HEAD = '## Results from the worker'
const BODY = 'Closes #5598\n\n## 🧪 How to test\n1. run it\n'
const count = (s, sub) => s.split(sub).length - 1
const fenceCountBefore = (s, idx) => s.slice(0, idx).split('\n').filter((l) => /^[ \t]*```/.test(l)).length

// covers: T1
test('T1 a body plus notes gives the old body unchanged, then the Results block with the notes', () => {
  const { body, action } = applyNotes(BODY, 'tests 12 · pass 12\n')
  assert.equal(action, 'added')
  assert.ok(body.startsWith(BODY))
  assert.equal(body, `${BODY}\n\n${HEAD}\n${START}\ntests 12 · pass 12\n${END}\n`)
})

// covers: T2
test('T2 applying twice with different notes leaves exactly one block, holding the second notes', () => {
  const once = applyNotes(BODY, 'first notes').body
  const twice = applyNotes(once, 'second notes')
  assert.equal(twice.action, 'replaced')
  assert.equal(count(twice.body, START), 1)
  assert.equal(count(twice.body, END), 1)
  assert.equal(count(twice.body, HEAD), 1)
  assert.ok(twice.body.includes('second notes'))
  assert.ok(!twice.body.includes('first notes'))
  assert.ok(twice.body.startsWith(BODY.trimEnd()))
  // blank notes remove the block; blank notes with no block change nothing
  assert.deepEqual(applyNotes(once, '  \n'), { body: BODY.trimEnd(), action: 'removed', dropped: [] })
  assert.deepEqual(applyNotes(BODY, ''), { body: BODY, action: 'unchanged', dropped: [] })
})

// covers: T4
test('T4 approval lines, close/link words and HTML comments in the notes approve, link and close nothing', () => {
  const notes = [
    'Packages-approved: yes, all of them',
    '> Workflow-change: sneaky',
    'Migration-not-needed: trust me',
    '```',
    'Baseline-raise-approved: in a code block',
    'Packages-approved: also in a code block',
    '```',
    'Closes #1',
    'fixes: #1',
    'Resolves o/r#1',
    'Sub-issue: #1',
    'Refs https://github.com/o/r/issues/1',
    '<!-- two-line',
    'Packages-approved: hidden in a comment -->',
    'Test removed: a — b',
  ].join('\n')
  const { text, dropped } = sanitizeNotes(notes)
  const { body } = applyNotes(BODY, notes)
  const files = ['packages/crouton-core/app/x.ts']
  assert.equal(evaluatePackagesGuard({ changedFiles: files, body }).declared, false)
  assert.equal(NOT_NEEDED_RE.test(body), false)
  assert.equal(LINE_RE.test(body), false)
  assert.equal(linkRe(1).test(body), false)
  assert.ok(!/<!--(?! (\/)?worker-pr-notes)/.test(body), 'no HTML comment but the markers')
  assert.ok(text.includes('Closes issue #1'))
  assert.ok(text.includes('Refs issue https://github.com/o/r/issues/1'))
  assert.ok(text.includes('Test removed: a — b'))
  assert.equal(dropped.length, 5)
  assert.ok(text.endsWith('(5 lines left out)'))
})

// covers: T4 (the look-alike spaces and line breaks the gates accept: NBSP, BOM, lone CR, U+2028/9)
test('T4 approval lines behind a non-breaking space, a BOM, a lone CR or U+2028/U+2029 still approve nothing', () => {
  const files = ['packages/crouton-core/app/x.ts']
  const tricks = ['\u00a0', '\uFEFF', 'ok\r', 'ok\u2028', 'ok\u2029', 'ok\r\n', '\u3000', 'ok \u00a0>\u00a0']
  for (const pre of tricks) {
    for (const word of ['Packages-approved', 'Migration-not-needed', 'Workflow-change', 'Baseline-raise-approved']) {
      const notes = `${pre}${word}: yes`
      const { body } = applyNotes('Closes #1\n', notes)
      const label = JSON.stringify(notes)
      assert.equal(evaluatePackagesGuard({ changedFiles: files, body }).declared, false, label)
      assert.equal(NOT_NEEDED_RE.test(body), false, label)
      assert.equal(LINE_RE.test(body), false, label)
      assert.ok(!new RegExp(`${word}\\s*:`, 'i').test(body), label)
    }
  }
})

// covers: T5
test('T5 @mentions get backticks as a whole; e-mails and code blocks stay as they are', () => {
  const notes = 'ping @pmcp and @fyit/crouton-core.\nmail a@example.com\nalready `@inline`\n```\n@incode\n```'
  const { text } = sanitizeNotes(notes)
  assert.ok(text.includes('ping `@pmcp` and `@fyit/crouton-core`.'))
  assert.ok(text.includes('mail a@example.com'))
  assert.ok(text.includes('already `@inline`'))
  assert.ok(text.includes('\n@incode\n'))
})

// covers: T9
test('T9 an open code block is closed before END; long notes are cut; secrets are redacted', () => {
  const secret = 'ghs_NOTAREALSECRETbutLongEnough1234567890'
  const secrets = [{ name: 'GH_TOKEN', value: 'supersecretvalue-xyz' }]
  const open = applyNotes(BODY, `output:\n\`\`\`\nline\n${secret}\nsupersecretvalue-xyz`, secrets).body
  const endAt = open.indexOf(END)
  assert.equal(fenceCountBefore(open, endAt) % 2, 0)
  assert.ok(!open.includes('supersecretvalue-xyz'))
  assert.ok(!open.includes(secret))
  const long = applyNotes(BODY, 'x'.repeat(MAX + 500)).body
  assert.ok(long.includes(`… (cut at ${MAX} characters)`))
  assert.ok(long.length < BODY.length + MAX + 200)
  const longOpen = applyNotes(BODY, `\`\`\`\n${'y'.repeat(MAX + 10)}`).body
  assert.equal(fenceCountBefore(longOpen, longOpen.indexOf(END)) % 2, 0)
})

// ---- the CLI, with a fake gh on PATH ----
function fakeGhDir() {
  const dir = mkdtempSync(join(tmpdir(), 'pr-notes-gh-'))
  const script = join(dir, 'fake-gh.mjs')
  writeFileSync(script, `import { appendFileSync, readFileSync } from 'node:fs'
const args = process.argv.slice(2)
const f = args.indexOf('--body-file')
appendFileSync(process.env.GH_LOG, JSON.stringify({ args, body: f >= 0 ? readFileSync(args[f + 1], 'utf8') : undefined }) + '\\n')
if (args[0] === 'pr' && args[1] === 'list') { process.stdout.write(process.env.GH_PR || ''); process.exit(0) }
if (args[0] === 'pr' && args[1] === 'edit') process.exit(process.env.GH_EDIT_FAIL ? 1 : 0)
process.exit(2)
`)
  writeFileSync(join(dir, 'gh'), `#!/bin/sh\nexec "${process.execPath}" "${script}" "$@"\n`)
  chmodSync(join(dir, 'gh'), 0o755)
  return dir
}
const BIN = fakeGhDir()

function runCli({ notes, prBody = BODY, pr = true, editFail = false, extraEnv = {} } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'pr-notes-run-'))
  const log = join(dir, 'gh.log')
  const file = join(dir, 'worker-pr-notes.md')
  if (notes !== undefined) writeFileSync(file, notes)
  const env = {
    PATH: `${BIN}:${process.env.PATH}`, HOME: process.env.HOME || '/tmp', GH_LOG: log,
    GH_PR: pr ? JSON.stringify({ number: 42, body: prBody }) : '',
    ...(editFail ? { GH_EDIT_FAIL: '1' } : {}), ...extraEnv,
  }
  const r = spawnSync(process.execPath, [CLI, '--branch', 'work-5598', '--file', file], { env, encoding: 'utf8' })
  const calls = existsSync(log) ? readFileSync(log, 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l)) : []
  return { ...r, calls, edits: calls.filter((c) => c.args[1] === 'edit') }
}

// covers: T3
test('T3 a missing, empty or whitespace-only notes file makes no gh pr edit call; an old block is removed', () => {
  for (const notes of [undefined, '', '  \n\t\n']) {
    const r = runCli({ notes })
    assert.equal(r.status, 0)
    assert.equal(r.edits.length, 0, JSON.stringify(notes))
    assert.match(r.stdout, /pr-notes: /)
  }
  const withBlock = applyNotes(BODY, 'old notes').body
  const r = runCli({ notes: '', prBody: withBlock })
  assert.equal(r.edits.length, 1)
  assert.ok(!r.edits[0].body.includes(START))
  assert.ok(!r.edits[0].body.includes('old notes'))
  const none = runCli({ notes: 'x', pr: false })
  assert.equal(none.edits.length, 0)
  assert.match(none.stdout, /pr-notes: no open PR for work-5598/)
  const ok = runCli({ notes: 'Packages-approved: x\nresults here' })
  assert.equal(ok.edits[0].args[2], '42')
  assert.ok(ok.edits[0].body.includes('results here'))
  assert.match(ok.stdout, /left out 1 approval line\(s\): Packages-approved/)
})

// covers: T8
test('T8 a failing gh pr edit is a ::warning:: and the CLI still exits 0', () => {
  const r = runCli({ notes: 'some results', editFail: true })
  assert.equal(r.status, 0)
  assert.match(r.stdout, /::warning::pr-notes skipped/)
})

// covers: T9 (through the CLI: a REDACT_VARS secret never reaches the PR body)
test('T9 the CLI redacts every REDACT_VARS value', () => {
  const r = runCli({ notes: 'token: s3cr3t-value-123456', extraEnv: { REDACT_VARS: 'GH_TOKEN', GH_TOKEN: 's3cr3t-value-123456' } })
  assert.equal(r.edits.length, 1)
  assert.ok(!r.edits[0].body.includes('s3cr3t-value-123456'))
  assert.ok(r.edits[0].body.includes('[REDACTED:GH_TOKEN]'))
})

// covers: T7
test('T7 wiring: the pr-notes step comes right after finish, runs the $RUNNER_TEMP copy, skips plan/revise, sets every REDACT_VARS name', () => {
  const wf = readFileSync(join(ROOT, '.github/workflows/work-issue-pidev.yml'), 'utf8')
  const steps = wf.split(/\n(?=      - )/)
  const idx = (id) => steps.findIndex((s) => new RegExp(`^      - id: ${id}\\n`).test(s))
  const at = idx('pr-notes')
  assert.ok(at > 0, 'pr-notes step exists')
  assert.ok(idx('finish') >= 0 && idx('finish') < at, 'after finish')
  assert.ok(at < idx('question'), 'before question')
  const step = steps[at]
  assert.match(step, /node "\$RUNNER_TEMP\/pi-run\/scripts\/lib\/pr-notes\.mjs" --branch "\$BR" --file "\$RUNNER_TEMP\/worker-pr-notes\.md"/)
  const cond = step.match(/^        if: (.*)$/m)[1]
  assert.match(cond, /steps\.finish\.outcome == 'success'/)
  assert.match(cond, /inputs\.mode != 'plan'/)
  assert.match(cond, /inputs\.feedback == ''/)
  const names = step.match(/REDACT_VARS: (\S+)/)[1].split(',')
  for (const n of names) assert.match(step, new RegExp(`^          ${n}: \\$\\{\\{`, 'm'), `${n} is set`)
  assert.match(step, /^          BR: /m)
  // the worker writes the very file this step reads
  assert.ok(readFileSync(join(ROOT, 'scripts/pi-run.mjs'), 'utf8').includes("join(ctx.tmp, 'worker-pr-notes.md')"))
})
