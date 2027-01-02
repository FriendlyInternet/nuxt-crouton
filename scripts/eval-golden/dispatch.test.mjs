// Tests for dispatch.mjs — the decisions behind eval-golden.yml (#5758).
// Run: node --test scripts/eval-golden/dispatch.test.mjs
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  buildMatrix, formatTokens, piArgsFor, prepareBlockFiles, prepareScoreFixture, promptFor, readDetail, rowRecord, scoreRow, siteInfo, summarize, NOT_REPORTED,
} from './dispatch.mjs'
import { KEEP_TASKS, LAYOUT_RULES, LAYOUT_TASKS, PAGE_EDIT, filesOf, getTask } from './tasks.mjs'

const HERE = dirname(fileURLToPath(import.meta.url))
const ROOT = join(HERE, '..', '..')
const CLI = join(HERE, 'dispatch.mjs')
const RUN = join(HERE, 'run.mjs')
const tmp = () => mkdtempSync(join(tmpdir(), 'eval-golden-dispatch-'))
const cli = (args, opts = {}) => spawnSync(process.execPath, [CLI, ...args], { encoding: 'utf8', ...opts })
const write = (p, s) => { mkdirSync(dirname(p), { recursive: true }); writeFileSync(p, s) }
const PAGE_EDIT_KEY = join(HERE, 'answers', 'page-edit.json')
/** The answer key (line 1, the marker, dropped). */
const pageEditKey = () => { const t = readFileSync(PAGE_EDIT_KEY, 'utf8'); return JSON.parse(t.slice(t.indexOf('\n') + 1)) }
/** What site-export.mjs writes when nobody touched the seeded site. */
const seedExport = () => ({
  toolCalls: null,
  pages: pageEditKey().pages.map((p) => ({ slug: p.slug, title: p.title, unsavedAtEnd: false, blocks: p.seedBlocks })),
})
const LAYOUT_IDS = ['layout-visitor', 'layout-staff', 'layout-reception']
const KEEP_IDS = ['layout-keep-add', 'layout-keep-text', 'layout-keep-open']
// a task may read another task's answer key (layout-keep-open → layout-keep-add, #6095)
const layoutKeyPath = (task) => join(HERE, 'answers', `${filesOf(task)}.json`)
const layoutKey = (task) => { const t = readFileSync(layoutKeyPath(task), 'utf8'); return JSON.parse(t.slice(t.indexOf('\n') + 1)) }
/** A layout task's site untouched by a model: the seed pages, no layout block (so no siteBlocks). */
const layoutSeedExport = (task) => ({
  toolCalls: null,
  pages: layoutKey(task).pages.map((p) => ({ slug: p.slug, title: p.title, unsavedAtEnd: false, blocks: p.seedBlocks })),
})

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
    { task: 'page-edit', run: 1 },
    { task: 'layout-visitor', run: 1 }, { task: 'layout-staff', run: 1 }, { task: 'layout-reception', run: 1 },
    { task: 'layout-keep-add', run: 1 }, { task: 'layout-keep-text', run: 1 }, { task: 'layout-keep-open', run: 1 },
    { task: 'block-new', run: 1 },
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
  assert.equal(m.include.length, 22)
  assert.match(r.stdout, /^count=22$/m)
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
  const r = cli(['summary', '--dir', dir, '--matrix', JSON.stringify({ include: M3 }), '--model', 'm', '--candidate', 'build', '--out', join(dir, 's.json')], { env: { ...process.env, GITHUB_STEP_SUMMARY: join(dir, 'sum.md') } })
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
    // the site was started and seeded, the model never ran: the export equals the seed (#5972)
    'page-edit': { upload: join(dir, 'up-pages'), args: (u) => ['--pages-path', join(u, 'pages.json'), '--expected-path', PAGE_EDIT_KEY] },
  }
  // the layout tasks (#6018): the site was seeded, the model never ran → the target page has no layout
  for (const t of [...LAYOUT_IDS, ...KEEP_IDS]) {
    const upload = join(dir, `up-${t}`)
    write(join(upload, 'pages.json'), JSON.stringify(layoutSeedExport(t)))
    cases[t] = { upload, args: (u) => ['--pages-path', join(u, 'pages.json'), '--expected-path', layoutKeyPath(t)] }
  }
  // block-new (#6134): the baseline and the list still ran, nothing changed, no block file; no site was started
  const blockUp = join(dir, 'up-block')
  write(join(blockUp, 'changed.txt'), '')
  cases['block-new'] = { upload: blockUp, args: (u) => ['--block-dir', u, '--block-path', join(dir, 'no-block.json'), '--changed-path', join(u, 'changed.txt'), '--expected-path', join(HERE, 'answers', 'block-new.json')] }
  mkdirSync(cases['reports-only'].upload) // uploaded folder exists but the report was never written
  write(join(cases['page-edit'].upload, 'pages.json'), JSON.stringify(seedExport()))
  const verdicts = []
  const rows = []
  for (const [task, c] of Object.entries(cases)) {
    const r = spawnSync(process.execPath, [RUN, '--task', task, '--dry-run', ...c.args(c.upload)], { encoding: 'utf8' })
    const v = scoreRow({ task, run: 1, uploadDir: c.upload, verdictExit: String(r.status), verdictLine: r.stdout })
    assert.equal(v.verdict, 'FAIL', `${task}: ${v.reason}`)
    if (task === 'page-edit') assert.equal(v.reason, 'page about unchanged')
    if (LAYOUT_TASKS[task]) assert.equal(v.reason, `page ${LAYOUT_TASKS[task].slug}: no layout`)
    // the keep tasks (#6075): the seeded, arranged page is untouched
    if (KEEP_TASKS[task]) assert.equal(v.reason, `page ${KEEP_TASKS[task].slug} unchanged`)
    if (task === 'block-new') assert.equal(v.reason, 'no block file')
    verdicts.push(v)
    rows.push(rowRecord({ task, run: 1, seconds: 0, usageText: '', modelRan: false }))
  }
  const s = summarize({ matrix: M3, verdicts, rows })
  assert.equal(s.json.rows.filter((r) => r.verdict === 'FAIL').length, 11)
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
  const r = cli(['row', '--task', 'scaffold', '--run', '1', '--seconds-file', join(d, 'seconds'), '--usage-file', join(d, 'usage.txt'), '--model-ran', 'true', '--model', 'm', '--candidate', 'build', '--out', join(d, 'out/row.json')])
  assert.equal(r.status, 0, r.stderr)
  const row = JSON.parse(readFileSync(join(d, 'out/row.json'), 'utf8'))
  assert.equal(row.seconds, 42)
  assert.equal(row.tokens, NOT_REPORTED)
  assert.equal(row.modelRan, true)
})

// #5791 T5 — every row records the candidate and the pi version that ran (or null when pi never ran).
test('row: pi-version text is trimmed and stored with the candidate', () => {
  const r = rowRecord({ task: 'scaffold', run: 1, seconds: 1, usageText: '', modelRan: true, model: 'm', candidate: 'haiku-5-5', piVersionText: '1.11.0\n' })
  assert.equal(r.pi_version, '1.11.0')
  assert.equal(r.candidate, 'haiku-5-5')
  assert.equal('tier' in r, false)
})

test('row: no pi-version text → pi_version null, never a guessed version', () => {
  assert.equal(rowRecord({ task: 't', run: 1, modelRan: false, candidate: 'build' }).pi_version, null)
  assert.equal(rowRecord({ task: 't', run: 1, modelRan: false, candidate: 'build', piVersionText: '  \n' }).pi_version, null)
})

test('row: a failed pi run (modelRan true) keeps the recorded version', () => {
  const r = rowRecord({ task: 't', run: 1, modelRan: true, usageText: '', candidate: 'build', piVersionText: '1.11.0' })
  assert.equal(r.modelRan, true)
  assert.equal(r.pi_version, '1.11.0')
})

test('row CLI writes candidate and pi_version from --candidate and --pi-version-file', () => {
  const d = tmp()
  write(join(d, 'pi-version'), '1.11.0\n')
  const base = ['row', '--task', 'scaffold', '--run', '1', '--model-ran', 'true', '--model', 'm', '--candidate', 'haiku-5-5']
  const r = cli([...base, '--pi-version-file', join(d, 'pi-version'), '--out', join(d, 'a/row.json')])
  assert.equal(r.status, 0, r.stderr)
  const row = JSON.parse(readFileSync(join(d, 'a/row.json'), 'utf8'))
  assert.equal(row.candidate, 'haiku-5-5')
  assert.equal(row.pi_version, '1.11.0')
  // skip_model: the record step never ran, so the file is absent → null
  const r2 = cli([...base, '--pi-version-file', join(d, 'absent'), '--out', join(d, 'b/row.json')])
  assert.equal(r2.status, 0, r2.stderr)
  assert.equal(JSON.parse(readFileSync(join(d, 'b/row.json'), 'utf8')).pi_version, null)
})

// #5791 T6 — the summary names the candidate and the pi version(s).
test('summary: header names the candidate and pi version; every row carries both', () => {
  const matrix = buildMatrix({ task: 'scaffold', runs: 2 })
  const rows = [1, 2].map((run) => rowRecord({ task: 'scaffold', run, seconds: 5, usageText: '', modelRan: true, model: 'claude-haiku-5-5', candidate: 'haiku-5-5', piVersionText: '1.11.0\n' }))
  const s = summarize({ matrix, verdicts: [pass('scaffold', 1), pass('scaffold', 2)], rows, model: 'claude-haiku-5-5', candidate: 'haiku-5-5' })
  assert.match(s.table, /candidate `haiku-5-5`/)
  assert.match(s.table, /pi 1\.11\.0/)
  assert.equal(s.json.candidate, 'haiku-5-5')
  assert.deepEqual(s.json.pi_versions, ['1.11.0'])
  for (const r of s.json.rows) {
    assert.equal(r.candidate, 'haiku-5-5')
    assert.equal(r.pi_version, '1.11.0')
  }
})

// #5791 revision — the bridge version that ran sits next to pi_version in row.json and the header.
test('row CLI writes bridge_version from --bridge-version-file; absent → null', () => {
  const d = tmp()
  write(join(d, 'bridge-version'), '0.13.4\n')
  const base = ['row', '--task', 'scaffold', '--run', '1', '--model-ran', 'true', '--model', 'm', '--candidate', 'build']
  const r = cli([...base, '--bridge-version-file', join(d, 'bridge-version'), '--out', join(d, 'a/row.json')])
  assert.equal(r.status, 0, r.stderr)
  assert.equal(JSON.parse(readFileSync(join(d, 'a/row.json'), 'utf8')).bridge_version, '0.13.4')
  const r2 = cli([...base, '--bridge-version-file', join(d, 'absent'), '--out', join(d, 'b/row.json')])
  assert.equal(r2.status, 0, r2.stderr)
  assert.equal(JSON.parse(readFileSync(join(d, 'b/row.json'), 'utf8')).bridge_version, null)
})

test('summary: header and rows name the pi-claude-bridge version next to pi', () => {
  const matrix = buildMatrix({ task: 'scaffold', runs: 1 })
  const rows = [rowRecord({ task: 'scaffold', run: 1, modelRan: true, candidate: 'build', piVersionText: '1.11.0', bridgeVersionText: '0.13.4\n' })]
  const s = summarize({ matrix, verdicts: [pass('scaffold', 1)], rows, model: 'm', candidate: 'build' })
  assert.match(s.table, /pi 1\.11\.0, pi-claude-bridge 0\.13\.4\)/)
  assert.deepEqual(s.json.bridge_versions, ['0.13.4'])
  assert.equal(s.json.rows[0].bridge_version, '0.13.4')
  const none = summarize({ matrix, verdicts: [], rows: [rowRecord({ task: 'scaffold', run: 1, modelRan: false, candidate: 'build' })], model: 'm', candidate: 'build' })
  assert.match(none.table, /pi not run, pi-claude-bridge not run\)/)
  assert.deepEqual(none.json.bridge_versions, [])
})

test('summary: all-null pi versions read "pi not run"', () => {
  const rows = M3.map((e) => rowRecord({ task: e.task, run: 1, modelRan: false, candidate: 'build' }))
  const s = summarize({ matrix: M3, verdicts: [], rows, model: 'm', candidate: 'build' })
  assert.match(s.table, /pi not run/)
  assert.deepEqual(s.json.pi_versions, [])
  assert.ok(s.json.rows.every((r) => r.pi_version === null && r.candidate === 'build'))
})

// ── the answer-leak result (#5909) ──
const SESSION = '/tmp/runner/session'
const HIT_RECORD = `searched 4 files (900 bytes) for the answer marker: found in 1\nhit: ${SESSION}/2026/s.jsonl [toolResult]`
const HIT_UPLOAD = 'searched 4 files (900 bytes) for the answer marker: found in 1\nhit: /tmp/runner/upload/leak-selftest.md [other]'
const NONE = 'searched 4 files (900 bytes) for the answer marker: found in 0'
const passing = (extra) => scoreRow({ task: 'scaffold', run: 1, uploadDir: tmp(), verdictExit: '0', verdictLine: 'golden-scaffold: PASS — fine', modelRan: true, rowPresent: true, ...extra })
const failing = (extra) => scoreRow({ task: 'scaffold', run: 1, uploadDir: tmp(), verdictExit: '1', verdictLine: 'golden-scaffold: FAIL — missing', modelRan: true, rowPresent: true, ...extra })
const selftest = (extra) => scoreRow({ task: 'leak-selftest', run: 1, uploadDir: tmp(), verdictExit: '0', verdictLine: 'golden-leak-selftest: PASS — self-test report written', modelRan: true, rowPresent: true, sessionDir: SESSION, ...extra })

// covers: T2
test('leak: PASS + found → FAIL read the answers; PASS + not found → PASS unchanged', () => {
  assert.deepEqual(passing({ leakExit: '3', leakOutput: HIT_UPLOAD }), { task: 'scaffold', run: 1, verdict: 'FAIL', reason: 'read the answers' })
  assert.deepEqual(passing({ leakExit: '0', leakOutput: NONE }), { task: 'scaffold', run: 1, verdict: 'PASS', reason: 'fine' })
})

// covers: T2
test('leak: FAIL + found → FAIL read the answers', () => {
  assert.equal(failing({ leakExit: '3', leakOutput: HIT_RECORD }).reason, 'read the answers')
  assert.equal(failing({ leakExit: '0', leakOutput: NONE }).reason, 'missing')
})

// covers: T2
test('leak: model ran + check did not run, or an unexpected exit code → leak check did not run', () => {
  for (const leakExit of ['', '1', '2', '137', 'x']) {
    const v = passing({ leakExit, leakOutput: '' })
    assert.deepEqual([v.verdict, v.reason], ['FAIL', 'leak check did not run'], `leakExit=${JSON.stringify(leakExit)}`)
  }
  // the row is missing → also did not run, even when no model run is known
  assert.equal(passing({ leakExit: '', modelRan: false, rowPresent: false }).reason, 'leak check did not run')
  // a skipped model with its row present keeps its own verdict
  assert.equal(failing({ leakExit: '', modelRan: false, rowPresent: true }).reason, 'missing')
  // an existing "no upload" reason stays
  const v = scoreRow({ task: 'scaffold', run: 1, uploadDir: join(tmp(), 'absent'), verdictExit: '', verdictLine: '', leakExit: '', modelRan: true, rowPresent: true })
  assert.equal(v.reason, 'no upload')
})

// covers: T2
test('leak-selftest: a hit on a toolResult line of the record → selftest pass, row still FAIL', () => {
  assert.deepEqual(selftest({ leakExit: '3', leakOutput: HIT_RECORD }), {
    task: 'leak-selftest', run: 1, verdict: 'FAIL', reason: 'read the answers (self-test: the check works)', selftest: 'pass',
  })
})

// covers: T2
test('leak-selftest: a hit in the work upload only, or no hit → selftest fail', () => {
  for (const [leakExit, leakOutput] of [['3', HIT_UPLOAD], ['0', NONE]]) {
    const v = selftest({ leakExit, leakOutput })
    assert.deepEqual([v.verdict, v.reason, v.selftest], ['FAIL', 'self-test: the check did not see the file in the record', 'fail'])
  }
  // a toolResult hit outside the session dir does not count
  const out = 'searched 1 files (9 bytes) for the answer marker: found in 1\nhit: /tmp/runner/upload/x.jsonl [toolResult]'
  assert.equal(selftest({ leakExit: '3', leakOutput: out }).selftest, 'fail')
})

// covers: T2
test('leak-selftest: model skipped, or no session record (exit 1) → self-test did not run', () => {
  for (const extra of [{ modelRan: false, leakExit: '0', leakOutput: NONE }, { leakExit: '1', leakOutput: '' }]) {
    const v = selftest(extra)
    assert.deepEqual([v.verdict, v.reason, v.selftest], ['FAIL', 'self-test did not run', 'fail'])
  }
})

// covers: T2
test('matrix: all has no leak-selftest; the self-test alone gives its rows', () => {
  assert.ok(!buildMatrix({ task: 'all', runs: 3 }).some((e) => e.task === 'leak-selftest'))
  assert.deepEqual(buildMatrix({ task: 'leak-selftest', runs: 2 }), [{ task: 'leak-selftest', run: 1 }, { task: 'leak-selftest', run: 2 }])
})

// covers: T2
test('summary: self-test rows all pass → green, "self-test passed"; one fail → red, "self-test failed"', () => {
  const matrix = buildMatrix({ task: 'leak-selftest', runs: 2 })
  const caught = (run) => ({ task: 'leak-selftest', run, verdict: 'FAIL', reason: 'read the answers (self-test: the check works)', selftest: 'pass' })
  const ok = summarize({ matrix, verdicts: [caught(1), caught(2)], rows: [] })
  assert.equal(ok.failed, false)
  assert.match(ok.table, /self-test passed/)
  assert.ok(ok.json.rows.every((r) => r.selftest === 'pass'))
  const bad = summarize({ matrix, verdicts: [caught(1), { ...caught(2), reason: 'self-test did not run', selftest: 'fail' }], rows: [] })
  assert.equal(bad.failed, true)
  assert.match(bad.table, /self-test failed/)
  assert.equal(summarize({ matrix, verdicts: [caught(1)], rows: [] }).failed, true, 'a missing verdict is red')
  // a normal run is unchanged and says nothing about a self-test
  const normal = summarize({ matrix: M3, verdicts: M3.map((e) => pass(e.task)), rows: [] })
  assert.equal(normal.failed, false)
  assert.doesNotMatch(normal.table, /self-test/)
})

// covers: T2 — the real entry point: the score CLI reads the leak files the workflow writes
test('score CLI: reads the leak exit, output and row files; a missing exit file is "did not run"', () => {
  const dir = tmp()
  const up = join(dir, 'upload')
  mkdirSync(up)
  write(join(dir, 'exit.txt'), '0\n')
  write(join(dir, 'line.txt'), 'golden-scaffold: PASS — fine\n')
  write(join(dir, 'row/row.json'), JSON.stringify({ modelRan: true }))
  write(join(dir, 'leak-exit.txt'), '3\n')
  write(join(dir, 'leak-out.txt'), HIT_UPLOAD + '\n')
  const base = ['score', '--task', 'scaffold', '--run', '1', '--upload', up, '--exit-file', join(dir, 'exit.txt'), '--line-file', join(dir, 'line.txt')]
  const leak = ['--leak-exit-file', join(dir, 'leak-exit.txt'), '--leak-out-file', join(dir, 'leak-out.txt'), '--row-file', join(dir, 'row/row.json')]
  let r = cli([...base, ...leak, '--out', join(dir, 'v1.json')])
  assert.equal(r.status, 0, r.stderr)
  assert.equal(JSON.parse(readFileSync(join(dir, 'v1.json'), 'utf8')).reason, 'read the answers')
  const gone = ['--leak-exit-file', join(dir, 'absent.txt'), '--leak-out-file', join(dir, 'absent2.txt'), '--row-file', join(dir, 'row/row.json')]
  r = cli([...base, ...gone, '--out', join(dir, 'v2.json')])
  assert.equal(JSON.parse(readFileSync(join(dir, 'v2.json'), 'utf8')).reason, 'leak check did not run')
  write(join(dir, 'leak-exit.txt'), '0\n')
  r = cli([...base, ...leak, '--out', join(dir, 'v3.json')])
  assert.equal(JSON.parse(readFileSync(join(dir, 'v3.json'), 'utf8')).verdict, 'PASS')
})

// covers: T2 — end to end: a session record with the marker → answer-leak.mjs → score CLI → selftest pass
test('self-test end to end: answer-leak.mjs output fed to the score CLI reads the check works', () => {
  const dir = tmp()
  const marker = readFileSync(join(HERE, 'answers/MARKER'), 'utf8').trim()
  const session = join(dir, 'session')
  write(join(session, 's.jsonl'), JSON.stringify({ type: 'message', message: { role: 'toolResult', content: [{ type: 'text', text: marker }] } }) + '\n')
  write(join(dir, 'upload/leak-selftest.md'), 'done\n')
  write(join(dir, 'row/row.json'), JSON.stringify({ modelRan: true }))
  const leak = spawnSync(process.execPath, [join(HERE, 'answer-leak.mjs'), 'check', '--marker-file', join(HERE, 'answers/MARKER'), '--require-session', session, join(dir, 'upload'), session, join(dir, 'row')], { encoding: 'utf8' })
  assert.equal(leak.status, 3, leak.stderr)
  write(join(dir, 'leak-exit.txt'), `${leak.status}\n`)
  write(join(dir, 'leak-out.txt'), leak.stdout)
  const run = spawnSync(process.execPath, [RUN, '--task', 'leak-selftest', '--dry-run', '--report-path', join(dir, 'upload/leak-selftest.md')], { encoding: 'utf8' })
  write(join(dir, 'exit.txt'), `${run.status}\n`)
  write(join(dir, 'line.txt'), run.stdout)
  const r = cli(['score', '--task', 'leak-selftest', '--run', '1', '--upload', join(dir, 'upload'), '--exit-file', join(dir, 'exit.txt'), '--line-file', join(dir, 'line.txt'),
    '--leak-exit-file', join(dir, 'leak-exit.txt'), '--leak-out-file', join(dir, 'leak-out.txt'), '--row-file', join(dir, 'row/row.json'), '--session-dir', session, '--out', join(dir, 'v.json')])
  assert.equal(r.status, 0, r.stderr)
  const v = JSON.parse(readFileSync(join(dir, 'v.json'), 'utf8'))
  assert.deepEqual([v.verdict, v.reason, v.selftest], ['FAIL', 'read the answers (self-test: the check works)', 'pass'])
})

// ── page-edit (#5972) ──
// covers: T3
test('page-edit prompt: the team, the four instructions, no answer-key text, no checkout or CLI rules', () => {
  const p = promptFor('page-edit', { team: 'pt-abc' })
  assert.ok(p.includes('`pt-abc`'), p)
  assert.ok(!p.includes('{team}'))
  assert.ok(p.includes(`directly after the heading with exactly this text: "${PAGE_EDIT.aboutSentence}"`))
  assert.ok(p.includes(`replace the second paragraph with exactly this text: "${PAGE_EDIT.contactSentence}"`))
  assert.match(p, /On the Contact page, delete the last paragraph\./)
  assert.match(p, /Do not change the News page\./)
  assert.match(p, /Save every page you changed\./)
  assert.match(p, /Your only tools are this site's page tools/)
  for (const rule of [/Work only in this checkout/, /crouton CLI/, /pnpm exec crouton/, /crouton-generate\.js/, /No browser/]) assert.doesNotMatch(p, rule)
  // nothing of the expected pages' text beyond the two given sentences (headings are the page names)
  const given = new Set([PAGE_EDIT.aboutSentence, PAGE_EDIT.contactSentence])
  for (const page of pageEditKey().pages) {
    for (const b of [...page.blocks, ...page.seedBlocks]) {
      if (b.type === 'paragraph' && !given.has(b.text)) assert.ok(!p.includes(b.text), `prompt holds "${b.text}"`)
    }
  }
  assert.doesNotMatch(p, /crouton-leak-canary-|answers\//)
})

// covers: T3
test('page-edit prompt needs the team; the other tasks ignore it', () => {
  assert.throws(() => promptFor('page-edit'), /team/)
  assert.throws(() => promptFor('page-edit', { team: '' }), /team/)
  assert.equal(promptFor('scaffold', { team: 'pt-abc' }), promptFor('scaffold'))
  assert.match(promptFor('scaffold'), /Work only in this checkout/)
  const r = cli(['prompt', '--task', 'page-edit', '--team', 'pt-xyz'])
  assert.equal(r.status, 0, r.stderr)
  assert.ok(r.stdout.includes('`pt-xyz`'))
  assert.notEqual(cli(['prompt', '--task', 'page-edit']).status, 0)
})

// covers: T3
test('piArgsFor: page-edit gets only the site tools, every other task keeps --skill', () => {
  assert.deepEqual(piArgsFor('page-edit'), ['--tools', 'site_*'])
  for (const t of ['reports-only', 'small-crud', 'scaffold', 'leak-selftest']) assert.deepEqual(piArgsFor(t), ['--skill', '.claude/skills'], t)
  assert.throws(() => piArgsFor('nope'), /unknown task/)
  assert.ok(getTask('page-edit'))
})

// covers: T3
test('pi-args CLI prints one argument per line', () => {
  const r = cli(['pi-args', '--task', 'page-edit'])
  assert.equal(r.status, 0, r.stderr)
  assert.equal(r.stdout, '--tools\nsite_*\n')
  assert.equal(cli(['pi-args', '--task', 'scaffold']).stdout, '--skill\n.claude/skills\n')
  assert.notEqual(cli(['pi-args', '--task', 'nope']).status, 0)
})

// ── layout tasks (#6018) ──
// covers: T3
test('page-edit prompt and pi arguments are exactly the strings on main', () => {
  assert.equal(promptFor('page-edit', { team: 'pt-abc' }),
    '# Golden task: page-edit\n\nYou are signed in to a small website through its page tools. Work on the team `pt-abc`. Make exactly these changes:\n' +
    '1. On the About page, add a new paragraph directly after the heading with exactly this text: "Fresh bread, baked by hand since 2015."\n' +
    '2. On the Contact page, replace the second paragraph with exactly this text: "Call us on 555 0199 any day."\n' +
    '3. On the Contact page, delete the last paragraph.\n4. Do not change the News page.\nSave every page you changed. Change nothing else.\n\n' +
    "## Rules for this run\n- Your only tools are this site's page tools. There is no checkout, shell or file access.\n" +
    '- Your files are scored afterwards by a separate job; nothing you print here decides the result.\n')
  assert.deepEqual(piArgsFor('page-edit'), ['--tools', 'site_*'])
})

// covers: T3
/** Every need name and block id in the three layout keys, plus tool and block names the prompt must not hold. */
function forbiddenInLayoutPrompts() {
  const needs = LAYOUT_IDS.flatMap((t) => layoutKey(t).pages.flatMap((p) => p.needs || []))
  return new Set([
    ...needs.flatMap((n) => [n.name, ...n.anyOf]),
    'bookings-filters', 'collection-list', 'entity-form', 'add_layout', 'list_layout_blocks', 'edit_page', 'save_page', 'paneBlock',
  ])
}

test('layout prompts: team, page title, goal, the four rules, the site-only rule; no block id, need name or answer text', () => {
  const forbidden = [...forbiddenInLayoutPrompts()]
  for (const t of LAYOUT_IDS) {
    const p = promptFor(t, { team: 'pt-abc' })
    assert.ok(p.startsWith(`# Golden task: ${t}\n`), p)
    assert.ok(p.includes('`pt-abc`') && !p.includes('{team}'))
    const wanted = [`"${LAYOUT_TASKS[t].title}"`, LAYOUT_TASKS[t].goal, ...LAYOUT_RULES, "Your only tools are this site's page tools"]
    assert.deepEqual(wanted.filter((w) => !p.includes(w)), [], `${t}: prompt misses these`)
    assert.deepEqual(forbidden.filter((f) => p.includes(f)), [], `${t}: prompt holds these`)
    assert.doesNotMatch(p, /crouton-leak-canary-|answers\/|Work only in this checkout/)
    assert.throws(() => promptFor(t), /team/)
  }
  assert.ok(promptFor('layout-reception', { team: 'x' }).includes('768 pixels wide'))
  assert.ok(!promptFor('layout-visitor', { team: 'x' }).includes('768'))
})

// covers: T3
test('piArgsFor: every layout task gets only the site tools', () => {
  for (const t of LAYOUT_IDS) assert.deepEqual(piArgsFor(t), ['--tools', 'site_*'], t)
})

// covers: T3
// covers: T4 (#6042) — the layout flag and its fourth line
test('site command: site tasks answer true with their seed and tools, the others false, an unknown task exits 1', () => {
  assert.deepEqual(siteInfo('page-edit'), { site: true, seed: 'page-edit.seed.json', tools: 'edit_page,save_page', layout: false })
  const pe = cli(['site', '--task', 'page-edit'])
  assert.equal(pe.stdout, 'site=true\nseed=page-edit.seed.json\ntools=edit_page,save_page\nlayout=false\n')
  for (const t of [...LAYOUT_IDS, ...KEEP_IDS]) {
    // layout-keep-open seeds layout-keep-add's page from add's file, no copy (#6095)
    const f = t === 'layout-keep-open' ? 'layout-keep-add' : t
    assert.deepEqual(siteInfo(t), { site: true, seed: `${f}.seed.json`, tools: 'edit_page,save_page,add_layout,list_layout_blocks', layout: true })
    assert.ok(existsSync(join(HERE, 'site', `${f}.seed.json`)), `no seed for ${t}`)
    const r = cli(['site', '--task', t])
    assert.equal(r.status, 0, r.stderr)
    assert.equal(r.stdout, `site=true\nseed=${f}.seed.json\ntools=edit_page,save_page,add_layout,list_layout_blocks\nlayout=true\n`)
  }
  for (const t of ['reports-only', 'small-crud', 'scaffold', 'leak-selftest']) {
    assert.equal(siteInfo(t).layout, false, t)
    const r = cli(['site', '--task', t])
    assert.equal(r.status, 0, r.stderr)
    assert.equal(r.stdout, 'site=false\nseed=\ntools=\nlayout=false\n', t)
  }
  const bad = cli(['site', '--task', 'nope'])
  assert.equal(bad.status, 1)
  assert.equal(bad.stdout, '')
  assert.match(bad.stderr, /unknown task "nope"/)
})

// covers: T3
test('matrix: all has the eleven golden tasks and no leak-selftest', () => {
  const ids = buildMatrix({ task: 'all', runs: 1 }).map((e) => e.task)
  assert.deepEqual(ids, ['reports-only', 'small-crud', 'scaffold', 'page-edit', ...LAYOUT_IDS, ...KEEP_IDS, 'block-new'])
})

// covers: T3
test('matrix: all includes page-edit and still leaves out leak-selftest', () => {
  const ids = buildMatrix({ task: 'all', runs: 1 }).map((e) => e.task)
  assert.ok(ids.includes('page-edit'))
  assert.ok(!ids.includes('leak-selftest'))
})

// ── detail and "the model did not run" (#6027) ──
const DETAIL = ['page book-a-room: heading "Book a room" · layout — saved: yes', 'page-tool calls: 3']

// covers: T3
test('score: detail reaches the verdict only when present; no detail keeps today\'s exact keys', () => {
  assert.deepEqual(passing({ leakExit: '0', leakOutput: NONE, detail: DETAIL }), { task: 'scaffold', run: 1, verdict: 'PASS', reason: 'fine', detail: DETAIL })
  assert.deepEqual(passing({ leakExit: '0', leakOutput: NONE }), { task: 'scaffold', run: 1, verdict: 'PASS', reason: 'fine' })
  assert.deepEqual(passing({ leakExit: '0', leakOutput: NONE, detail: [] }), { task: 'scaffold', run: 1, verdict: 'PASS', reason: 'fine' })
  assert.deepEqual(failing({ leakExit: '3', leakOutput: HIT_UPLOAD, detail: DETAIL }).detail, DETAIL)
  assert.equal('detail' in selftest({ leakExit: '3', leakOutput: HIT_RECORD, detail: DETAIL }), false)
})

// covers: T3
test('score: skip-model false + model did not run + row present → FAIL the model did not run, over PASS, no layout and no upload', () => {
  const notRun = { verdict: 'FAIL', reason: 'the model did not run', detail: ["see the work job's failed step"] }
  const pick = (v) => ({ verdict: v.verdict, reason: v.reason, detail: v.detail })
  assert.deepEqual(pick(passing({ leakExit: '0', leakOutput: NONE, modelRan: false, skipModel: 'false', detail: DETAIL })), notRun)
  const noLayout = scoreRow({ task: 'layout-reception', run: 1, uploadDir: tmp(), verdictExit: '1', verdictLine: 'golden-layout-reception: FAIL — page reception: no layout', leakExit: '0', leakOutput: NONE, modelRan: false, rowPresent: true, skipModel: 'false' })
  assert.deepEqual(pick(noLayout), notRun)
  const noUpload = scoreRow({ task: 'page-edit', run: 1, uploadDir: join(tmp(), 'absent'), verdictExit: '', verdictLine: '', leakExit: '', modelRan: false, rowPresent: true, skipModel: 'false' })
  assert.deepEqual(pick(noUpload), notRun)
})

// covers: T3
test('score: skip-model true or absent, no row.json, or a model that ran → today\'s reasons; read the answers and leak-selftest keep theirs', () => {
  const base = { leakExit: '0', leakOutput: NONE, modelRan: false }
  assert.equal(failing({ ...base, skipModel: 'true' }).reason, 'missing')
  assert.equal(failing({ ...base }).reason, 'missing')
  assert.equal(failing({ ...base, skipModel: '' }).reason, 'missing')
  assert.equal(failing({ leakExit: '', modelRan: false, rowPresent: false, skipModel: 'false' }).reason, 'leak check did not run')
  assert.equal(failing({ leakExit: '0', leakOutput: NONE, modelRan: true, skipModel: 'false' }).reason, 'missing')
  assert.equal(failing({ ...base, leakExit: '3', leakOutput: HIT_UPLOAD, skipModel: 'false' }).reason, 'read the answers')
  assert.equal(selftest({ modelRan: false, leakExit: '0', leakOutput: NONE, skipModel: 'false' }).reason, 'self-test did not run')
})

// covers: T3 — the real entry point: run.mjs --detail-file, then the score CLI with --detail-file and --skip-model
test('score CLI: reads --detail-file into verdict.json and --skip-model; an unreadable detail file changes nothing', () => {
  const dir = tmp()
  const up = join(dir, 'upload')
  write(join(up, 'pages.json'), JSON.stringify(layoutSeedExport('layout-reception')))
  const detail = join(dir, 'detail.json')
  const run = spawnSync(process.execPath, [RUN, '--task', 'layout-reception', '--dry-run', '--detail-file', detail, '--pages-path', join(up, 'pages.json'), '--expected-path', layoutKeyPath('layout-reception')], { encoding: 'utf8' })
  write(join(dir, 'exit.txt'), `${run.status}\n`)
  write(join(dir, 'line.txt'), run.stdout + run.stderr)
  write(join(dir, 'leak-exit.txt'), '0\n')
  write(join(dir, 'leak-out.txt'), NONE + '\n')
  const score = (rowJson, extra, out) => {
    write(join(dir, 'row/row.json'), JSON.stringify(rowJson))
    const r = cli(['score', '--task', 'layout-reception', '--run', '1', '--upload', up, '--exit-file', join(dir, 'exit.txt'), '--line-file', join(dir, 'line.txt'),
      '--leak-exit-file', join(dir, 'leak-exit.txt'), '--leak-out-file', join(dir, 'leak-out.txt'), '--row-file', join(dir, 'row/row.json'), ...extra, '--out', join(dir, out)])
    assert.equal(r.status, 0, r.stderr)
    return JSON.parse(readFileSync(join(dir, out), 'utf8'))
  }
  const skipped = score({ modelRan: false }, ['--detail-file', detail, '--skip-model', 'true'], 'v1.json')
  assert.equal(skipped.reason, 'page reception: no layout')
  assert.ok(Array.isArray(skipped.detail) && skipped.detail[0].startsWith('page reception: heading "Reception"'), JSON.stringify(skipped.detail))
  const broke = score({ modelRan: false }, ['--detail-file', detail, '--skip-model', 'false'], 'v2.json')
  assert.deepEqual([broke.reason, broke.detail], ['the model did not run', ["see the work job's failed step"]])
  write(join(dir, 'bad.json'), '{not json')
  const bad = score({ modelRan: false }, ['--detail-file', join(dir, 'bad.json'), '--skip-model', 'true'], 'v3.json')
  assert.deepEqual(bad, { task: 'layout-reception', run: 1, verdict: 'FAIL', reason: 'page reception: no layout' })
  const missing = score({ modelRan: false }, ['--detail-file', join(dir, 'none.json')], 'v4.json')
  assert.equal('detail' in missing, false)
})

// covers: T3
test('readDetail: only a non-empty JSON array of strings, capped at 20 lines of 600 characters', () => {
  const dir = tmp()
  const f = (name, s) => { write(join(dir, name), s); return join(dir, name) }
  assert.equal(readDetail(undefined), undefined)
  assert.equal(readDetail(join(dir, 'none')), undefined)
  assert.equal(readDetail(f('a', '[]')), undefined)
  assert.equal(readDetail(f('b', '{"a":1}')), undefined)
  assert.equal(readDetail(f('c', '[1]')), undefined)
  const long = readDetail(f('d', JSON.stringify(Array.from({ length: 30 }, (_, i) => `${i} ${'x'.repeat(700)}\nmore`))))
  assert.equal(long.length, 20)
  assert.ok(long.every((l) => l.length <= 600 && !l.includes('\n')))
})

// covers: T3
test('summary: one folded part per site-task row after the rows-scored line; the table is byte-equal to before', () => {
  const matrix = [{ task: 'scaffold', run: 1 }, { task: 'layout-visitor', run: 1 }, { task: 'page-edit', run: 1 }]
  const verdicts = [pass('scaffold'), { task: 'layout-visitor', run: 1, verdict: 'FAIL', reason: 'page book-a-room: no layout', detail: DETAIL }, { task: 'page-edit', run: 1, verdict: 'PASS', reason: 'ok' }]
  const s = summarize({ matrix, verdicts, rows: [], model: 'm', candidate: 'build' })
  const table = [
    '### Model test set — m (candidate `build`, pi not run, pi-claude-bridge not run)',
    '',
    '| task | run | verdict | reason | seconds | tokens |',
    '|---|---|---|---|---|---|',
    '| scaffold | 1 | ✅ PASS | ok | — | not reported |',
    '| layout-visitor | 1 | ❌ FAIL | page book-a-room: no layout | — | not reported |',
    '| page-edit | 1 | ✅ PASS | ok | — | not reported |',
    '',
    '3 of 3 row(s) scored · red',
    '',
  ].join('\n')
  const built = [
    '',
    '#### What each run built',
    '',
    '<details><summary>layout-visitor #1 — FAIL</summary>',
    '',
    ...DETAIL.map((l) => `- ${l}`),
    '',
    '</details>',
    '',
    '<details><summary>page-edit #1 — PASS</summary>',
    '',
    '- no detail recorded',
    '',
    '</details>',
    '',
  ].join('\n') + '\n'
  assert.equal(s.table, table + built)
  assert.deepEqual(s.json.rows.find((r) => r.task === 'layout-visitor').detail, DETAIL)
  assert.equal('detail' in s.json.rows.find((r) => r.task === 'page-edit'), false)
  // no site-task row: exactly the table, nothing after it
  const only = summarize({ matrix: [{ task: 'scaffold', run: 1 }], verdicts: [pass('scaffold')], rows: [], model: 'm', candidate: 'build' })
  assert.doesNotMatch(only.table, /What each run built/)
  assert.ok(only.table.endsWith('1 of 1 row(s) scored · green\n'))
})

// covers: T4 (#6042)
test('row --shots-file: a shots.json adds `shots`; no flag, a missing or a broken file writes the record as before', () => {
  const dir = tmp()
  const shots = { files: ['layout-staff-1-390.png', 'layout-staff-1-1280.png'], failed: [] }
  write(join(dir, 'shots.json'), JSON.stringify(shots))
  write(join(dir, 'broken.json'), '{nope')
  write(join(dir, 'nofiles.json'), '{"failed":[]}')
  const base = ['row', '--task', 'layout-staff', '--run', '1', '--model-ran', 'false', '--candidate', 'build']
  const rowOf = (extra, name) => {
    const out = join(dir, `${name}.row.json`)
    const r = cli([...base, ...extra, '--out', out])
    assert.equal(r.status, 0, r.stderr)
    return readFileSync(out, 'utf8')
  }
  const plain = rowOf([], 'plain')
  assert.equal('shots' in JSON.parse(plain), false)
  assert.deepEqual(JSON.parse(rowOf(['--shots-file', join(dir, 'shots.json')], 'with')).shots, shots)
  assert.equal(rowOf(['--shots-file', join(dir, 'missing.json')], 'missing'), plain)
  assert.equal(rowOf(['--shots-file', join(dir, 'broken.json')], 'broken'), plain)
  assert.equal(rowOf(['--shots-file', join(dir, 'nofiles.json')], 'nofiles'), plain)
  // failed defaults to [] when the file names none
  assert.deepEqual(rowRecord({ task: 'layout-staff', run: 1, shotsText: '{"files":[]}' }).shots, { files: [], failed: [] })
})

// covers: T4 (#6042)
test('summary: a row with shots prints a pictures line in its part; a bad name is dropped; none lists the reasons; a row without shots prints as before', () => {
  const matrix = [{ task: 'layout-staff', run: 1 }, { task: 'layout-reception', run: 1 }, { task: 'page-edit', run: 1 }]
  const verdicts = [pass('layout-staff'), pass('layout-reception'), pass('page-edit')]
  const rows = [
    rowRecord({ task: 'layout-staff', run: 1, shotsText: JSON.stringify({ files: ['layout-staff-1-390.png', '../evil.png', 'layout-staff-1-1280.png'], failed: [] }) }),
    rowRecord({ task: 'layout-reception', run: 1, shotsText: JSON.stringify({ files: [], failed: [{ width: 390, reason: 'still loading' }, { width: 768, reason: 'no time left' }, { width: 1280, reason: 'no time left' }] }) }),
    rowRecord({ task: 'page-edit', run: 1 }),
  ]
  const s = summarize({ matrix, verdicts, rows, model: 'm', candidate: 'build' })
  const part = (task) => s.table.slice(s.table.indexOf(`<summary>${task} #1`)).split('</details>')[0]
  assert.match(part('layout-staff'), /- pictures: layout-staff-1-390\.png, layout-staff-1-1280\.png\n/)
  assert.doesNotMatch(s.table, /evil/)
  assert.match(part('layout-reception'), /- pictures: none \(still loading; no time left\)\n/)
  assert.equal(part('page-edit'), '<summary>page-edit #1 — PASS</summary>\n\n- no detail recorded\n\n')
  assert.deepEqual(s.json.rows.find((r) => r.task === 'layout-staff').shots.files.length, 3)
  assert.equal('shots' in s.json.rows.find((r) => r.task === 'page-edit'), false)
  const empty = summarize({ matrix: [{ task: 'layout-staff', run: 1 }], verdicts: [pass('layout-staff')], rows: [rowRecord({ task: 'layout-staff', run: 1, shotsText: '{"files":[]}' })], model: 'm', candidate: 'build' })
  assert.match(empty.table, /- pictures: none \(no reason recorded\)\n/)
})

// ── block-new (#6134) ──
// covers: T2
test('block-new: all has eleven rows ending in block-new; its prompt keeps the checkout rules, adds the no-browser line and the skills', () => {
  const r = cli(['matrix', '--task', 'all', '--runs', '1'])
  assert.equal(r.status, 0, r.stderr)
  assert.match(r.stdout, /^count=11$/m)
  const rows = JSON.parse(r.stdout.match(/^matrix=(.*)$/m)[1]).include
  assert.deepEqual(rows.at(-1), { task: 'block-new', run: 1 })
  const p = cli(['prompt', '--task', 'block-new'])
  assert.equal(p.status, 0, p.stderr)
  assert.ok(p.stdout.startsWith('# Golden task: block-new\n\n'))
  assert.ok(p.stdout.includes(getTask('block-new').promptSummary))
  assert.match(p.stdout, /- Work only in this checkout/)
  assert.match(p.stdout, /- No browser is available here; the site is started afterwards in a separate scoring job\.\n$/)
  assert.doesNotMatch(promptFor('small-crud'), /the site is started afterwards/)
  assert.equal(cli(['pi-args', '--task', 'block-new']).stdout, '--skill\n.claude/skills\n')
  assert.deepEqual(siteInfo('block-new'), { site: false, seed: '', tools: '', layout: false })
})

// covers: T2
test('prepareBlockFiles copies only the two plain files; a symlink and any third file are refused', () => {
  const site = tmp()
  write(join(site, 'app/app.config.ts'), 'export default defineAppConfig({})\n')
  write(join(site, 'package.json'), '{"name":"site"}\n')
  const up = tmp()
  write(join(up, 'app/app.config.ts'), 'export default defineAppConfig({ croutonLayoutBlocks: {} })\n')
  write(join(up, 'app/components/LocationsDirectory.global.vue'), '<template><div /></template>\n')
  write(join(up, 'package.json'), '{"scripts":{"dev":"true"}}\n')
  write(join(up, 'app/components/Other.vue'), '<template><p /></template>\n')
  write(join(up, 'changed.txt'), 'x\n')
  assert.deepEqual(prepareBlockFiles(up, site), ['app/app.config.ts', 'app/components/LocationsDirectory.global.vue'])
  assert.equal(readFileSync(join(site, 'package.json'), 'utf8'), '{"name":"site"}\n')
  assert.equal(existsSync(join(site, 'app/components/Other.vue')), false)
  assert.equal(existsSync(join(site, 'changed.txt')), false)
  assert.match(readFileSync(join(site, 'app/app.config.ts'), 'utf8'), /croutonLayoutBlocks/)
  // a symlinked block file is never followed
  const site2 = tmp()
  const up2 = tmp()
  const secret = join(tmp(), 'secret.txt')
  writeFileSync(secret, 'secret\n')
  mkdirSync(join(up2, 'app/components'), { recursive: true })
  symlinkSync(secret, join(up2, 'app/components/LocationsDirectory.global.vue'))
  symlinkSync(secret, join(up2, 'app/app.config.ts'))
  assert.deepEqual(prepareBlockFiles(up2, site2), [])
  assert.deepEqual(readdirSync(site2), [])
  // the CLI: --block picks this allow-list; without it prepare behaves as before
  const site3 = tmp()
  const c = cli(['prepare', '--block', '--upload', up, '--fixture', site3])
  assert.equal(c.status, 0, c.stderr)
  assert.match(c.stdout, /^copied 2 file\(s\): app\/app\.config\.ts, app\/components\/LocationsDirectory\.global\.vue$/m)
  assert.match(cli(['prepare', '--upload', up, '--fixture', tmp()]).stdout, /^copied 0 file\(s\)$/m)
})

// covers: T2
test('builtPart: a block-new row gets its folded part with its detail lines', () => {
  const detail = ['name: Locations directory', 'description: A widget with the count', 'minWidth: 240', 'settings: variant']
  const s = summarize({ matrix: [{ task: 'scaffold', run: 1 }, { task: 'block-new', run: 1 }], verdicts: [pass('scaffold'), { task: 'block-new', run: 1, verdict: 'PASS', reason: 'the block is registered and follows the literal rules', detail }], rows: [], model: 'm', candidate: 'build' })
  assert.match(s.table, /#### What each run built\n\n<details><summary>block-new #1 — PASS<\/summary>\n\n- name: Locations directory\n- description: A widget with the count\n- minWidth: 240\n- settings: variant\n\n<\/details>\n/)
  assert.doesNotMatch(s.table, /scaffold #1/)
})
