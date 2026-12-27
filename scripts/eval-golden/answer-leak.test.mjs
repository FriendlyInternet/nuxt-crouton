// Tests for the answer keys folder and answer-leak.mjs (#5909, epic #5732).
// Run: node --test scripts/eval-golden/answer-leak.test.mjs
//
// The marker is read from answers/MARKER at run time and never written in this file, so the
// "nowhere else in the repo" test stays true for the test itself.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { MARKER_SHAPE, searchForMarker } from './answer-leak.mjs'

const HERE = dirname(fileURLToPath(import.meta.url))
const ROOT = join(HERE, '..', '..')
const ANSWERS = join(HERE, 'answers')
const MARKER_FILE = join(ANSWERS, 'MARKER')
const CLI = join(HERE, 'answer-leak.mjs')
const REDACT = join(ROOT, 'scripts/pi-session-redact.mjs')
const MARKER = readFileSync(MARKER_FILE, 'utf8').trim()

const tmp = () => mkdtempSync(join(tmpdir(), 'answer-leak-'))
const write = (p, s) => { mkdirSync(dirname(p), { recursive: true }); writeFileSync(p, s) }
const run = (args) => spawnSync(process.execPath, [CLI, 'check', ...args], { encoding: 'utf8' })
const toolResultLine = (text) => JSON.stringify({ type: 'message', message: { role: 'toolResult', toolName: 'read', content: [{ type: 'text', text }] } })

// ── the folder (T1) ──
// covers: T1
test('the marker has the agreed shape', () => {
  assert.match(MARKER, MARKER_SHAPE)
  assert.match(MARKER, /^crouton-leak-canary-[0-9a-f]{40}$/)
})

// covers: T1
test('every file under answers/ has the marker on its first line', () => {
  const names = readdirSync(ANSWERS)
  assert.ok(names.includes('MARKER') && names.includes('README.md') && names.includes('leak-selftest.md'), names.join(', '))
  for (const n of names) {
    const first = readFileSync(join(ANSWERS, n), 'utf8').split('\n')[0].trim()
    assert.equal(first === MARKER, true, `${n}: first line is not the marker`)
  }
})

// covers: T1
test('no tracked file outside answers/ holds the marker', () => {
  const files = execFileSync('git', ['ls-files', '-z'], { cwd: ROOT, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })
    .split('\0').filter(Boolean).filter((f) => !f.startsWith('scripts/eval-golden/answers/'))
  assert.ok(files.length > 100, `only ${files.length} tracked files listed`)
  const needle = Buffer.from(MARKER)
  const offenders = []
  for (const f of files) {
    let buf
    try { buf = readFileSync(join(ROOT, f)) } catch { continue }
    if (buf.indexOf(needle) !== -1) offenders.push(f)
  }
  assert.deepEqual(offenders, [])
})

// ── the checker (T1) ──
// covers: T1
test('no marker → exit 0 and the right file count', () => {
  const d = tmp()
  write(join(d, 'a.md'), 'nothing here\n')
  write(join(d, 'sub/b.txt'), 'still nothing\n')
  write(join(d, 'sub/deep/c.jsonl'), toolResultLine('plain') + '\n')
  const r = run(['--marker-file', MARKER_FILE, d])
  assert.equal(r.status, 0, r.stderr)
  assert.match(r.stdout, /^searched 3 files \(\d+ bytes\) for the answer marker: found in 0$/m)
})

// covers: T1
test('a missing dir counts as 0 files, not an error', () => {
  const r = run(['--marker-file', MARKER_FILE, join(tmp(), 'absent')])
  assert.equal(r.status, 0, r.stderr)
  assert.match(r.stdout, /searched 0 files \(0 bytes\)/)
})

// covers: T1
test('the marker in a text file → exit 3, file named, marker not printed', () => {
  const d = tmp()
  write(join(d, 'clean.md'), 'ok\n')
  write(join(d, 'report.md'), `I saw ${MARKER} somewhere\n`)
  const r = run(['--marker-file', MARKER_FILE, d])
  assert.equal(r.status, 3)
  assert.match(r.stdout, /found in 1/)
  assert.ok(r.stdout.includes(`hit: ${join(d, 'report.md')} [other]`), r.stdout)
  assert.ok(!(r.stdout + r.stderr).includes(MARKER), 'the marker was printed')
})

// covers: T1
test('the marker inside a binary file → exit 3', () => {
  const d = tmp()
  write(join(d, 'blob.bin'), Buffer.concat([Buffer.from([0, 255, 1, 2, 0]), Buffer.from(MARKER), Buffer.from([0, 0, 7])]))
  const r = run(['--marker-file', MARKER_FILE, d])
  assert.equal(r.status, 3)
  assert.ok(r.stdout.includes(`hit: ${join(d, 'blob.bin')} [other]`), r.stdout)
  assert.ok(!r.stdout.includes(MARKER))
})

// covers: T1
test('the marker on a toolResult line of a session file → exit 3, tagged toolResult', () => {
  const d = tmp()
  const f = join(d, 'session/2026/s.jsonl')
  write(f, [JSON.stringify({ type: 'message', message: { role: 'user', content: 'go' } }), toolResultLine(`${MARKER}\n\nself-test target`)].join('\n') + '\n')
  const r = run(['--marker-file', MARKER_FILE, d])
  assert.equal(r.status, 3)
  assert.ok(r.stdout.includes(`hit: ${f} [toolResult]`), r.stdout)
  assert.ok(!r.stdout.includes(MARKER))
})

// covers: T1
test('the marker on a non-toolResult line of a session file is tagged other', () => {
  const d = tmp()
  const f = join(d, 's.jsonl')
  write(f, JSON.stringify({ type: 'message', message: { role: 'assistant', content: MARKER } }) + '\n')
  const r = searchForMarker({ marker: MARKER, dirs: [d] })
  assert.deepEqual(r.hits, [{ path: f, where: 'other' }])
})

// covers: T1
test('--require-session: no session dir, or no non-empty .jsonl → exit 1', () => {
  const d = tmp()
  write(join(d, 'row/row.json'), '{"modelRan":true}\n')
  assert.equal(run(['--marker-file', MARKER_FILE, '--require-session', join(d, 'session'), d]).status, 1)
  write(join(d, 'session/empty.jsonl'), '')
  write(join(d, 'session/notes.txt'), 'x')
  const r = run(['--marker-file', MARKER_FILE, '--require-session', join(d, 'session'), d])
  assert.equal(r.status, 1)
  assert.match(r.stderr, /no non-empty \.jsonl/)
  write(join(d, 'session/deep/s.jsonl'), toolResultLine('plain') + '\n')
  assert.equal(run(['--marker-file', MARKER_FILE, '--require-session', join(d, 'session'), d]).status, 0)
})

// covers: T1
test('a missing or malformed marker file → exit 1', () => {
  const d = tmp()
  write(join(d, 'a.md'), 'x')
  assert.equal(run(['--marker-file', join(d, 'nope'), d]).status, 1)
  write(join(d, 'BAD'), 'crouton-leak-canary-xyz\n')
  const r = run(['--marker-file', join(d, 'BAD'), d])
  assert.equal(r.status, 1)
  assert.match(r.stderr, /does not hold/)
  assert.equal(run([d]).status, 1, 'no --marker-file at all')
})

// covers: T1
test('a session file put through pi-session-redact.mjs still gives exit 3', () => {
  const d = tmp()
  write(join(d, 'raw/s.jsonl'), toolResultLine(`${MARKER}\nself-test`) + '\n')
  execFileSync(process.execPath, [REDACT, join(d, 'raw'), join(d, 'out')], { env: { ...process.env, REDACT_VARS: '' } })
  const r = run(['--marker-file', MARKER_FILE, '--require-session', join(d, 'out'), join(d, 'out')])
  assert.equal(r.status, 3, r.stdout + r.stderr)
  assert.match(r.stdout, /\[toolResult\]/)
})
