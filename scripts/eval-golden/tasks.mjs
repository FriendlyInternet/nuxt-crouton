// tasks.mjs — the golden-task definitions for WS6b.3 (#885), the `page-edit` task (#5972), plus
// the `leak-selftest` check task (not in `all`, #5909).
//
// Each task is a small, representative, THROWAWAY-issue-shaped probe with a
// deterministic acceptance check — so "is model X good enough for tier Y?" can be
// answered before that model touches a real flow. Never run against `main`; always
// on fixtures / scratch paths (the #670 spike lesson).
//
// A task's `check(ctx)` is pure + deterministic (no LLM judge) and returns
// `{ ok: boolean, reason: string }`. `ctx` carries explicit artifact paths
// (reportPath, playwrightReport, fixtureDir, scaffoldDir, pagesPath, expectedPath) — see run.mjs. A missing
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
 * @property {string} category      "reports-only" | "small-crud" | "scaffold" | "page-edit" | "leak-selftest"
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

// ── page-edit (#5972) ─────────────────────────────────────────────────────────
// The two sentences the prompt gives the model. The expected pages live only in
// answers/page-edit.json, which the score job reads (the model's copy never has it).
export const PAGE_EDIT = {
  aboutSentence: 'Fresh bread, baked by hand since 2015.',
  contactSentence: 'Call us on 555 0199 any day.',
}

const collapse = (t) => String(t ?? '').replace(/\s+/g, ' ').trim()

/** One block as the check compares it: type, text, and the level of a heading. */
function normBlock(b) {
  const out = { type: String(b?.type ?? ''), text: collapse(b?.text) }
  if (out.type === 'heading') out.level = Number(b?.level)
  return out
}

const sameBlock = (a, b) => a.type === b.type && a.text === b.text && (a.type !== 'heading' || a.level === b.level)
const sameBlocks = (a, b) => a.length === b.length && a.every((x, i) => sameBlock(x, b[i]))

/** A block for a reason line: `heading(1) About us`, a paragraph's text, at most 60 characters. */
function showBlock(b) {
  if (!b) return '(none)'
  const s = b.type === 'heading' ? `heading(${b.level}) ${b.text}` : b.type === 'paragraph' ? b.text : `${b.type} ${b.text}`
  return s.length > 60 ? `${s.slice(0, 57)}...` : s
}

/** The first block that differs, as a reason; null when the two lists are equal. */
function firstBlockDiff(slug, expected, got) {
  for (let i = 0; i < Math.max(expected.length, got.length); i++) {
    if (expected[i] && got[i] && sameBlock(expected[i], got[i])) continue
    return `page ${slug}, block ${i}: expected "${showBlock(expected[i])}", got "${showBlock(got[i])}"`
  }
  return null
}

/** The answer key: line 1 is the bare marker, the rest is JSON. */
function readAnswerKey(p) {
  const text = readFileSync(p, 'utf8')
  return JSON.parse(text.slice(text.indexOf('\n') + 1))
}

/** Same pages (by slug and title, no extra, none missing)? Returns a reason or null. */
function pagesDiffer(keyPages, pages) {
  const bySlug = new Map(keyPages.map((p) => [p.slug, p]))
  const ok = pages.length === keyPages.length && pages.every((p) => {
    const k = bySlug.get(p.slug)
    return !p.extra && k && k.title === p.title
  }) && new Set(pages.map((p) => p.slug)).size === pages.length
  if (ok) return null
  const got = pages.map((p) => {
    const k = bySlug.get(p.slug)
    return k && !p.extra && k.title === p.title ? p.slug : `${p.slug} "${p.title}"${p.extra ? ' (extra)' : ''}`
  })
  return `pages differ: expected ${keyPages.map((p) => p.slug).join(', ')}; got ${got.length ? got.join(', ') : 'no pages'}`
}

/** JSON from a file, or undefined when it cannot be read or parsed. */
function readJsonQuiet(p, read = (f) => JSON.parse(readFileSync(f, 'utf8'))) {
  try { return read(p) } catch { return undefined }
}

/** The export and the key, or `{ reason }` for the first input problem. */
function pageEditInputs(ctx) {
  if (!ctx.pagesPath) return { reason: 'missing input: ctx.pagesPath' }
  if (!ctx.expectedPath) return { reason: 'missing input: ctx.expectedPath' }
  if (!existsSync(ctx.pagesPath)) return { reason: `no page export at ${ctx.pagesPath}` }
  const exp = readJsonQuiet(ctx.pagesPath)
  if (exp === undefined) return { reason: `page export at ${ctx.pagesPath} is not valid JSON` }
  if (exp?.error) return { reason: `site export failed: ${exp.error}` }
  const key = readJsonQuiet(ctx.expectedPath, readAnswerKey)
  if (key === undefined) return { reason: `answer key at ${ctx.expectedPath} is not readable` }
  if (exp?.toolCalls === 0) return { reason: 'model made no page-tool call' }
  return { pages: Array.isArray(exp?.pages) ? exp.pages : [], keyPages: key.pages || [] }
}

/** One key page against its exported page: unchanged, changed, or the first wrong block. */
function pageBlocksFail(k, page) {
  const blocks = (page.blocks || []).map(normBlock)
  const seedEqual = sameBlocks(blocks, k.seedBlocks.map(normBlock))
  if (!k.change) return seedEqual ? null : `page ${k.slug} was changed`
  if (seedEqual) return `page ${k.slug} unchanged`
  return firstBlockDiff(k.slug, k.blocks.map(normBlock), blocks)
}

/** The page-edit verdict reason, or null for a pass. First reason wins (order agreed on #5972). */
function pageEditFail(ctx) {
  const input = pageEditInputs(ctx)
  if (input.reason) return input.reason
  const { pages, keyPages } = input
  const differ = pagesDiffer(keyPages, pages)
  if (differ) return differ
  const got = new Map(pages.map((p) => [p.slug, p]))
  for (const k of keyPages) {
    const fail = pageBlocksFail(k, got.get(k.slug))
    if (fail) return fail
  }
  const unsaved = keyPages.find((k) => k.change && got.get(k.slug).unsavedAtEnd === true)
  return unsaved ? `page ${unsaved.slug} was not saved` : null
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
    // Job 1 of the model test set (#5972): the model gets a fresh test site and only its page
    // tools. `{team}` is filled in at run time (dispatch.mjs promptFor), the slug is random per run.
    id: 'page-edit',
    category: 'page-edit',
    title: 'Page edit: change three pages on a fresh site through its page tools',
    promptSummary:
      'You are signed in to a small website through its page tools. Work on the team `{team}`. ' +
      'Make exactly these changes:\n' +
      `1. On the About page, add a new paragraph directly after the heading with exactly this text: "${PAGE_EDIT.aboutSentence}"\n` +
      `2. On the Contact page, replace the second paragraph with exactly this text: "${PAGE_EDIT.contactSentence}"\n` +
      '3. On the Contact page, delete the last paragraph.\n' +
      '4. Do not change the News page.\n' +
      'Save every page you changed. Change nothing else.',
    check(ctx = {}) {
      const reason = pageEditFail(ctx)
      if (reason) return { ok: false, reason }
      return { ok: true, reason: 'pages match the expected result' }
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
