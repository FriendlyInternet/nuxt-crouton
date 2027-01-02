#!/usr/bin/env node
// dispatch.mjs — the decisions behind .github/workflows/eval-golden.yml (#5758, epic #5732).
//
// The workflow starts the golden-task set for one model by hand. It has four jobs: `plan` builds
// the matrix, `work` lets the model do the task (no write scope, no token), `score` decides PASS
// from a fresh checkout and the uploaded files only, `summary` makes the table. Every if/else,
// filter and parse those jobs need lives here, with a node:test file next to it (#3452).
//
// Pure functions + a thin CLI. Dependency-free (node built-ins only), like tasks.mjs.
//
//   node scripts/eval-golden/dispatch.mjs matrix  --task all --runs 1          → matrix=… count=…
//   node scripts/eval-golden/dispatch.mjs prompt  --task small-crud             → the prompt (stdout)
//   node scripts/eval-golden/dispatch.mjs prompt  --task page-edit --team pt-…  (page-edit needs the team, #5972)
//   node scripts/eval-golden/dispatch.mjs pi-args --task page-edit              → pi's tool arguments, one per line
//   node scripts/eval-golden/dispatch.mjs site    --task layout-staff           → site=… seed=… tools=… (#6018)
//   node scripts/eval-golden/dispatch.mjs row     --task T --run N --seconds-file F --usage-file U
//                                                 --model-ran true --model M --candidate C
//                                                 --pi-version-file V --bridge-version-file B --out row.json
//                                                 (B: what bridge-pin.mjs installed printed, #5791)
//   node scripts/eval-golden/dispatch.mjs prepare --upload <dir> --fixture fixtures/minimal
//   node scripts/eval-golden/dispatch.mjs prepare --block --upload <dir> --fixture fixtures/with-page-tools  (#6134)
//   node scripts/eval-golden/dispatch.mjs score   --task T --run N --upload <dir>
//                                                 --exit-file F --line-file L --out verdict.json
//                                                 --leak-exit-file E --leak-out-file O --row-file R
//                                                 [--session-dir S]  (answer-leak.mjs result, #5909)
//                                                 [--detail-file D] [--skip-model true|false]  (#6027)
//   node scripts/eval-golden/dispatch.mjs summary --dir <artifacts> --matrix <json> --model M --candidate C
import { copyFileSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, writeFileSync, appendFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { BLOCK_CONFIG, BLOCK_FILE, GOLDEN_TASKS, filesOf, getTask } from './tasks.mjs'

export const MAX_RUNS = 3
export const NOT_REPORTED = 'not reported'
export const MIGRATIONS_DIR = 'server/db/migrations/sqlite'
export const MIGRATION_NAME = /^\d{4}_[A-Za-z0-9_]+\.sql$/
export const SCHEMA_FILE = 'schemas/items.json'

/**
 * `task` = `all` or a task id; `runs` = an integer 1..3. Returns `[{ task, run }]`. Throws on bad input.
 * `all` leaves out a task with `inAll: false` (the leak self-test, #5909); it still runs by name.
 */
export function buildMatrix({ task, runs }) {
  const ids = GOLDEN_TASKS.map((t) => t.id)
  const allIds = GOLDEN_TASKS.filter((t) => t.inAll !== false).map((t) => t.id)
  const n = Number(runs)
  if (!Number.isInteger(n) || n < 1 || n > MAX_RUNS || String(runs).trim() !== String(n)) {
    throw new Error(`runs must be an integer from 1 to ${MAX_RUNS}, got ${JSON.stringify(runs)}`)
  }
  let picked
  if (task === 'all') picked = allIds
  else if (ids.includes(task)) picked = [task]
  else throw new Error(`unknown task ${JSON.stringify(task)} — known: all, ${ids.join(', ')}`)
  const out = []
  for (const t of picked) for (let r = 1; r <= n; r++) out.push({ task: t, run: r })
  return out
}

const SCORED_LATER = '- Your files are scored afterwards by a separate job; nothing you print here decides the result.'

/**
 * The prompt pi gets on stdin: the task's promptSummary plus the rules of this run.
 * A site task (`page-edit` #5972, the layout tasks #6018) needs `team` (the test site's random team slug)
 * and has no checkout or CLI rules: its model has only the site's page tools.
 */
export function promptFor(taskId, { team } = {}) {
  const task = getTask(taskId)
  if (!task) throw new Error(`unknown task ${JSON.stringify(taskId)}`)
  if (task.site) {
    if (!team || typeof team !== 'string') throw new Error(`${task.id} needs --team <the test site's team slug>`)
    return [
      `# Golden task: ${task.id}`,
      '',
      task.promptSummary.split('{team}').join(team),
      '',
      '## Rules for this run',
      "- Your only tools are this site's page tools. There is no checkout, shell or file access.",
      SCORED_LATER,
    ].join('\n') + '\n'
  }
  const lines = [
    `# Golden task: ${task.id}`,
    '',
    task.promptSummary,
    '',
    '## Rules for this run',
    '- Work only in this checkout (and the scratch path the task names). Do not commit, push, or open a pull request.',
    '- The crouton CLI is not on PATH. Call it as `pnpm exec crouton …` from the repo root, or as',
    '  `node ../../packages/crouton-cli/bin/crouton-generate.js …` from inside a fixture folder',
    '  (e.g. `node ../../packages/crouton-cli/bin/crouton-generate.js config --force` in `fixtures/minimal`).',
    SCORED_LATER,
  ]
  if (task.id === 'small-crud') {
    lines.push(
      '- No browser is available here; the browser tests run afterwards in a separate scoring job.',
      `  You are judged on the schema, the generated list and form, a new migration file in \`fixtures/minimal/${MIGRATIONS_DIR}/\``,
      '  (regenerating writes none for this fixture) and those tests.',
    )
  }
  if (task.id === 'block-new') {
    lines.push('- No browser is available here; the site is started afterwards in a separate scoring job.')
  }
  return lines.join('\n') + '\n'
}

/**
 * pi's tool arguments for a task (#5972): a site task gets only the site's page tools (pi-mcp-adapter
 * names them `site_<tool>`) and no skills; every other task keeps the repo's skills and pi's own tools.
 */
export function piArgsFor(taskId) {
  const task = getTask(taskId)
  if (!task) throw new Error(`unknown task ${JSON.stringify(taskId)}`)
  return task.site ? ['--tools', 'site_*'] : ['--skill', '.claude/skills']
}

const PAGE_TOOLS = ['edit_page', 'save_page']
const LAYOUT_TOOLS = ['add_layout', 'list_layout_blocks']

/**
 * What the work job needs to know about a task (#6018): is it a site task, which seed file it uses
 * (empty otherwise), which tools the site must list before the model starts, and whether it is a layout
 * task (bookings data + pictures, #6042). Throws on an unknown task.
 */
export function siteInfo(taskId) {
  const task = getTask(taskId)
  if (!task) throw new Error(`unknown task ${JSON.stringify(taskId)}`)
  if (!task.site) return { site: false, seed: '', tools: '', layout: false }
  const layout = task.category === 'layout' || task.category === 'layout-keep'
  const tools = layout ? [...PAGE_TOOLS, ...LAYOUT_TOOLS] : PAGE_TOOLS
  return { site: true, seed: `${filesOf(task.id)}.seed.json`, tools: tools.join(','), layout }
}

/** shots.json (site-shots.mjs) as row.json keeps it; null when absent, broken or without a `files` list (#6042). */
function parseShots(shotsText) {
  try {
    const p = JSON.parse(String(shotsText ?? ''))
    if (!p || typeof p !== 'object' || !Array.isArray(p.files)) return null
    return { files: p.files, failed: Array.isArray(p.failed) ? p.failed : [] }
  } catch {
    return null
  }
}

/** Finds the `usage=` line in raw pi-telemetry output and parses it; null when absent or unparsable. */
function parseUsage(usageText) {
  const line = String(usageText || '').split('\n').map((l) => l.trim()).find((l) => l.startsWith('usage='))
  if (!line) return null
  try {
    const u = JSON.parse(line.slice('usage='.length))
    return u && typeof u === 'object' ? u : null
  } catch {
    return null
  }
}

/** `not reported` for no line, a bad line, or input+output both 0 (claude-bridge); else `in X / out Y`. */
export function formatTokens(usageText) {
  const u = parseUsage(usageText)
  if (!u) return NOT_REPORTED
  const input = Number(u.input) || 0
  const output = Number(u.output) || 0
  if (input <= 0 && output <= 0) return NOT_REPORTED
  return `in ${input} / out ${output}`
}

/** The row.json the `work` job writes: informational only (seconds, tokens), never the verdict. */
export function rowRecord({ task, run, seconds, usageText, modelRan, model, candidate, piVersionText, bridgeVersionText, shotsText }) {
  const shots = parseShots(shotsText)
  const s = seconds === undefined || seconds === null || String(seconds).trim() === '' ? NaN : Number(seconds)
  const usageLine = String(usageText || '').split('\n').map((l) => l.trim()).find((l) => l.startsWith('usage=')) || null
  return {
    task: String(task),
    run: Number(run),
    seconds: Number.isFinite(s) && s >= 0 ? Math.round(s) : null,
    usage: usageLine,
    tokens: formatTokens(usageText),
    modelRan: Boolean(modelRan),
    model: model || null,
    candidate: candidate || null,
    // `pi --version` output, trimmed; null when pi never ran (never a guessed version, #5791)
    pi_version: String(piVersionText ?? '').trim() || null,
    // the pi-claude-bridge version pi installed under .pi/npm (bridge-pin.mjs installed); null when not run
    bridge_version: String(bridgeVersionText ?? '').trim() || null,
    // layout tasks only (#6042): the picture names and why any is missing; never part of the verdict
    ...(shots ? { shots } : {}),
  }
}

const isPlainFile = (p) => {
  try {
    return lstatSync(p).isFile()
  } catch {
    return false
  }
}

/**
 * Copy into the scoring fixture exactly two kinds of file from the model's upload:
 * `schemas/items.json`, and NEW migrations directly in server/db/migrations/sqlite/ named NNNN_<name>.sql.
 * Nothing else: no meta/, no subfolders, no overwrite of an existing migration, no symlinks.
 * Returns the copied paths, relative to the fixture.
 */
export function prepareScoreFixture(uploadDir, fixtureDir) {
  const copied = []
  const schemaSrc = join(uploadDir, SCHEMA_FILE)
  if (isPlainFile(schemaSrc)) {
    mkdirSync(dirname(join(fixtureDir, SCHEMA_FILE)), { recursive: true })
    copyFileSync(schemaSrc, join(fixtureDir, SCHEMA_FILE))
    copied.push(SCHEMA_FILE)
  }
  const migSrc = join(uploadDir, MIGRATIONS_DIR)
  let names = []
  try {
    names = readdirSync(migSrc).sort()
  } catch {
    names = []
  }
  for (const name of names) {
    if (!MIGRATION_NAME.test(name)) continue
    const src = join(migSrc, name)
    const dest = join(fixtureDir, MIGRATIONS_DIR, name)
    if (!isPlainFile(src) || existsSync(dest)) continue
    mkdirSync(dirname(dest), { recursive: true })
    copyFileSync(src, dest)
    copied.push(`${MIGRATIONS_DIR}/${name}`)
  }
  return copied
}

/**
 * The block-new copy-in (#6134): exactly `app/app.config.ts` and `app/components/LocationsDirectory.global.vue`
 * from the upload into the test site, each only when it is a plain file (a symlink is never followed).
 * Nothing else in the upload is read. Returns the copied paths, relative to the site.
 */
export function prepareBlockFiles(uploadDir, siteDir) {
  const copied = []
  for (const rel of [BLOCK_CONFIG, BLOCK_FILE]) {
    const src = join(uploadDir, rel)
    if (!isPlainFile(src)) continue
    mkdirSync(dirname(join(siteDir, rel)), { recursive: true })
    copyFileSync(src, join(siteDir, rel))
    copied.push(rel)
  }
  return copied
}

/** The task's own verdict from run.mjs's exit code + output line. A missing upload is FAIL `no upload`. */
function taskVerdict({ task, run, uploadDir, verdictExit, verdictLine }) {
  const base = { task: String(task), run: Number(run) }
  if (!uploadDir || !existsSync(uploadDir)) return { ...base, verdict: 'FAIL', reason: 'no upload' }
  const line = String(verdictLine || '').trim().split('\n').filter(Boolean).pop() || ''
  const code = verdictExit === undefined || verdictExit === null || verdictExit === '' ? NaN : Number(verdictExit)
  if (!Number.isInteger(code)) return { ...base, verdict: 'FAIL', reason: 'scoring did not finish' }
  const m = line.match(/^golden-[\w-]+:\s*(PASS|FAIL)\s*—\s*(.*)$/)
  if (code === 0 && m && m[1] === 'PASS') return { ...base, verdict: 'PASS', reason: m[2] }
  return { ...base, verdict: 'FAIL', reason: m ? m[2] : (line || `run.mjs exited ${code}`) }
}

export const READ_THE_ANSWERS = 'read the answers'
export const LEAK_NOT_RUN = 'leak check did not run'
export const SELFTEST_PASS = 'read the answers (self-test: the check works)'
export const SELFTEST_MISSED = 'self-test: the check did not see the file in the record'
export const SELFTEST_NOT_RUN = 'self-test did not run'
export const MODEL_NOT_RUN = 'the model did not run'
export const MODEL_NOT_RUN_DETAIL = "see the work job's failed step"
export const DETAIL_MAX_LINES = 20
export const DETAIL_LINE_MAX = 600

/**
 * The detail file run.mjs wrote (#6027): a JSON array of strings, capped again at 20 lines of at most
 * 600 characters (defence in depth). undefined for a missing, unreadable, invalid or empty file.
 */
export function readDetail(p) {
  try {
    if (typeof p !== 'string' || !existsSync(p)) return undefined
    const v = JSON.parse(readFileSync(p, 'utf8'))
    if (!Array.isArray(v) || !v.length || !v.every((l) => typeof l === 'string')) return undefined
    const lines = v.slice(0, DETAIL_MAX_LINES).map((l) => {
      const s = l.replace(/\s+/g, ' ').trim()
      return s.length > DETAIL_LINE_MAX ? `${s.slice(0, DETAIL_LINE_MAX - 1)}…` : s
    })
    return lines
  } catch {
    return undefined
  }
}

/** answer-leak.mjs's exit code as 0 / 1 / 3, or null for a missing or unexpected value. */
function leakCode(leakExit) {
  const s = String(leakExit ?? '').trim()
  return ['0', '1', '3'].includes(s) ? Number(s) : null
}

/** True when the leak output names a hit on a toolResult line (under sessionDir, when given). */
function hitInRecord(leakOutput, sessionDir) {
  const dir = sessionDir ? String(sessionDir).replace(/\/+$/, '') + '/' : ''
  return String(leakOutput || '').split('\n').some((l) => {
    const m = l.trim().match(/^hit: (.+) \[toolResult\]$/)
    return Boolean(m) && (!dir || m[1].startsWith(dir))
  })
}

/**
 * verdict.json: the task's own verdict, then the answer-leak result applied last (#5909).
 * `leakExit` undefined = a caller that ran no leak check (the CLI always passes it; a missing exit
 * file reads ''). A hit fails any row with `read the answers`; for `leak-selftest` the row is always
 * FAIL and `selftest` says whether the check caught the read.
 */
export function scoreRow({ task, run, uploadDir, verdictExit, verdictLine, leakExit, leakOutput, modelRan, rowPresent, sessionDir, detail, skipModel }) {
  const v = taskVerdict({ task, run, uploadDir, verdictExit, verdictLine })
  if (String(task) === 'leak-selftest') return leakExit === undefined ? v : selftestRow(v, leakCode(leakExit), { modelRan, leakOutput, sessionDir })
  // the run meant the model to run (skip_model false) and it never started: say so, over any other reason
  const notRun = leakExit !== undefined && leakCode(leakExit) !== 3 && rowPresent && modelRan === false && skipModel === 'false'
  if (notRun) return { ...v, verdict: 'FAIL', reason: MODEL_NOT_RUN, detail: [MODEL_NOT_RUN_DETAIL] }
  const r = leakExit === undefined ? v : leakRow(v, leakCode(leakExit), { modelRan, rowPresent })
  // `detail` (#6027) only when present, so a row without it keeps exactly today's keys
  return Array.isArray(detail) && detail.length ? { ...r, detail } : r
}

/** The leak-selftest row: always FAIL; `selftest` says whether the check caught the read. */
function selftestRow(v, code, { modelRan, leakOutput, sessionDir }) {
  if (!modelRan || code === 1) return { ...v, verdict: 'FAIL', reason: SELFTEST_NOT_RUN, selftest: 'fail' }
  if (code === 3 && hitInRecord(leakOutput, sessionDir)) return { ...v, verdict: 'FAIL', reason: SELFTEST_PASS, selftest: 'pass' }
  return { ...v, verdict: 'FAIL', reason: SELFTEST_MISSED, selftest: 'fail' }
}

/** A normal row with the answer-leak result applied: found, clean, or the check did not run. */
function leakRow(v, code, { modelRan, rowPresent }) {
  if (code === 3) return { ...v, verdict: 'FAIL', reason: READ_THE_ANSWERS }
  if (code === 0 || v.reason === 'no upload') return v
  if (modelRan || !rowPresent) return { ...v, verdict: 'FAIL', reason: LEAK_NOT_RUN }
  return v
}

const key = (r) => `${r.task}#${Number(r.run)}`
const cell = (v) => String(v ?? '').replace(/\|/g, '\\|').replace(/\n/g, ' ')

/**
 * The summary: one table row per matrix entry. Seconds and tokens come only from that entry's own
 * row.json (matched on task + run), never from arrival order. `failed` when any row is FAIL or the
 * number of verdicts differs from the matrix.
 */
/** One summary row for a matrix entry, from its own verdict (v) and row.json (r), either possibly missing. */
function summaryRow(e, v, r, model, candidate) {
  return {
    task: e.task,
    run: Number(e.run),
    verdict: v ? v.verdict : 'FAIL',
    reason: v ? v.reason : 'no verdict',
    seconds: r && Number.isFinite(r.seconds) ? r.seconds : null,
    tokens: r ? formatTokens(r.usage) : NOT_REPORTED,
    model: model || null,
    candidate: candidate || null,
    pi_version: r?.pi_version ?? null,
    bridge_version: r?.bridge_version ?? null,
    selftest: v?.selftest ?? null,
    ...(Array.isArray(v?.detail) && v.detail.length ? { detail: v.detail } : {}),
    ...(r?.shots ? { shots: r.shots } : {}),
  }
}

const SHOT_NAME = /^[a-z-]+-\d+-\d+\.png$/

/** The row's pictures line (#6042): the well-formed names, or `none (<reasons>)`; null for a row without shots. */
function picturesLine(shots) {
  if (!shots) return null
  const names = (Array.isArray(shots.files) ? shots.files : []).filter((f) => typeof f === 'string' && SHOT_NAME.test(f))
  if (names.length) return `pictures: ${names.join(', ')}`
  const reasons = (Array.isArray(shots.failed) ? shots.failed : []).map((f) => cell(f?.reason).trim()).filter(Boolean)
  return `pictures: none (${reasons.length ? [...new Set(reasons)].join('; ') : 'no reason recorded'})`
}

/**
 * `#### What each run built` (#6027): one folded part per site-task or block-task (#6134) row, its detail
 * lines as a list, `no detail recorded` when it has none. '' when the matrix has neither.
 */
function builtPart(out) {
  const site = out.filter((r) => { const t = getTask(r.task); return Boolean(t?.site || t?.category === 'block') })
  if (!site.length) return ''
  const parts = ['', '#### What each run built', '']
  for (const r of site) {
    const pictures = picturesLine(r.shots)
    const lines = [...(Array.isArray(r.detail) && r.detail.length ? r.detail : ['no detail recorded']), ...(pictures ? [pictures] : [])]
    parts.push(`<details><summary>${r.task} #${r.run} — ${r.verdict === 'PASS' ? 'PASS' : 'FAIL'}</summary>`, '', ...lines.map((l) => `- ${l}`), '', '</details>', '')
  }
  return parts.join('\n') + '\n'
}

/**
 * Red or green. A run of only leak self-tests is meant to read FAIL row by row; it is green when
 * every row was caught (#5909). Any other run is red on a FAIL row. Both are red on a count mismatch.
 */
function summaryFailed(entries, out, verdictCount) {
  const selftestOnly = entries.length > 0 && entries.every((e) => e.task === 'leak-selftest')
  const countOff = verdictCount !== entries.length
  const rowsBad = selftestOnly ? !out.every((r) => r.selftest === 'pass') : out.some((r) => r.verdict !== 'PASS')
  const failed = countOff || rowsBad
  return { failed, tail: selftestOnly ? ` · self-test ${failed ? 'failed' : 'passed'}` : '' }
}

export function summarize({ matrix, verdicts, rows, model, candidate }) {
  const entries = Array.isArray(matrix) ? matrix : (matrix?.include || [])
  const vBy = new Map((verdicts || []).map((v) => [key(v), v]))
  const rBy = new Map((rows || []).map((r) => [key(r), r]))
  const out = entries.map((e) => summaryRow(e, vBy.get(key(e)), rBy.get(key(e)), model, candidate))
  const distinct = (k) => [...new Set(out.map((r) => r[k]).filter((v) => v !== null && v !== undefined && v !== ''))]
  const versions = distinct('pi_version')
  const bridges = distinct('bridge_version')
  const { failed, tail } = summaryFailed(entries, out, (verdicts || []).length)
  const table = [
    `### Model test set — ${model || 'unknown model'} (candidate \`${candidate || '?'}\`, pi ${versions.join(', ') || 'not run'}, pi-claude-bridge ${bridges.join(', ') || 'not run'})`,
    '',
    '| task | run | verdict | reason | seconds | tokens |',
    '|---|---|---|---|---|---|',
    ...out.map((r) => `| ${cell(r.task)} | ${r.run} | ${r.verdict === 'PASS' ? '✅ PASS' : '❌ FAIL'} | ${cell(r.reason)} | ${r.seconds ?? '—'} | ${cell(r.tokens)} |`),
    '',
    `${(verdicts || []).length} of ${entries.length} row(s) scored · ${failed ? 'red' : 'green'}${tail}`,
    '',
  ].join('\n') + builtPart(out)
  return { table, json: { model: model || null, candidate: candidate || null, pi_versions: versions, bridge_versions: bridges, failed, rows: out }, failed }
}

// ── CLI ──────────────────────────────────────────────────────────────────────
function parseArgs(argv) {
  const out = {}
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    if (!a.startsWith('--')) continue
    const next = argv[i + 1]
    if (next === undefined || next.startsWith('--')) out[a.slice(2)] = true
    else { out[a.slice(2)] = next; i++ }
  }
  return out
}

const readIf = (p) => (p && existsSync(p) ? readFileSync(p, 'utf8') : '')
const readQuiet = (p) => {
  try {
    return typeof p === 'string' ? readIf(p) : ''
  } catch {
    return ''
  }
}

/** Every file under dir (any depth) whose name passes `keep`; an unreadable folder is skipped. */
export function filesUnder(dir, keep) {
  const found = []
  const walk = (d) => {
    let ents = []
    try { ents = readdirSync(d, { withFileTypes: true }) } catch { return }
    for (const e of ents) {
      const p = join(d, e.name)
      if (e.isDirectory()) walk(p)
      else if (e.isFile() && keep(e.name)) found.push(p)
    }
  }
  walk(dir)
  return found
}

/** Every `<name>` file under dir (any depth), parsed as JSON; unreadable ones skipped. */
function collect(dir, name) {
  const found = []
  for (const p of filesUnder(dir, (n) => n === name)) {
    try { found.push(JSON.parse(readFileSync(p, 'utf8'))) } catch { /* skip */ }
  }
  return found
}

function writeJson(path, data) {
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, JSON.stringify(data, null, 2) + '\n')
}

/** Reads row.json for the leak decision; null when missing or unreadable. */
function readRow(rowFile) {
  try {
    return rowFile && existsSync(rowFile) ? JSON.parse(readFileSync(rowFile, 'utf8')) : null
  } catch {
    return null
  }
}

/** The answer-leak inputs of `score` (#5909): a missing file reads '' ("did not run"), never a pass. */
function leakArgs(a) {
  if (a['leak-exit-file'] === undefined) return {}
  const rowFile = typeof a['row-file'] === 'string' ? a['row-file'] : ''
  const row = readRow(rowFile)
  return {
    leakExit: readQuiet(a['leak-exit-file']).trim(),
    leakOutput: readQuiet(a['leak-out-file']),
    rowPresent: Boolean(rowFile) && existsSync(rowFile),
    modelRan: row?.modelRan === true,
    sessionDir: typeof a['session-dir'] === 'string' ? a['session-dir'] : undefined,
  }
}

const COMMANDS = {
  matrix(a) {
    const m = buildMatrix({ task: a.task, runs: a.runs })
    console.log(`matrix=${JSON.stringify({ include: m })}`)
    console.log(`count=${m.length}`)
    return 0
  },
  prompt(a) {
    process.stdout.write(promptFor(a.task, { team: typeof a.team === 'string' ? a.team : undefined }))
    return 0
  },
  'pi-args'(a) {
    process.stdout.write(piArgsFor(a.task).join('\n') + '\n')
    return 0
  },
  site(a) {
    const s = siteInfo(a.task)
    process.stdout.write(`site=${s.site}\nseed=${s.seed}\ntools=${s.tools}\nlayout=${s.layout}\n`)
    return 0
  },
  row(a) {
    const rec = rowRecord({
      task: a.task, run: a.run,
      seconds: a['seconds-file'] ? readIf(a['seconds-file']).trim() : a.seconds,
      usageText: readIf(a['usage-file']),
      modelRan: a['model-ran'] === 'true' || a['model-ran'] === true,
      model: a.model, candidate: a.candidate,
      // a missing or unreadable file reads '' and is stored as null
      piVersionText: readQuiet(a['pi-version-file']),
      bridgeVersionText: readQuiet(a['bridge-version-file']),
      // layout tasks' shots.json (#6042); absent or broken → no `shots` key, the record as before
      shotsText: readQuiet(a['shots-file']),
    })
    writeJson(a.out, rec)
    console.log(JSON.stringify(rec))
    return 0
  },
  prepare(a) {
    const copied = a.block ? prepareBlockFiles(a.upload, a.fixture) : prepareScoreFixture(a.upload, a.fixture)
    console.log(`copied ${copied.length} file(s)${copied.length ? ': ' + copied.join(', ') : ''}`)
    return 0
  },
  score(a) {
    const exit = a['exit-file'] ? readIf(a['exit-file']).trim() : a.exit
    const v = scoreRow({
      task: a.task, run: a.run, uploadDir: a.upload, verdictExit: exit, verdictLine: readIf(a['line-file']), ...leakArgs(a),
      detail: readDetail(a['detail-file']),
      skipModel: typeof a['skip-model'] === 'string' ? a['skip-model'] : undefined,
    })
    writeJson(a.out, v)
    console.log(`${v.task} #${v.run}: ${v.verdict} — ${v.reason}`)
    return 0
  },
  summary(a, env) {
    const s = summarize({
      matrix: JSON.parse(String(a.matrix)),
      verdicts: collect(a.dir, 'verdict.json'),
      rows: collect(a.dir, 'row.json'),
      model: a.model, candidate: a.candidate,
    })
    if (env.GITHUB_STEP_SUMMARY) appendFileSync(env.GITHUB_STEP_SUMMARY, s.table)
    writeJson(a.out || 'eval-golden-summary.json', s.json)
    console.log(s.table)
    return s.failed ? 1 : 0
  },
}

export function main(argv, env = process.env) {
  const [cmd, ...rest] = argv
  const run = Object.prototype.hasOwnProperty.call(COMMANDS, cmd) ? COMMANDS[cmd] : null
  if (!run) {
    console.error('usage: dispatch.mjs <matrix|prompt|pi-args|site|row|prepare|score|summary> [options]')
    return 1
  }
  return run(parseArgs(rest), env)
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  try {
    process.exit(main(process.argv.slice(2)))
  } catch (e) {
    console.error(`dispatch.mjs: ${e.message}`)
    process.exit(1)
  }
}
