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
//   node scripts/eval-golden/dispatch.mjs row     --task T --run N --seconds-file F --usage-file U
//                                                 --model-ran true --model M --candidate C
//                                                 --pi-version-file V --bridge-version-file B --out row.json
//                                                 (B: what bridge-pin.mjs installed printed, #5791)
//   node scripts/eval-golden/dispatch.mjs prepare --upload <dir> --fixture fixtures/minimal
//   node scripts/eval-golden/dispatch.mjs score   --task T --run N --upload <dir>
//                                                 --exit-file F --line-file L --out verdict.json
//   node scripts/eval-golden/dispatch.mjs summary --dir <artifacts> --matrix <json> --model M --candidate C
import { copyFileSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, writeFileSync, appendFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { GOLDEN_TASKS, getTask } from './tasks.mjs'

export const MAX_RUNS = 3
export const NOT_REPORTED = 'not reported'
export const MIGRATIONS_DIR = 'server/db/migrations/sqlite'
export const MIGRATION_NAME = /^\d{4}_[A-Za-z0-9_]+\.sql$/
export const SCHEMA_FILE = 'schemas/items.json'

/** `task` = `all` or a task id; `runs` = an integer 1..3. Returns `[{ task, run }]`. Throws on bad input. */
export function buildMatrix({ task, runs }) {
  const ids = GOLDEN_TASKS.map((t) => t.id)
  const n = Number(runs)
  if (!Number.isInteger(n) || n < 1 || n > MAX_RUNS || String(runs).trim() !== String(n)) {
    throw new Error(`runs must be an integer from 1 to ${MAX_RUNS}, got ${JSON.stringify(runs)}`)
  }
  let picked
  if (task === 'all') picked = ids
  else if (ids.includes(task)) picked = [task]
  else throw new Error(`unknown task ${JSON.stringify(task)} — known: all, ${ids.join(', ')}`)
  const out = []
  for (const t of picked) for (let r = 1; r <= n; r++) out.push({ task: t, run: r })
  return out
}

/** The prompt pi gets on stdin: the task's promptSummary plus the rules of this run. */
export function promptFor(taskId) {
  const task = getTask(taskId)
  if (!task) throw new Error(`unknown task ${JSON.stringify(taskId)}`)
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
    '- Your files are scored afterwards by a separate job; nothing you print here decides the result.',
  ]
  if (task.id === 'small-crud') {
    lines.push(
      '- No browser is available here; the browser tests run afterwards in a separate scoring job.',
      `  You are judged on the schema, the generated list and form, a new migration file in \`fixtures/minimal/${MIGRATIONS_DIR}/\``,
      '  (regenerating writes none for this fixture) and those tests.',
    )
  }
  return lines.join('\n') + '\n'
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
export function rowRecord({ task, run, seconds, usageText, modelRan, model, candidate, piVersionText, bridgeVersionText }) {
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

/** verdict.json from run.mjs's exit code + output line. A missing upload is FAIL `no upload`. */
export function scoreRow({ task, run, uploadDir, verdictExit, verdictLine }) {
  const base = { task: String(task), run: Number(run) }
  if (!uploadDir || !existsSync(uploadDir)) return { ...base, verdict: 'FAIL', reason: 'no upload' }
  const line = String(verdictLine || '').trim().split('\n').filter(Boolean).pop() || ''
  const code = verdictExit === undefined || verdictExit === null || verdictExit === '' ? NaN : Number(verdictExit)
  if (!Number.isInteger(code)) return { ...base, verdict: 'FAIL', reason: 'scoring did not finish' }
  const m = line.match(/^golden-[\w-]+:\s*(PASS|FAIL)\s*—\s*(.*)$/)
  if (code === 0 && m && m[1] === 'PASS') return { ...base, verdict: 'PASS', reason: m[2] }
  return { ...base, verdict: 'FAIL', reason: m ? m[2] : (line || `run.mjs exited ${code}`) }
}

const key = (r) => `${r.task}#${Number(r.run)}`
const cell = (v) => String(v ?? '').replace(/\|/g, '\\|').replace(/\n/g, ' ')

/**
 * The summary: one table row per matrix entry. Seconds and tokens come only from that entry's own
 * row.json (matched on task + run), never from arrival order. `failed` when any row is FAIL or the
 * number of verdicts differs from the matrix.
 */
export function summarize({ matrix, verdicts, rows, model, candidate }) {
  const entries = Array.isArray(matrix) ? matrix : (matrix?.include || [])
  const vBy = new Map((verdicts || []).map((v) => [key(v), v]))
  const rBy = new Map((rows || []).map((r) => [key(r), r]))
  const out = entries.map((e) => {
    const v = vBy.get(key(e))
    const r = rBy.get(key(e))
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
    }
  })
  const distinct = (k) => [...new Set(out.map((r) => r[k]).filter((v) => v !== null && v !== undefined && v !== ''))]
  const versions = distinct('pi_version')
  const bridges = distinct('bridge_version')
  const failed = out.some((r) => r.verdict !== 'PASS') || (verdicts || []).length !== entries.length
  const table = [
    `### Model test set — ${model || 'unknown model'} (candidate \`${candidate || '?'}\`, pi ${versions.join(', ') || 'not run'}, pi-claude-bridge ${bridges.join(', ') || 'not run'})`,
    '',
    '| task | run | verdict | reason | seconds | tokens |',
    '|---|---|---|---|---|---|',
    ...out.map((r) => `| ${cell(r.task)} | ${r.run} | ${r.verdict === 'PASS' ? '✅ PASS' : '❌ FAIL'} | ${cell(r.reason)} | ${r.seconds ?? '—'} | ${cell(r.tokens)} |`),
    '',
    `${(verdicts || []).length} of ${entries.length} row(s) scored · ${failed ? 'red' : 'green'}`,
    '',
  ].join('\n')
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

/** Every `<name>` file under dir (any depth), parsed as JSON; unreadable ones skipped. */
function collect(dir, name) {
  const found = []
  const walk = (d) => {
    let ents = []
    try { ents = readdirSync(d, { withFileTypes: true }) } catch { return }
    for (const e of ents) {
      const p = join(d, e.name)
      if (e.isDirectory()) walk(p)
      else if (e.isFile() && e.name === name) {
        try { found.push(JSON.parse(readFileSync(p, 'utf8'))) } catch { /* skip */ }
      }
    }
  }
  walk(dir)
  return found
}

function writeJson(path, data) {
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, JSON.stringify(data, null, 2) + '\n')
}

export function main(argv, env = process.env) {
  const [cmd, ...rest] = argv
  const a = parseArgs(rest)
  switch (cmd) {
    case 'matrix': {
      const m = buildMatrix({ task: a.task, runs: a.runs })
      console.log(`matrix=${JSON.stringify({ include: m })}`)
      console.log(`count=${m.length}`)
      return 0
    }
    case 'prompt':
      process.stdout.write(promptFor(a.task))
      return 0
    case 'row': {
      const rec = rowRecord({
        task: a.task, run: a.run,
        seconds: a['seconds-file'] ? readIf(a['seconds-file']).trim() : a.seconds,
        usageText: readIf(a['usage-file']),
        modelRan: a['model-ran'] === 'true' || a['model-ran'] === true,
        model: a.model, candidate: a.candidate,
        // a missing or unreadable file reads '' and is stored as null
        piVersionText: readQuiet(a['pi-version-file']),
        bridgeVersionText: readQuiet(a['bridge-version-file']),
      })
      writeJson(a.out, rec)
      console.log(JSON.stringify(rec))
      return 0
    }
    case 'prepare': {
      const copied = prepareScoreFixture(a.upload, a.fixture)
      console.log(`copied ${copied.length} file(s)${copied.length ? ': ' + copied.join(', ') : ''}`)
      return 0
    }
    case 'score': {
      const exit = a['exit-file'] ? readIf(a['exit-file']).trim() : a.exit
      const v = scoreRow({ task: a.task, run: a.run, uploadDir: a.upload, verdictExit: exit, verdictLine: readIf(a['line-file']) })
      writeJson(a.out, v)
      console.log(`${v.task} #${v.run}: ${v.verdict} — ${v.reason}`)
      return 0
    }
    case 'summary': {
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
    }
    default:
      console.error('usage: dispatch.mjs <matrix|prompt|row|prepare|score|summary> [options]')
      return 1
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  try {
    process.exit(main(process.argv.slice(2)))
  } catch (e) {
    console.error(`dispatch.mjs: ${e.message}`)
    process.exit(1)
  }
}
