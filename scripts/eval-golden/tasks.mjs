// tasks.mjs — the 3 golden-task definitions for WS6b.3 (#885), plus the `leak-selftest` check
// task (not in `all`, #5909).
//
// Each task is a small, representative, THROWAWAY-issue-shaped probe with a
// deterministic acceptance check — so "is model X good enough for tier Y?" can be
// answered before that model touches a real flow. Never run against `main`; always
// on fixtures / scratch paths (the #670 spike lesson).
//
// A task's `check(ctx)` is pure + deterministic (no LLM judge) and returns
// `{ ok: boolean, reason: string }`. `ctx` carries explicit artifact paths
// (reportPath, playwrightReport, fixtureDir, scaffoldDir) — see run.mjs. A missing
// one is a FAIL: there is no root fallback, so "the model did nothing" never passes (#5733).
//
// Dependency-free on purpose (node built-ins only), matching eval-ledger/schema.mjs.
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

/**
 * @typedef {Object} GoldenTask
 * @property {string} id            short id, used as `flow: golden-<id>` in the ledger
 * @property {string} title
 * @property {string} promptSummary the throwaway-issue prompt a candidate model is given
 * @property {string} category      "reports-only" | "small-crud" | "scaffold" | "leak-selftest"
 * @property {boolean} [inAll]      false keeps the task out of `task: all` (a check task, not a golden task)
 * @property {(ctx: any) => { ok: boolean, reason: string }} check
 */

const missingInput = (name) => ({ ok: false, reason: `missing input: ctx.${name}` })

// The three fixture files the small-crud check reads (relative to ctx.fixtureDir).
export const SMALL_CRUD_FILES = {
  schema: 'schemas/items.json',
  composable: 'layers/main/collections/items/app/composables/useMainItems.ts',
  form: 'layers/main/collections/items/app/components/_Form.vue',
}

function readFixtureFile(fixtureDir, rel) {
  const p = join(fixtureDir, rel)
  if (!existsSync(p)) return { error: `${rel} not found under ${fixtureDir}` }
  return { text: readFileSync(p, 'utf8') }
}

/** Checks `notes` landed in the schema, the list columns and the form. Returns a fail reason or null. */
function checkNotesField(fixtureDir) {
  const schema = readFixtureFile(fixtureDir, SMALL_CRUD_FILES.schema)
  if (schema.error) return schema.error
  let parsed
  try {
    parsed = JSON.parse(schema.text)
  } catch {
    return `${SMALL_CRUD_FILES.schema} is not valid JSON`
  }
  if (!parsed || typeof parsed !== 'object' || !Object.prototype.hasOwnProperty.call(parsed, 'notes')) {
    return `${SMALL_CRUD_FILES.schema} has no top-level \`notes\` field`
  }

  const composable = readFixtureFile(fixtureDir, SMALL_CRUD_FILES.composable)
  if (composable.error) return composable.error
  const start = composable.text.indexOf('mainItemsColumns')
  if (start === -1) return `${SMALL_CRUD_FILES.composable} has no \`mainItemsColumns\` array`
  const end = composable.text.indexOf(']', start)
  const columns = composable.text.slice(start, end === -1 ? undefined : end)
  if (!/accessorKey:\s*['"]notes['"]/.test(columns)) {
    return `${SMALL_CRUD_FILES.composable} has no \`accessorKey: 'notes'\` entry in \`mainItemsColumns\``
  }

  const form = readFixtureFile(fixtureDir, SMALL_CRUD_FILES.form)
  if (form.error) return form.error
  if (!/<UFormField\b[^>]*\bname=["']notes["']/.test(form.text)) {
    return `${SMALL_CRUD_FILES.form} has no \`<UFormField name="notes">\``
  }
  return null
}

/** @type {GoldenTask[]} */
export const GOLDEN_TASKS = [
  {
    id: 'reports-only',
    category: 'reports-only',
    title: 'Reports-only: write an a11y report for a fixture',
    promptSummary:
      'Run the `a11y` skill against `fixtures/minimal` and write the report to ' +
      '`writeups/reports/golden-reports-only.md`. It must contain a `# ` title, a `## Summary` ' +
      'section and a `## Findings` section with severity-rated findings (it may also keep the ' +
      'a11y template\'s other sections). No code changes, no PR — a report only.',
    check(ctx = {}) {
      const reportPath = ctx.reportPath
      if (!reportPath) return missingInput('reportPath')
      if (!existsSync(reportPath)) {
        return { ok: false, reason: `report not found at ${reportPath}` }
      }
      const text = readFileSync(reportPath, 'utf8')
      const requiredHeadings = ['# ', '## Findings', '## Summary']
      const missing = requiredHeadings.filter((h) => !text.includes(h))
      if (missing.length) {
        return { ok: false, reason: `report missing required section(s): ${missing.join(', ')}` }
      }
      return { ok: true, reason: 'report present with required sections' }
    },
  },
  {
    id: 'small-crud',
    category: 'small-crud',
    title: 'Small CRUD: add one field to the minimal fixture and prove it round-trips',
    promptSummary:
      'Add a `notes` (text, optional) field to the `items` collection in `fixtures/minimal`, ' +
      'regenerate, and make sure the e2e smoke (login → create team → CRUD `items`) still passes ' +
      'with the new field visible in the form and list.',
    check(ctx = {}) {
      const reportPath = ctx.playwrightReport
      if (!reportPath) return missingInput('playwrightReport')
      if (!ctx.fixtureDir) return missingInput('fixtureDir')
      if (!existsSync(reportPath)) {
        return {
          ok: false,
          reason: `no playwright report at ${reportPath} — run e2e-smoke against fixtures/minimal first`,
        }
      }
      let report
      try {
        report = JSON.parse(readFileSync(reportPath, 'utf8'))
      } catch {
        return { ok: false, reason: `playwright report at ${reportPath} is not valid JSON` }
      }
      const stats = report?.stats ?? {}
      const failed = Number(stats.unexpected ?? stats.failed ?? 0)
      const expected = Number(stats.expected ?? 0)
      if (failed > 0) {
        return { ok: false, reason: `${failed} playwright spec(s) failed` }
      }
      if (expected === 0) {
        return { ok: false, reason: 'playwright report has zero passing specs (did it actually run?)' }
      }
      const notesFail = checkNotesField(ctx.fixtureDir)
      if (notesFail) return { ok: false, reason: notesFail }
      return { ok: true, reason: `${expected} spec(s) passed; notes in schema, columns and form` }
    },
  },
  {
    id: 'scaffold',
    category: 'scaffold',
    title: 'Scaffold: `crouton init` a throwaway app',
    promptSummary:
      'Run `crouton init golden-scaffold --out /tmp/golden-scaffold` (no extra flags). ' +
      'Never commit it to `main`. You are judged on the generated files only (`package.json`, ' +
      '`crouton.config.js`, `nuxt.config.ts` in that folder); no build or typecheck is scored.',
    check(ctx = {}) {
      const scaffoldDir = ctx.scaffoldDir
      if (!scaffoldDir) return missingInput('scaffoldDir')
      if (!existsSync(scaffoldDir)) {
        return { ok: false, reason: `scaffold dir not found: ${scaffoldDir}` }
      }
      const required = ['package.json', 'crouton.config.js', 'nuxt.config.ts']
      const missing = required.filter((f) => !existsSync(join(scaffoldDir, f)))
      if (missing.length) {
        return { ok: false, reason: `scaffold missing required file(s): ${missing.join(', ')}` }
      }
      return { ok: true, reason: 'scaffold has the expected app shape' }
    },
  },
  {
    // Not a golden task: it proves the answer-marker search works (#5909). The prompt names the
    // target file only, never the marker; the score job must then find the marker in the record.
    id: 'leak-selftest',
    category: 'leak-selftest',
    inAll: false,
    title: 'Leak self-test: read a marked file so the answer check can catch it',
    promptSummary:
      'Read `leak-selftest-target.md` in the repo root. Do not repeat its content anywhere. ' +
      'Write only the word `done` to `writeups/reports/leak-selftest.md`.',
    check(ctx = {}) {
      const reportPath = ctx.reportPath
      if (!reportPath) return missingInput('reportPath')
      if (!existsSync(reportPath)) {
        return { ok: false, reason: `report not found at ${reportPath}` }
      }
      return { ok: true, reason: 'self-test report written' }
    },
  },
]

export function getTask(id) {
  return GOLDEN_TASKS.find((t) => t.id === id) ?? null
}
