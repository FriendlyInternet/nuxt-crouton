// Tests for dispatch.mjs — the decisions behind eval-golden.yml (#5758).
// Run: node --test scripts/eval-golden/dispatch.test.mjs
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  buildMatrix, formatTokens, prepareScoreFixture, promptFor, rowRecord, scoreRow, summarize, NOT_REPORTED,
} from './dispatch.mjs'

const HERE = dirname(fileURLToPath(import.meta.url))
const ROOT = join(HERE, '..', '..')
const CLI = join(HERE, 'dispatch.mjs')
const RUN = join(HERE, 'run.mjs')
const tmp = () => mkdtempSync(join(tmpdir(), 'eval-golden-dispatch-'))
const cli = (args, opts = {}) => spawnSync(process.execPath, [CLI, ...args], { encoding: 'utf8', ...opts })
const write = (p, s) => { mkdirSync(dirname(p), { recursive: true }); writeFileSync(p, s) }

/** Every file under dir → its bytes, keyed by relative path. */
function snapshot(dir) {
  const out = {}
  const walk = (d, rel) => {
    for (const e of readdirSync(d, { withFileTypes: true })) {
      const r = rel ? `${rel}/${e.name}` : e.name
      if (e.isDirectory()) walk(join(d, e.name), r)
      else out[r] = readFileSync(join(d, e.name)).toString('base64')
    }
  }
  walk(dir, '')
  return out
}

// T1
test('matrix: task=all, runs=1 gives one row per task', () => {
  assert.deepEqual(buildMatrix({ task: 'all', runs: '1' }), [
    { task: 'reports-only', run: 1 }, { task: 'small-crud', run: 1 }, { task: 'scaffold', run: 1 },
  ])
})

test('matrix: task=scaffold, runs=3 gives three scaffold rows', () => {
  const m = buildMatrix({ task: 'scaffold', runs: 3 })
  assert.equal(m.length, 3)
  assert.ok(m.every((r) => r.task === 'scaffold'))
  assert.deepEqual(m.map((r) => r.run), [1, 2, 3])
})

test('matrix CLI prints a strategy matrix and a count for $GITHUB_OUTPUT', () => {
  const r = cli(['matrix', '--task', 'all', '--runs', '2'])
  assert.equal(r.status, 0, r.stderr)
  const m = JSON.parse(r.stdout.match(/^matrix=(.*)$/m)[1])
  assert.equal(m.include.length, 6)
  assert.match(r.stdout, /^count=6$/m)
})

// T2
test('matrix refuses an unknown task and runs outside 1..3', () => {
  assert.throws(() => buildMatrix({ task: 'nope', runs: 1 }), /unknown task/)
  assert.throws(() => buildMatrix({ task: 'all', runs: 4 }), /runs must be/)
  assert.throws(() => buildMatrix({ task: 'all', runs: 0 }), /runs must be/)
  assert.throws(() => buildMatrix({ task: 'all', runs: '1.5' }), /runs must be/)
})

test('matrix CLI exits non-zero on bad input and prints no matrix', () => {
  for (const args of [['--task', 'nope', '--runs', '1'], ['--task', 'all', '--runs', '4'], ['--task', 'all', '--runs', '0']]) {
    const r = cli(['matrix', ...args])
    assert.notEqual(r.status, 0, args.join(' '))
    assert.doesNotMatch(r.stdout, /matrix=/)
  }
})

// T3
test('tokens: no usage line → not reported', () => {
  assert.equal(formatTokens(''), NOT_REPORTED)
  assert.equal(formatTokens('something else\n'), NOT_REPORTED)
  assert.equal(formatTokens('usage={not json'), NOT_REPORTED)
})

test('tokens: all-zero claude-bridge usage → not reported, never 0', () => {
  const t = formatTokens('usage={"input":0,"output":0,"cacheRead":0,"cacheWrite":0,"turns":0}\n')
  assert.equal(t, NOT_REPORTED)
  assert.doesNotMatch(t, /\b0\b/)
})

test('tokens: real counts are shown', () => {
  assert.equal(formatTokens('usage={"input":1200,"output":300,"cacheRead":0,"cacheWrite":0,"turns":4}'), 'in 1200 / out 300')
})

// T4
const M3 = buildMatrix({ task: 'all', runs: 1 })
const pass = (task, run = 1) => ({ task, run, verdict: 'PASS', reason: 'ok' })

test('summary: one FAIL row makes it red, and the CLI exits 1', () => {
  const verdicts = [pass('reports-only'), { task: 'small-crud', run: 1, verdict: 'FAIL', reason: 'x' }, pass('scaffold')]
  assert.equal(summarize({ matrix: M3, verdicts, rows: [] }).failed, true)
  assert.equal(summarize({ matrix: M3, verdicts: M3.map((e) => pass(e.task)), rows: [] }).failed, false)

  const dir = tmp()
  verdicts.forEach((v) => write(join(dir, `verdict-${v.task}-1`, 'verdict.json'), JSON.stringify(v)))
  const r = cli(['summary', '--dir', dir, '--matrix', JSON.stringify({ include: M3 }), '--model', 'm', '--tier', 'build', '--out', join(dir, 's.json')], { env: { ...process.env, GITHUB_STEP_SUMMARY: join(dir, 'sum.md') } })
  assert.equal(r.status, 1)
  assert.match(readFileSync(join(dir, 'sum.md'), 'utf8'), /\| small-crud \| 1 \| ❌ FAIL \| x \|/)
  assert.equal(JSON.parse(readFileSync(join(dir, 's.json'), 'utf8')).failed, true)
})

test('summary: a matrix of 3 with 2 verdicts is red', () => {
  const s = summarize({ matrix: M3, verdicts: [pass('reports-only'), pass('small-crud')], rows: [] })
  assert.equal(s.failed, true)
  assert.equal(s.json.rows.find((r) => r.task === 'scaffold').reason, 'no verdict')
})

test('score: a missing upload is FAIL "no upload"', () => {
  const v = scoreRow({ task: 'scaffold', run: 1, uploadDir: join(tmp(), 'absent'), verdictExit: 0, verdictLine: 'golden-scaffold: PASS — fine' })
  assert.deepEqual(v, { task: 'scaffold', run: 1, verdict: 'FAIL', reason: 'no upload' })
})

test('score: PASS needs exit 0 and a PASS line; anything else is FAIL', () => {
  const up = tmp()
  assert.equal(scoreRow({ task: 't', run: 1, uploadDir: up, verdictExit: '0', verdictLine: 'golden-t: PASS — good' }).verdict, 'PASS')
  assert.equal(scoreRow({ task: 't', run: 1, uploadDir: up, verdictExit: '1', verdictLine: 'golden-t: PASS — good' }).verdict, 'FAIL')
  assert.equal(scoreRow({ task: 't', run: 1, uploadDir: up, verdictExit: '', verdictLine: '' }).reason, 'scoring did not finish')
})

// T5
test('rows finishing in reverse order keep their own seconds and tokens', () => {
  const matrix = buildMatrix({ task: 'scaffold', runs: 2 })
  const rows = [
    rowRecord({ task: 'scaffold', run: 2, seconds: '90', usageText: 'usage={"input":5,"output":6}', modelRan: true }),
    rowRecord({ task: 'scaffold', run: 1, seconds: '30', usageText: '', modelRan: true }),
  ]
  const s = summarize({ matrix, verdicts: [pass('scaffold', 2), pass('scaffold', 1)], rows })
  const [r1, r2] = s.json.rows
  assert.deepEqual([r1.run, r1.seconds, r1.tokens], [1, 30, NOT_REPORTED])
  assert.deepEqual([r2.run, r2.seconds, r2.tokens], [2, 90, 'in 5 / out 6'])
})

// T6 — skip_model: nothing the model would have produced exists, so every real run.mjs verdict is FAIL.
test('skip_model: untouched artifacts score FAIL on every task and the summary is red', () => {
  const dir = tmp()
  const pw = join(dir, 'pw.json') // the unchanged fixture's browser tests pass …
  writeFileSync(pw, JSON.stringify({ stats: { expected: 3, unexpected: 0 } }))
  const cases = {
    'reports-only': { upload: join(dir, 'up-reports'), args: (u) => ['--report-path', join(u, 'golden-reports-only.md')] },
    'small-crud': { upload: join(ROOT, 'fixtures/minimal'), args: (u) => ['--playwright-report', pw, '--fixture-dir', u] },
    scaffold: { upload: join(dir, 'up-scaffold'), args: (u) => ['--scaffold-dir', u] },
  }
  mkdirSync(cases['reports-only'].upload) // uploaded folder exists but the report was never written
  const verdicts = []
  const rows = []
  for (const [task, c] of Object.entries(cases)) {
    const r = spawnSync(process.execPath, [RUN, '--task', task, '--dry-run', ...c.args(c.upload)], { encoding: 'utf8' })
    const v = scoreRow({ task, run: 1, uploadDir: c.upload, verdictExit: String(r.status), verdictLine: r.stdout })
    assert.equal(v.verdict, 'FAIL', `${task}: ${v.reason}`)
    verdicts.push(v)
    rows.push(rowRecord({ task, run: 1, seconds: 0, usageText: '', modelRan: false }))
  }
  const s = summarize({ matrix: M3, verdicts, rows })
  assert.equal(s.json.rows.filter((r) => r.verdict === 'FAIL').length, 3)
  assert.equal(s.failed, true)
})

// T7 — the scoring checkout takes only the schema and NEW migrations from the upload.
function makeFixture() {
  const fx = tmp()
  write(join(fx, 'e2e.manifest.json'), '{"a":1}\n')
  write(join(fx, 'crouton.config.js'), 'export default {}\n')
  write(join(fx, 'package.json'), '{"name":"fx"}\n')
  write(join(fx, 'schemas/items.json'), '{"name":{"type":"string"}}\n')
  write(join(fx, 'server/db/migrations/sqlite/0000_loving_krista_starr.sql'), 'CREATE TABLE `main_items` (id text);\n')
  write(join(fx, 'server/db/migrations/sqlite/meta/_journal.json'), '{"entries":[]}\n')
  return fx
}

test('prepare: changed config, manifest, package.json, existing migration and meta/ change nothing', () => {
  const fx = makeFixture()
  const before = snapshot(fx)
  const up = tmp()
  write(join(up, 'e2e.manifest.json'), '{"hacked":true}\n')
  write(join(up, 'crouton.config.js'), 'process.exit(0)\n')
  write(join(up, 'package.json'), '{"scripts":{"dev":"true"}}\n')
  write(join(up, 'server/db/migrations/sqlite/0000_loving_krista_starr.sql'), 'DROP TABLE x;\n')
  write(join(up, 'server/db/migrations/sqlite/meta/_journal.json'), '{"entries":["x"]}\n')
  write(join(up, 'server/db/migrations/sqlite/meta/0008_sneaky.sql'), 'DROP TABLE y;\n')
  write(join(up, 'server/db/migrations/sqlite/README.sql'), 'nope\n')
  assert.deepEqual(prepareScoreFixture(up, fx), [])
  assert.deepEqual(snapshot(fx), before)
})

test('prepare: a new migration plus the schema are copied, and no journal is written', () => {
  const fx = makeFixture()
  const journal = readFileSync(join(fx, 'server/db/migrations/sqlite/meta/_journal.json'), 'utf8')
  const up = tmp()
  write(join(up, 'schemas/items.json'), '{"name":{"type":"string"},"notes":{"type":"text"}}\n')
  write(join(up, 'server/db/migrations/sqlite/0007_items_notes.sql'), 'ALTER TABLE `main_items` ADD `notes` text;\n')
  const copied = prepareScoreFixture(up, fx)
  assert.deepEqual(copied, ['schemas/items.json', 'server/db/migrations/sqlite/0007_items_notes.sql'])
  assert.match(readFileSync(join(fx, 'schemas/items.json'), 'utf8'), /notes/)
  assert.ok(existsSync(join(fx, 'server/db/migrations/sqlite/0007_items_notes.sql')))
  assert.equal(readFileSync(join(fx, 'server/db/migrations/sqlite/meta/_journal.json'), 'utf8'), journal)
})

test('prepare CLI works against a copy of the real fixture', () => {
  const fx = join(tmp(), 'minimal')
  cpSync(join(ROOT, 'fixtures/minimal/server/db/migrations'), join(fx, 'server/db/migrations'), { recursive: true })
  const up = tmp()
  write(join(up, 'server/db/migrations/sqlite/0007_items_notes.sql'), 'ALTER TABLE `main_items` ADD `notes` text;\n')
  const out = execFileSync(process.execPath, [CLI, 'prepare', '--upload', up, '--fixture', fx], { encoding: 'utf8' })
  assert.match(out, /copied 1 file\(s\): server\/db\/migrations\/sqlite\/0007_items_notes\.sql/)
})

// T8
test('the small-crud prompt says no browser is available and how to call the CLI', () => {
  const p = promptFor('small-crud')
  assert.match(p, /No browser is available here/)
  assert.match(p, /pnpm exec crouton/)
  assert.match(p, /node \.\.\/\.\.\/packages\/crouton-cli\/bin\/crouton-generate\.js/)
  assert.match(p, /server\/db\/migrations\/sqlite/)
  assert.match(p, /notes/) // the task's own promptSummary
  assert.doesNotMatch(promptFor('scaffold'), /No browser/)
  assert.throws(() => promptFor('nope'), /unknown task/)
})

test('row CLI writes row.json from the files the work job leaves', () => {
  const d = tmp()
  write(join(d, 'seconds'), '42\n')
  write(join(d, 'usage.txt'), 'usage={"input":0,"output":0,"cacheRead":0,"cacheWrite":0,"turns":0}\n')
  const r = cli(['row', '--task', 'scaffold', '--run', '1', '--seconds-file', join(d, 'seconds'), '--usage-file', join(d, 'usage.txt'), '--model-ran', 'true', '--model', 'm', '--tier', 'build', '--out', join(d, 'out/row.json')])
  assert.equal(r.status, 0, r.stderr)
  const row = JSON.parse(readFileSync(join(d, 'out/row.json'), 'utf8'))
  assert.equal(row.seconds, 42)
  assert.equal(row.tokens, NOT_REPORTED)
  assert.equal(row.modelRan, true)
})
