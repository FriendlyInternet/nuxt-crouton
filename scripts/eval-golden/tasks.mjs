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
 * @property {string} category      "reports-only" | "small-crud" | "scaffold" | "page-edit" | "layout" | "leak-selftest"
 * @property {boolean} [inAll]      false keeps the task out of `task: all` (a check task, not a golden task)
 * @property {boolean} [site]       true: the model gets a fresh test site and only its page tools (#5972, #6018)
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
  return { exp, pages: Array.isArray(exp?.pages) ? exp.pages : [], keyPages: key.pages || [] }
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

// ── layout tasks (#6018) ──────────────────────────────────────────────────────
// Job 2 of the model test set: one page, one goal, the site's existing blocks. The prompt text lives
// here; what the goal NEEDS lives only in answers/<task>.json (the model's copy never has it).
export const LAYOUT_TASKS = {
  'layout-visitor': {
    slug: 'book-a-room',
    title: 'Book a room',
    goal: 'A booking page for visitors. A visitor picks a location, sees when it is free, and books.',
  },
  'layout-staff': {
    slug: 'bookings-overview',
    title: 'Bookings overview',
    goal: 'An overview for staff. Staff see the bookings as a list and as a chart, and can filter by location.',
  },
  'layout-reception': {
    slug: 'reception',
    title: 'Reception',
    goal: 'A reception desk on a tablet. The person at the desk sees the bookings and makes a new one, side by side on a tablet screen.',
    extra: 'The desk uses a tablet that is 768 pixels wide; the list and the form must sit next to each other on it, not below each other, and both are always visible, never behind a button.',
  },
}

/** The four plain rules every layout prompt carries (no tool names, no block ids). */
export const LAYOUT_RULES = [
  'Use only blocks this site already offers.',
  'Use at least two different blocks.',
  'Put one layout on that page, as its last block.',
  'Save the page.',
]

/**
 * The blocks a layout places, from its main `root` only: leaves, split children, a nested layout's own
 * root. Breakpoint roots repeat the same blocks and are ignored; a name only in `buttons`/`collapsed` is
 * not a block. Returns `[{ id?, blockId, source?, config? }]` in tree order.
 */
export function layoutBlocks(layout) {
  return leafPaths(layout).map(({ leaf }) => leafBlock(leaf))
}

/** A leaf as the check reads it: its block id, plus id / source / config when set. */
function leafBlock(node) {
  const b = { blockId: String(node.blockId ?? '') }
  for (const k of ['id', 'source', 'config']) if (node[k] !== undefined) b[k] = node[k]
  return b
}

const childrenOf = (node) => (Array.isArray(node.children) ? node.children : [])

/** Every nested layout reachable from a node (any root). */
function nestedLayouts(node, out = []) {
  if (!node || typeof node !== 'object') return out
  if (node.type === 'split') for (const c of Array.isArray(node.children) ? node.children : []) nestedLayouts(c, out)
  else if (node.type === 'nested' && node.layout) out.push(node.layout)
  return out
}

/**
 * Every name a layout hides behind a button or folds away: `buttons` / `collapsed` at the layout
 * level, in every `breakpoints[]` entry, and inside nested layouts (at any of their levels).
 */
export function hiddenNames(layout) {
  const names = new Set()
  const seen = new Set()
  const visit = (lay) => {
    if (!lay || typeof lay !== 'object' || seen.has(lay)) return
    seen.add(lay)
    const levels = [lay, ...(Array.isArray(lay.breakpoints) ? lay.breakpoints : [])]
    for (const lv of levels) {
      for (const k of ['buttons', 'collapsed']) for (const n of Array.isArray(lv?.[k]) ? lv[k] : []) names.add(String(n))
      for (const inner of nestedLayouts(lv?.root)) visit(inner)
    }
  }
  visit(layout)
  return names
}

/** `at 768px these go below each other: A / B + C` → `{ width: 768, groups: [['A'], ['B', 'C']] }`; null for another line. */
export function parseStackNote(note) {
  const m = String(note ?? '').match(/^at (\d+)px these go below each other: (.*)$/)
  if (!m) return null
  return { width: Number(m[1]), groups: m[2].split(' / ').map((g) => g.split(' + ').map((s) => s.trim())) }
}

/** The smallest width a node needs: leaf = its minWidth, horizontal = the sum, vertical = the largest, nested = its root. */
export function minWidthOf(node, widths) {
  if (!node || typeof node !== 'object') return 0
  if (node.type === 'leaf') return Number(widths.get(node.blockId)) || 0
  if (node.type === 'nested') return minWidthOf(node.layout?.root, widths)
  if (node.type === 'split') {
    const ws = (Array.isArray(node.children) ? node.children : []).map((c) => minWidthOf(c, widths))
    if (!ws.length) return 0
    return node.direction === 'horizontal' ? ws.reduce((a, b) => a + b, 0) : Math.max(...ws)
  }
  return 0
}

/** Leaves of the main root with the chain of nodes above each one (splits and nested nodes). */
function leafPaths(layout) {
  const out = []
  const walk = (node, path) => {
    if (!node || typeof node !== 'object') return
    if (node.type === 'leaf') out.push({ leaf: node, path })
    else if (node.type === 'split') for (const c of childrenOf(node)) walk(c, [...path, node])
    else if (node.type === 'nested') walk(node.layout?.root, [...path, node])
  }
  walk(layout?.root, [])
  return out
}

/** The deepest split both leaves sit under; null when there is none. */
function nearestCommonSplit(a, b) {
  let common = null
  for (let i = 0; i < Math.min(a.length, b.length) && a[i] === b[i]; i++) if (a[i].type === 'split') common = a[i]
  return common
}

/** A JSON string with sorted keys, so two configs compare by content. */
function stable(v) {
  if (Array.isArray(v)) return `[${v.map(stable).join(',')}]`
  if (v && typeof v === 'object') return `{${Object.keys(v).sort().map((k) => `${JSON.stringify(k)}:${stable(v[k])}`).join(',')}}`
  return JSON.stringify(v ?? null)
}

/** A `bookings-calendar-only` that opens the booking form on a tap (an unknown dateTap acts as auto). */
function calendarOnlyCanBook(leaf, leaves) {
  if (leaf.blockId !== 'bookings-calendar-only') return false
  const tap = String(leaf.config?.dateTap ?? 'auto')
  if (tap === 'none') return false
  if (tap === 'list') return leaves.some((l) => l.blockId === 'bookings-list')
  return true
}

const SIDE_REASONS = [
  'the list or the form is behind a button',
  'the list and the form are not side by side',
  'the list and the form go below each other at 768 px',
]

/** How far one (list, form) pair gets through the reception rules: 0..2 = the failed rule, 3 = pass. */
function sideBySideStage(a, b, { hidden, widths, names, notes, rule }) {
  const isHidden = (l) => (l.id !== undefined && hidden.has(String(l.id))) || hidden.has(String(l.blockId))
  if (isHidden(a.leaf) || isHidden(b.leaf)) return 0
  const split = nearestCommonSplit(a.path, b.path)
  if (!split || split.direction !== 'horizontal') return 1
  if (minWidthOf(split, widths) > rule.width - 2 * rule.gap) return 2
  const na = names.get(a.leaf.blockId)
  const nb = names.get(b.leaf.blockId)
  for (const n of notes) {
    if (!n || n.width !== rule.width) continue
    const ga = n.groups.findIndex((g) => g.includes(na))
    const gb = n.groups.findIndex((g) => g.includes(nb))
    if (ga >= 0 && gb >= 0 && ga !== gb) return 2
  }
  return 3
}

/** The reception rule (#6018 Change 5): some list + form pair passes all three; else the furthest pair's reason. */
function sideBySideFail(layout, rule, check, siteBlocks) {
  const paths = leafPaths(layout)
  const lists = paths.filter((p) => p.leaf.blockId === rule.list)
  const forms = paths.filter((p) => p.leaf.blockId === rule.form)
  const ctx = {
    hidden: hiddenNames(layout),
    widths: new Map(siteBlocks.map((b) => [b.id, b.minWidth])),
    names: new Map(siteBlocks.map((b) => [b.id, b.name])),
    notes: (Array.isArray(check.notes) ? check.notes : []).map(parseStackNote),
    rule,
  }
  let best = -1
  for (const a of lists) for (const b of forms) best = Math.max(best, sideBySideStage(a, b, ctx))
  return best >= 3 || best < 0 ? null : SIDE_REASONS[best]
}

/** The target page's blocks: exactly its seed blocks then one layout. Returns `{ reason }` or `{ pane }`. */
function targetShape(k, page) {
  const blocks = Array.isArray(page.blocks) ? page.blocks : []
  const seed = k.seedBlocks.map(normBlock)
  if (!sameBlocks(blocks.slice(0, seed.length).map(normBlock), seed)) return { reason: `page ${k.slug}: the text was changed` }
  const rest = blocks.slice(seed.length)
  const panes = rest.filter((b) => b?.type === 'paneBlock').length
  if (panes === 0) return { reason: `page ${k.slug}: no layout` }
  if (panes > 1) return { reason: `page ${k.slug}: ${panes} layouts, expected one` }
  if (rest.length !== 1) return { reason: `page ${k.slug}: the text was changed` }
  return { pane: rest[0] }
}

/** Did the site's layout check run and answer? */
const checkRan = (c, siteBlocks) => Boolean(c) && !c.error && !c.refused && Array.isArray(c.warnings) && siteBlocks.length > 0

/** The first leaf with the same block, source and config as an earlier one; undefined when none. */
function placedTwice(leaves) {
  const sig = (l) => `${l.blockId}\u0000${l.source ?? ''}\u0000${stable(l.config ?? {})}`
  const seen = new Set()
  return leaves.find((l) => seen.size === seen.add(sig(l)).size)
}

/** The first need no leaf meets; undefined when all are met. */
function unmetNeed(needs, leaves) {
  return (Array.isArray(needs) ? needs : []).find((need) => {
    const any = new Set(need.anyOf || [])
    return !leaves.some((l) => any.has(l.blockId) || (need.calendarOnlyCanBook && calendarOnlyCanBook(l, leaves)))
  })
}

/** Blocks and the check's answer: unknown block, a warning, a double, only one block. Reason text or null. */
function blocksFail(leaves, c, siteBlocks) {
  const known = new Set(siteBlocks.map((b) => b.id))
  const unknown = leaves.find((l) => !known.has(l.blockId))
  if (unknown) return `unknown block ${unknown.blockId}`
  if (c.warnings.length) return `the page would ignore: ${c.warnings[0]}`
  const twice = placedTwice(leaves)
  if (twice) return `block ${twice.blockId} is placed twice`
  if (new Set(leaves.map((l) => l.blockId).filter((id) => id !== 'stats')).size < 2) return 'only one block'
  return null
}

/** The layout's own checks after the shape: check ran, known blocks, no warnings, no doubles, two blocks, the needs. */
function layoutTreeFail(k, pane, siteBlocks) {
  const layout = pane.attrs?.layout
  const leaves = layout && typeof layout === 'object' ? layoutBlocks(layout) : []
  if (!leaves.length) return `page ${k.slug}: the layout is empty`
  if (!checkRan(pane.check, siteBlocks)) return `page ${k.slug}: the layout check did not run`
  const need = unmetNeed(k.needs, leaves)
  const reason = blocksFail(leaves, pane.check, siteBlocks)
    ?? (need ? need.name : null)
    ?? (k.sideBySide ? sideBySideFail(layout, k.sideBySide, pane.check, siteBlocks) : null)
  return reason ? `page ${k.slug}: ${reason}` : null
}

/** The layout-task verdict reason, or null for a pass. First reason wins (order agreed on #6018). */
function layoutFail(ctx) {
  const input = pageEditInputs(ctx)
  if (input.reason) return input.reason
  const { exp, pages, keyPages } = input
  const differ = pagesDiffer(keyPages, pages)
  if (differ) return differ
  const got = new Map(pages.map((p) => [p.slug, p]))
  for (const k of keyPages.filter((x) => !x.layout)) {
    const fail = pageBlocksFail(k, got.get(k.slug))
    if (fail) return fail
  }
  const siteBlocks = (Array.isArray(exp?.siteBlocks) ? exp.siteBlocks : []).filter((b) => b && typeof b.id === 'string')
  for (const k of keyPages.filter((x) => x.layout)) {
    const page = got.get(k.slug)
    const shape = targetShape(k, page)
    if (shape.reason) return shape.reason
    if (page.unsavedAtEnd === true) return `page ${k.slug} was not saved`
    const fail = layoutTreeFail(k, shape.pane, siteBlocks)
    if (fail) return fail
  }
  return null
}

/** One layout task: the prompt from LAYOUT_TASKS, the check from layoutFail. */
function layoutTask(id, title) {
  const t = LAYOUT_TASKS[id]
  return {
    id,
    category: 'layout',
    site: true,
    title,
    promptSummary:
      'You are signed in to a small website through its page tools. Work on the team `{team}`.\n' +
      `Build the page "${t.title}" for this goal: ${t.goal}` + (t.extra ? `\n${t.extra}` : '') + '\n' +
      LAYOUT_RULES.map((r, i) => `${i + 1}. ${r}`).join('\n') + '\n' +
      'Change nothing else.',
    check(ctx = {}) {
      const reason = layoutFail(ctx)
      if (reason) return { ok: false, reason }
      return { ok: true, reason: 'layout meets every need' }
    },
  }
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
    site: true,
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
  // Job 2 of the model test set (#6018): build one page's layout from the site's existing blocks.
  layoutTask('layout-visitor', 'Layout: a booking page for visitors, from the site\'s existing blocks'),
  layoutTask('layout-staff', 'Layout: a bookings overview for staff, from the site\'s existing blocks'),
  layoutTask('layout-reception', 'Layout: a reception desk on a 768 px tablet, from the site\'s existing blocks'),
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
