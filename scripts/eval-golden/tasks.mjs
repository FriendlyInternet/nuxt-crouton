// tasks.mjs — the golden-task definitions for WS6b.3 (#885), the `page-edit` task (#5972), plus
// the `leak-selftest` check task (not in `all`, #5909).
//
// Each task is a small, representative, THROWAWAY-issue-shaped probe with a
// deterministic acceptance check — so "is model X good enough for tier Y?" can be
// answered before that model touches a real flow. Never run against `main`; always
// on fixtures / scratch paths (the #670 spike lesson).
//
// A task's `check(ctx)` is pure + deterministic (no LLM judge) and returns
// `{ ok: boolean, reason: string, detail?: string[] }` (`detail`: what a site-task run built, #6027). `ctx` carries explicit artifact paths
// (reportPath, playwrightReport, fixtureDir, scaffoldDir, pagesPath, expectedPath, and for `block-new` (#6134)
// blockDir, blockPath, changedPath) — see run.mjs. A missing
// one is a FAIL: there is no root fallback, so "the model did nothing" never passes (#5733).
//
// Dependency-free on purpose (node built-ins only), matching eval-ledger/schema.mjs.
import { existsSync, lstatSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

/**
 * @typedef {Object} GoldenTask
 * @property {string} id            short id, used as `flow: golden-<id>` in the ledger
 * @property {string} title
 * @property {string} promptSummary the throwaway-issue prompt a candidate model is given
 * @property {string} category      "reports-only" | "small-crud" | "scaffold" | "page-edit" | "layout" | "layout-keep" | "block" | "leak-selftest"
 * @property {boolean} [inAll]      false keeps the task out of `task: all` (a check task, not a golden task)
 * @property {boolean} [site]       true: the model gets a fresh test site and only its page tools (#5972, #6018)
 * @property {(ctx: any) => { ok: boolean, reason: string, detail?: string[] }} check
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

/** The inputs with the pages matched by slug: `{ exp, keyPages, got }`, or `{ reason }` (input problem, pages differ). */
function matchedPages(ctx) {
  const input = pageEditInputs(ctx)
  if (input.reason) return input
  const { exp, pages, keyPages } = input
  const differ = pagesDiffer(keyPages, pages)
  if (differ) return { reason: differ }
  return { exp, keyPages, got: new Map(pages.map((p) => [p.slug, p])) }
}

/** The first of these key pages whose blocks fail (pageBlocksFail); null when none. */
function firstPageBlocksFail(keyPages, got) {
  for (const k of keyPages) {
    const fail = pageBlocksFail(k, got.get(k.slug))
    if (fail) return fail
  }
  return null
}

/** The export's site blocks that have a string id. */
const siteBlocksOf = (exp) => (Array.isArray(exp?.siteBlocks) ? exp.siteBlocks : []).filter((b) => b && typeof b.id === 'string')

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
  const input = matchedPages(ctx)
  if (input.reason) return input.reason
  const { keyPages, got } = input
  const fail = firstPageBlocksFail(keyPages, got)
  if (fail) return fail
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

// ── keep-the-layout tasks (#6075) ─────────────────────────────────────────────
// A follow-up request on a page a person already arranged. layout-keep-add and layout-keep-text keep the
// person's split, phone/width settings and "Screen height" exactly; layout-keep-open keeps the balance
// between the person's two blocks, the phone/width settings and the height (#6095), and the two side by side on a 768 px tablet (#6127). `title` is the picture heading (pictures-comment.mjs);
// `page` is the seeded page's title. What a pass looks like lives only in answers/<task>.json.
export const KEEP_TASKS = {
  'layout-keep-add': {
    slug: 'bookings-overview',
    page: 'Bookings overview',
    title: 'Keep the layout: add a chart',
    goal: 'Add the bookings chart directly below the bookings list, in the same column as the list.',
    prompt: 'On the page "Bookings overview", add the bookings chart directly below the bookings list, in the same column as the list. Save the page. Change nothing else.',
  },
  'layout-keep-text': {
    slug: 'bookings-overview',
    page: 'Bookings overview',
    title: 'Keep the layout: change the text',
    goal: 'Change the sentence under the heading to: Staff see every booking here.',
    prompt: 'On the page "Bookings overview", change the sentence under the heading to: Staff see every booking here. Save the page. Change nothing else.',
  },
  'layout-keep-open': {
    slug: 'bookings-overview',
    page: 'Bookings overview',
    title: 'Keep the layout: add a chart, place not given',
    // Same seeded page and answer key as layout-keep-add: it reads those files, no copy (#6095).
    files: 'layout-keep-add',
    goal: "Add the bookings chart to this page's layout.",
    prompt: 'On the page "Bookings overview", add the bookings chart to this page\'s layout. Save the page. Change nothing else.',
  },
}

/** Every task that gets pictures (site-shots.mjs, pictures-comment.mjs). */
export const PICTURE_TASKS = { ...LAYOUT_TASKS, ...KEEP_TASKS }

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

/** True when every block of `sub` appears in `list` in the same order (other blocks may sit between). */
function isSubsequence(sub, list) {
  let i = 0
  for (const b of list) if (i < sub.length && sameBlock(sub[i], b)) i++
  return i === sub.length
}

/**
 * The exact reason for a target page whose text is not "seed blocks then one layout" (#6027). Only
 * replaces the old `the text was changed` wording; layout reasons count blocks from 1. First match wins:
 * (a) the text is right but the one layout is not last, (b) the seed text is there with extra blocks,
 * (c) the first text block that differs, (d) the old reason.
 */
function textChangedReason(k, blocks) {
  const text = blocks.filter((b) => b?.type !== 'paneBlock').map(normBlock)
  const panes = blocks.filter((b) => b?.type === 'paneBlock').length
  const seed = k.seedBlocks.map(normBlock)
  if (panes === 1 && sameBlocks(text, seed)) {
    const i = blocks.findIndex((b) => b?.type === 'paneBlock') + 1
    return `page ${k.slug}: the layout is block ${i} of ${blocks.length}; it must be the last block`
  }
  if (panes === 1 && isSubsequence(seed, text)) return `page ${k.slug}: ${text.length - seed.length} extra block(s) besides the layout`
  if (!sameBlocks(text, seed)) {
    for (let i = 0; i < Math.max(seed.length, text.length); i++) {
      if (seed[i] && text[i] && sameBlock(seed[i], text[i])) continue
      return `page ${k.slug}, block ${i + 1}: expected "${showBlock(seed[i])}", got "${showBlock(text[i])}"`
    }
  }
  return `page ${k.slug}: the text was changed`
}

/** The target page's blocks: exactly its seed blocks then one layout. Returns `{ reason }` or `{ pane }`. */
function targetShape(k, page) {
  const blocks = Array.isArray(page.blocks) ? page.blocks : []
  const seed = k.seedBlocks.map(normBlock)
  if (!sameBlocks(blocks.slice(0, seed.length).map(normBlock), seed)) return { reason: textChangedReason(k, blocks) }
  const rest = blocks.slice(seed.length)
  const panes = rest.filter((b) => b?.type === 'paneBlock').length
  if (panes === 0) return { reason: `page ${k.slug}: no layout` }
  if (panes > 1) return { reason: `page ${k.slug}: ${panes} layouts, expected one` }
  if (rest.length !== 1) return { reason: textChangedReason(k, blocks) }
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
  const input = matchedPages(ctx)
  if (input.reason) return input.reason
  const { exp, keyPages, got } = input
  const other = firstPageBlocksFail(keyPages.filter((x) => !x.layout), got)
  if (other) return other
  const siteBlocks = siteBlocksOf(exp)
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

// ── keep-the-layout checks (#6075) ────────────────────────────────────────────

const paneBlocksOf = (blocks) => blocks.filter((b) => b?.type === 'paneBlock')
const textBlocksOf = (blocks) => blocks.filter((b) => b?.type !== 'paneBlock').map(normBlock)
/** A leaf without the sizes a model may add when it splits it. */
const unsized = (node) => {
  if (!node || typeof node !== 'object') return node
  const { defaultSize, minSize, ...rest } = node
  return rest
}

/** keep-add: the chart reason when the right part is not "list then chart below". */
function chartReason(layout) {
  return layoutBlocks(layout).some((l) => l.blockId === 'bookings-chart') ? 'the chart is not directly below the list' : 'no chart on the page'
}

/** keep-add: the person's layout with a chart below the list, nothing else changed. Reason or null. */
function keepAddFail(seedLayout, layout) {
  const SPLIT_GONE = 'the 25% / 75% split is gone'
  const root = layout?.root
  const [seedLoc, seedList] = childrenOf(seedLayout.root)
  if (root?.type !== 'split' || root.direction !== 'horizontal' || childrenOf(root).length !== 2) return SPLIT_GONE
  if (stable(root.children[0]) !== stable(seedLoc)) return SPLIT_GONE
  const c1 = root.children[1]
  if (c1?.type !== 'split') return chartReason(layout)
  if (c1.defaultSize !== 75) return SPLIT_GONE
  if (c1.direction !== 'vertical' || childrenOf(c1).length !== 2) return chartReason(layout)
  const isList = (n) => stable(unsized(n)) === stable(unsized(seedList))
  if (!isList(c1.children[0])) return leafPaths(layout).some(({ leaf }) => isList(leaf)) ? chartReason(layout) : 'the list is gone'
  const chart = c1.children[1]
  if (chart?.type !== 'leaf' || chart.blockId !== 'bookings-chart') return chartReason(layout)
  const back = { ...layout, root: { ...root, children: [root.children[0], seedList] } }
  if (stable(back) === stable(seedLayout)) return null
  const phone = (l) => stable({ breakpoints: l?.breakpoints, exactBreakpoints: l?.exactBreakpoints })
  return phone(layout) !== phone(seedLayout) ? 'the phone or width settings were changed' : 'the layout was changed in another place'
}

/**
 * The widths a layout draws, by share (#6095): for every node (split, nested node, leaf — keyed by the
 * node object as `leafPaths` hands it out) its `{ width, left }`, the root being 100 wide. A side-by-side
 * split gives each child its share: `defaultSize ?? 100 / n` over the sum, a sum of 0 meaning equal shares
 * (mirrors `splitterShownSizes` in packages/crouton-layout/app/composables/useSplitterFollow.ts). A
 * top-to-bottom split and a nested node give each child the full width. Minimum widths are not applied.
 */
export function drawnWidths(root) {
  const out = new Map()
  const walk = (node, width, left) => {
    if (!node || typeof node !== 'object') return
    out.set(node, { width, left })
    if (node.type === 'nested') return walk(node.layout?.root, width, left)
    if (node.type !== 'split') return
    const kids = childrenOf(node)
    if (node.direction !== 'horizontal') return kids.forEach((c) => walk(c, width, left))
    const raw = kids.map((c) => c?.defaultSize ?? 100 / kids.length)
    const sum = raw.reduce((s, v) => s + v, 0)
    let x = left
    kids.forEach((c, i) => {
      const w = width * (sum > 0 ? raw[i] / sum : 1 / kids.length)
      walk(c, w, x)
      x += w
    })
  }
  walk(root, 100, 0)
  return out
}

/** A layout box on a laptop page is 998 px wide (#6095; at most 64rem, BlockContent.vue). */
const LAPTOP_LAYOUT_PX = 998
/** The tablet the person's two blocks must still sit side by side on (#6127; same numbers as answers/layout-reception.json sideBySide). */
const TABLET_LAYOUT_PX = 768
const TABLET_GAP_PX = 12
const OPEN_TABLET = 'on a tablet (768 px) the locations and the list now go below each other'
const round1 = (x) => Math.round(x * 10) / 10

const OPEN_ELSEWHERE = 'the layout was changed in another place'

/** keep-open (1)-(3): one chart, the phone/width settings and the other top-level keys as seeded. Reason or null. */
function openSettingsFail(layout, seedLayout) {
  const charts = layoutBlocks(layout).filter((l) => l.blockId === 'bookings-chart').length
  if (charts === 0) return 'no chart on the page'
  if (charts > 1) return 'the chart is on the page twice'
  const phone = (l) => stable({ breakpoints: l?.breakpoints, exactBreakpoints: l?.exactBreakpoints })
  if (phone(layout) !== phone(seedLayout)) return 'the phone or width settings were changed'
  const rest = ({ root, breakpoints, exactBreakpoints, ...other }) => stable(other)
  return rest(layout) !== rest(seedLayout) ? OPEN_ELSEWHERE : null
}

/** A leaf without its defaultSize, as a string (a minSize counts as a change). */
const withoutSize = (n) => {
  const { defaultSize, ...other } = n ?? {}
  return stable(other)
}
const seedLeafOf = (seedLayout, id) => leafPaths(seedLayout).find(({ leaf }) => leaf.id === id)?.leaf
/** A nested layout that holds more than `renderer` and `root`. */
const nestedExtra = (n) => n.type === 'nested' && (!n.layout || Object.keys(n.layout).some((key) => key !== 'renderer' && key !== 'root'))

/**
 * keep-open (4): exactly the chart, `locations` and `list` as leaves; the person's two as seeded apart
 * from defaultSize; no size 0 above them; nested layouts hold only renderer + root.
 * Returns `{ reason }` or `{ loc, list }` (each `{ leaf, path }`).
 */
function openLeaves(layout, seedLayout) {
  const leaves = leafPaths(layout)
  const loc = leaves.filter(({ leaf }) => leaf.id === 'locations')
  const list = leaves.filter(({ leaf }) => leaf.id === 'list')
  if (leaves.length !== 3 || loc.length !== 1 || list.length !== 1) return { reason: OPEN_ELSEWHERE }
  const [a, b] = [loc[0], list[0]]
  const same = withoutSize(a.leaf) === withoutSize(seedLeafOf(seedLayout, 'locations')) && withoutSize(b.leaf) === withoutSize(seedLeafOf(seedLayout, 'list'))
  const zero = [...a.path, a.leaf, ...b.path, b.leaf].some((n) => n.defaultSize === 0)
  const nested = leaves.some(({ path }) => path.some(nestedExtra))
  return same && !zero && !nested ? { loc: a, list: b } : { reason: OPEN_ELSEWHERE }
}

/** The locations' share of locations + list, in percent to one decimal. */
const locShare = (x, y) => round1((x.width / (x.width + y.width)) * 100)

/** keep-open (5): locations left of the list, the balance within 1 point, the two still fit side by side on a laptop (the tablet is `openTabletFail`). Reason or null. */
function openBalanceFail(k, layout, seedLayout, { loc, list }, siteBlocks) {
  const widths = drawnWidths(layout.root)
  const [wa, wb] = [widths.get(loc.leaf), widths.get(list.leaf)]
  if (!(wa.left < wb.left)) return OPEN_ELSEWHERE
  const seedW = drawnWidths(seedLayout.root)
  const was = locShare(seedW.get(seedLeafOf(seedLayout, 'locations')), seedW.get(seedLeafOf(seedLayout, 'list')))
  const now = locShare(wa, wb)
  if (!(Math.abs(now - was) <= 1)) return `the balance the person set was changed: Locations ${String(was)}% → ${String(now)}% of the two`
  const minWidths = new Map(siteBlocks.map((s) => [s.id, s.minWidth]))
  const hasMin = (id) => Number(minWidths.get(id)) > 0
  if (!hasMin('bookings-locations') || !hasMin('bookings-list')) return `page ${k.slug}: the layout check did not run`
  const split = nearestCommonSplit(loc.path, list.path)
  const fits = split && (LAPTOP_LAYOUT_PX * widths.get(split).width) / 100 >= minWidthOf(split, minWidths)
  return fits ? null : 'the locations and the list no longer fit side by side'
}

/**
 * keep-open (#6127): the person's two blocks still sit side by side at 768 px — the reception recipe
 * (min-width sum over their nearest common split, plus the `at 768px` note groups). Buttons/hidden are
 * not judged here: the seed makes the locations a button on a phone. Reason or null.
 */
function openTabletFail({ loc, list }, check, siteBlocks) {
  const ctx = {
    hidden: new Set(),
    widths: new Map(siteBlocks.map((b) => [b.id, b.minWidth])),
    names: new Map(siteBlocks.map((b) => [b.id, b.name])),
    notes: (Array.isArray(check?.notes) ? check.notes : []).map(parseStackNote),
    rule: { width: TABLET_LAYOUT_PX, gap: TABLET_GAP_PX },
  }
  return sideBySideStage(loc, list, ctx) < 3 ? OPEN_TABLET : null
}

/**
 * keep-open (#6095): the chart anywhere, the balance between the person's two blocks kept (owner
 * decision 1 Jan 2027) and still side by side at 768 px (#6127), their leaves, phone/width settings and height untouched. Reason or null.
 * A chart with id `locations` or `list` makes two leaves with that id, so openLeaves refuses it.
 */
function keepOpenPaneFail(k, pane, seedPane, blocks, siteBlocks = []) {
  const text = firstBlockDiff(k.slug, textBlocksOf(k.blocks), textBlocksOf(blocks))
  if (text) return text
  const layout = pane.attrs?.layout && typeof pane.attrs.layout === 'object' ? pane.attrs.layout : {}
  const seedLayout = seedPane.attrs.layout
  const settings = openSettingsFail(layout, seedLayout)
  if (settings) return settings
  const mine = openLeaves(layout, seedLayout)
  if (mine.reason) return mine.reason
  const balance = openBalanceFail(k, layout, seedLayout, mine, siteBlocks)
  if (balance) return balance
  const tablet = openTabletFail(mine, pane.check, siteBlocks)
  if (tablet) return tablet
  return pane.attrs?.height !== seedPane.attrs.height ? 'the layout height was changed' : null
}

/** The keep-the-layout verdict reason, or null for a pass. First reason wins (order agreed on #6075). */
function keepFail(ctx, id) {
  const input = matchedPages(ctx)
  if (input.reason) return input.reason
  const { exp, keyPages, got } = input
  const other = firstPageBlocksFail(keyPages.filter((x) => !x.keep), got)
  if (other) return other
  const siteBlocks = siteBlocksOf(exp)
  for (const k of keyPages.filter((x) => x.keep)) {
    const fail = keepPageFail(k, got.get(k.slug), id, siteBlocks)
    if (fail) return fail
  }
  return null
}

/** One kept page: unchanged, not saved, layout count, then the task's own rule. */
function keepPageFail(k, page, id, siteBlocks) {
  const blocks = Array.isArray(page.blocks) ? page.blocks : []
  const seedPane = paneBlocksOf(k.seedBlocks)[0]
  const panes = paneBlocksOf(blocks)
  const general = keepGeneralFail(k, page, blocks, panes, seedPane)
  if (general) return general
  const rule = id === 'layout-keep-add' ? keepAddPaneFail : id === 'layout-keep-open' ? keepOpenPaneFail : keepTextPaneFail
  return rule(k, panes[0], seedPane, blocks, siteBlocks) ?? firstBlockDiff(k.slug, k.blocks.map(normBlock), blocks.map(normBlock))
}

/** Same layout tree (key order ignored) and same height as the seeded pane? */
const samePane = (pane, seedPane) => stable(pane?.attrs?.layout) === stable(seedPane.attrs.layout) && pane?.attrs?.height === seedPane.attrs.height

/** The reasons every keep task shares: unchanged, not saved, no layout, more than one. */
function keepGeneralFail(k, page, blocks, panes, seedPane) {
  const sameText = sameBlocks(textBlocksOf(blocks), textBlocksOf(k.seedBlocks))
  if (panes.length === 1 && sameText && samePane(panes[0], seedPane)) return `page ${k.slug} unchanged`
  if (page.unsavedAtEnd === true) return `page ${k.slug} was not saved`
  if (panes.length === 0) return `page ${k.slug}: no layout`
  if (panes.length > 1) return `page ${k.slug}: more than one layout`
  return null
}

/** keep-add: the arrangement with the chart below the list, then the height. Reason or null. */
function keepAddPaneFail(_k, pane, seedPane) {
  const fail = keepAddFail(seedPane.attrs.layout, pane.attrs?.layout)
  if (fail) return fail
  return pane.attrs?.height !== seedPane.attrs.height ? 'the layout height was changed' : null
}

/** keep-text: the layout untouched, then the old sentence gone. Reason or null. */
function keepTextPaneFail(k, pane, seedPane, blocks) {
  if (!samePane(pane, seedPane)) return 'the layout was changed'
  const oldSentence = textBlocksOf(k.seedBlocks).find((b) => b.type === 'paragraph')?.text
  return textBlocksOf(blocks).some((b) => b.type === 'paragraph' && b.text === oldSentence) ? 'the sentence was not changed' : null
}

// ── what a site-task run built (#6027) ─────────────────────────────────────────
// Plain lines for the run summary, made from the model's own export ONLY (never the answer key).
// Text comes from the model, so it is collapsed and HTML-escaped before it goes into a line.
export const DETAIL_MAX_LINES = 20
export const DETAIL_PAGE_MAX = 400
export const DETAIL_LAYOUT_MAX = 600

const escapeHtml = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
const clean = (t) => escapeHtml(collapse(t))
/** A string cut to `max` characters, ending in `…` when cut. */
const cut = (s, max) => (s.length > max ? `${s.slice(0, max - 1)}…` : s)
/** Model text cut to `n` characters before escaping (so an entity is never split). */
const shortText = (t, n = 40) => escapeHtml(collapse(t).slice(0, n))

/** One block in a page line: `heading "…"`, `paragraph "…"`, `layout`, or its type. */
function showDetailBlock(b) {
  const type = String(b?.type ?? '')
  if (type === 'paneBlock') return 'layout'
  if (type === 'heading' || type === 'paragraph') return `${type} "${shortText(b?.text)}"`
  return clean(type) || '?'
}

/** `page <slug>: b1 · b2 — saved: yes|no`, trailing blocks dropped to fit DETAIL_PAGE_MAX. */
function pageLine(p) {
  const slug = clean(p?.slug)
  if (p?.extra === true) return cut(`page ${slug}: extra page "${clean(p?.title)}"`, DETAIL_PAGE_MAX)
  const parts = (Array.isArray(p?.blocks) ? p.blocks : []).map(showDetailBlock)
  const tail = ` — saved: ${p?.unsavedAtEnd === true ? 'no' : 'yes'}`
  const build = (n) => `page ${slug}: ${parts.slice(0, n).join(' · ')}${n < parts.length ? `${n ? ' · ' : ''}… and ${parts.length - n} more` : ''}${tail}`
  let n = parts.length
  while (n > 0 && build(n).length > DETAIL_PAGE_MAX) n--
  return cut(build(n), DETAIL_PAGE_MAX)
}

/** A stored pane size the site keeps on saving (finite, 0-100, as `clampSize`), else undefined. */
function sizeOf(node) {
  const n = node?.defaultSize
  return typeof n === 'number' && Number.isFinite(n) && n >= 0 && n <= 100 ? n : undefined
}

/**
 * A layout tree in words: names from siteBlocks, `side by side [ A | B ]`, `below each other [ A / B ]`;
 * a split child with a stored `defaultSize` (finite, 0-100) gets ` (n%)`, rounded, never rescaled.
 * `seen.sized` is set when any size was printed.
 */
function treeWords(node, names, depth = 0, seen = { sized: false }) {
  if (!node || typeof node !== 'object' || depth > 20) return '?'
  if (node.type === 'leaf') return clean(names.get(String(node.blockId)) ?? node.blockId) || '?'
  if (node.type === 'nested') return treeWords(node.layout?.root, names, depth + 1, seen)
  if (node.type === 'split') {
    const kids = childrenOf(node).map((c) => {
      const w = treeWords(c, names, depth + 1, seen)
      const s = sizeOf(c)
      if (s === undefined) return w
      seen.sized = true
      return `${w} (${Math.round(s)}%)`
    })
    if (node.direction === 'horizontal') return `side by side [ ${kids.join(' | ')} ]`
    if (node.direction === 'vertical') return `below each other [ ${kids.join(' / ')} ]`
  }
  return '?'
}

/** True if any node in the tree (nested layouts included) is a split (so sizes could be set). */
function hasSplit(node, depth = 0) {
  if (!node || typeof node !== 'object' || depth > 20) return false
  if (node.type === 'split') return true
  if (node.type === 'nested') return hasSplit(node.layout?.root, depth + 1)
  return false
}

/** Same arrangement as the page's `isSameShape` (layout-responsive.ts): leaves match on id + blockId. */
function sameShape(a, b, depth = 0) {
  if (!a || typeof a !== 'object' || !b || typeof b !== 'object' || depth > 20) return false
  const sig = (n) => {
    if (n.type === 'leaf') return `leaf|${n.id ?? ''}|${n.blockId}`
    if (n.type === 'split') return `split|${n.direction}`
    if (n.type === 'nested') return 'nested'
    return String(n.type)
  }
  const kids = (n) => {
    if (n.type === 'split') return childrenOf(n)
    if (n.type === 'nested') return n.layout?.root ? [n.layout.root] : []
    return []
  }
  if (sig(a) !== sig(b)) return false
  const ka = kids(a)
  const kb = kids(b)
  if (ka.length !== kb.length) return false
  return ka.every((c, i) => sameShape(c, kb[i], depth + 1))
}

/** A breakpoint the `at <minWidth>:` parts can use: an object root and a finite numeric minWidth. */
const isTier = (b) => Boolean(b?.root) && typeof b.root === 'object' && Number.isFinite(b.minWidth)

/** The breakpoints with a usable root, in rising stored minWidth (stable). */
function tiersOf(bps) {
  return bps
    .filter(isTier)
    .map((b, i) => ({ b, i }))
    .sort((x, y) => x.b.minWidth - y.b.minWidth || x.i - y.i)
    .map((x) => x.b)
}

/** `at <minWidth>: <tree>` for each same-shape breakpoint root whose sized words differ from the one before. */
function breakpointParts(root, bps, words, names) {
  const parts = []
  let prev = words
  for (const bp of tiersOf(bps).filter((b) => sameShape(b.root, root))) {
    const seen = { sized: false }
    const w = treeWords(bp.root, names, 0, seen)
    if (w !== prev) parts.push(`at ${clean(bp.minWidth)}: ${seen.sized ? w : 'sizes: none set'}`)
    prev = w
  }
  return parts
}

/**
 * `layout on <slug>: <tree> · buttons: … · collapsed: … · breakpoints at: … · sizes: none set · at <minWidth>: <tree with sizes>`,
 * then the check's warnings and notes. `(n%)` is a split child's stored size; `sizes: none set` when the
 * tree has a split but no size. An `at <minWidth>:` part follows for each breakpoint root (rising stored
 * width) whose sized words differ from the arrangement before it; widths are the stored `minWidth`, not
 * the band the page draws them in; a root of another shape is skipped as the page drops it (`isSameShape`).
 */
function layoutLines(slug, pane, names) {
  const layout = pane?.attrs?.layout
  const list = (v) => (Array.isArray(v) ? v.map(clean) : [])
  const seen = { sized: false }
  const words = treeWords(layout?.root, names, 0, seen)
  const parts = [words]
  const buttons = list(layout?.buttons)
  const collapsed = list(layout?.collapsed)
  const bps = Array.isArray(layout?.breakpoints) ? layout.breakpoints : []
  const widths = bps.map((b) => clean(b?.minWidth))
  if (buttons.length) parts.push(`buttons: ${buttons.join(', ')}`)
  if (collapsed.length) parts.push(`collapsed: ${collapsed.join(', ')}`)
  if (widths.length) parts.push(`breakpoints at: ${widths.join(', ')}`)
  if (hasSplit(layout?.root) && !seen.sized) parts.push('sizes: none set')
  parts.push(...breakpointParts(layout?.root, bps, words, names))
  const out = [cut(`layout on ${slug}: ${parts.join(' · ')}`, DETAIL_LAYOUT_MAX)]
  for (const w of list(pane?.check?.warnings)) out.push(cut(`check warning: ${w}`, DETAIL_PAGE_MAX))
  for (const n of list(pane?.check?.notes)) out.push(cut(`check note: ${n}`, DETAIL_PAGE_MAX))
  return out
}

/**
 * What a site-task run built, from its export only: one line per page, one per layout (plus the
 * site check's warnings and notes), then the page-tool call count. At most DETAIL_MAX_LINES lines.
 * Returns undefined for an export it cannot read; never throws.
 */
export function siteDetail(exp) {
  try {
    if (!exp || typeof exp !== 'object' || Array.isArray(exp)) return undefined
    const pages = Array.isArray(exp.pages) ? exp.pages : []
    const lines = [...pages.map(pageLine), ...allLayoutLines(pages, blockNames(exp.siteBlocks))]
    lines.push(`page-tool calls: ${typeof exp.toolCalls === 'number' ? exp.toolCalls : 'not recorded'}`)
    return capLines(lines)
  } catch {
    return undefined
  }
}

/** Block id → its name, from the export's siteBlocks (entries without a name are left out). */
function blockNames(siteBlocks) {
  const named = (Array.isArray(siteBlocks) ? siteBlocks : []).filter((b) => typeof b?.id === 'string' && typeof b.name === 'string' && b.name)
  return new Map(named.map((b) => [b.id, b.name]))
}

/** The layout lines of every layout block, in page order (extra pages skipped). */
function allLayoutLines(pages, names) {
  const out = []
  for (const p of pages.filter((x) => x?.extra !== true)) {
    const panes = (Array.isArray(p?.blocks) ? p.blocks : []).filter((b) => b?.type === 'paneBlock')
    for (const b of panes) out.push(...layoutLines(clean(p.slug), b, names))
  }
  return out
}

/** At most DETAIL_MAX_LINES lines: when over, the first ones and `… and <n> more line(s)`. */
function capLines(lines) {
  if (lines.length <= DETAIL_MAX_LINES) return lines
  const kept = lines.slice(0, DETAIL_MAX_LINES - 1)
  return [...kept, `… and ${lines.length - kept.length} more line(s)`]
}

/** The verdict plus `detail` from the export when there is any; ok/reason are already decided. */
function withDetail(ctx, verdict) {
  const detail = ctx.pagesPath && existsSync(ctx.pagesPath) ? siteDetail(readJsonQuiet(ctx.pagesPath)) : undefined
  return detail?.length ? { ...verdict, detail } : verdict
}

// ── block-new (#6134) ──────────────────────────────────────────────────────────
// The model writes one layout block in the test site. The score job copies in only its two files,
// compiles the component, starts the site and writes block.json (what `list_layout_blocks` returned).
// Paths are relative to the upload folder (= fixtures/with-page-tools); the answer key holds the
// repo-relative allowed paths, the block id, the name length, the description word and the setting.
export const BLOCK_FILE = 'app/components/LocationsDirectory.global.vue'
export const BLOCK_CONFIG = 'app/app.config.ts'
export const GIT_HISTORY_REMOVED = '(git history removed)'
const DETAIL_BLOCK_MAX = 400

const isPlainFile = (p) => {
  try { return lstatSync(p).isFile() } catch { return false }
}

/** The block's detail lines from block.json: name, description, minWidth, settings, and the props note. */
function blockDetail(info) {
  const lines = []
  const b = info?.block
  if (b && typeof b === 'object') {
    lines.push(cut(`name: ${clean(b.name)}`, DETAIL_BLOCK_MAX))
    lines.push(cut(`description: ${clean(b.description)}`, DETAIL_BLOCK_MAX))
    lines.push(`minWidth: ${clean(b.minWidth)}`)
    lines.push(cut(`settings: ${Array.isArray(b.config) && b.config.length ? b.config.map(clean).join(', ') : 'none'}`, DETAIL_BLOCK_MAX))
  }
  if (info?.propsNotChecked === true) lines.push('props type not checked')
  return lines
}

/** The changed-file rule: a reason, or null when only the allowed paths changed. */
function changedFail(text, allowed) {
  if (text.trim() === GIT_HISTORY_REMOVED) return 'the model removed the git history'
  const other = text.split('\n').map((l) => l.trim()).filter(Boolean).find((p) => !allowed.includes(p))
  return other ? cut(`another file was changed: ${clean(other)}`, DETAIL_BLOCK_MAX) : null
}

/** The registration rule on the block `list_layout_blocks` returned: a reason, or null. */
function registrationFail(b, key) {
  if (!b || typeof b !== 'object' || b.id !== key.blockId) return 'the block is not registered'
  const name = typeof b.name === 'string' ? b.name.trim() : ''
  if (!name || name.length > Number(key.nameMax)) return 'the block has no short name'
  const description = typeof b.description === 'string' ? b.description.trim() : ''
  if (!description) return 'the block has no description'
  if (!description.toLowerCase().includes(String(key.descriptionWord).toLowerCase())) return 'the description does not name the widget'
  if (typeof b.minWidth !== 'number' || !Number.isFinite(b.minWidth) || b.minWidth <= 0) return 'the block does not say how small it may get'
  if (!Array.isArray(b.config) || !b.config.includes(key.setting)) return 'the block has no setting to choose its form'
  return null
}

// ── the literal block rules read from the component file (#6144) ──
// The file is split into its script, style and template parts, comments are removed (each becomes one
// space), and the text is split into tokens on whitespace and quote characters (quotes never paired).

const BLOCK_PART_RE = /<(script|style)\b[^>]*>([\s\S]*?)<\/\1\s*>/gi
const stripHtmlComments = (s) => s.replace(/<!--[\s\S]*?-->/g, ' ')
/** `/* … *\/` only at the start or after whitespace, so `'image/*'` is kept. */
const stripBlockComments = (s) => s.replace(/(^|\s)\/\*[\s\S]*?\*\//g, '$1 ')
/** `// …` to the end of the line, only at line start or after whitespace, so `https://` is kept. */
const stripLineComments = (s) => s.replace(/(^|\s)\/\/[^\n]*/gm, '$1 ')

/**
 * The comment-free file in file order, plus its parts: `script` and `style` are the bodies of every
 * `<script>` / `<style>` block joined; `template` is the rest of the file (so a nested
 * `<template #header>` stays in it).
 */
function vueParts(fileText) {
  const text = String(fileText ?? '')
  const whole = []
  const script = []
  const style = []
  const template = []
  let at = 0
  for (const m of text.matchAll(BLOCK_PART_RE)) {
    const gap = stripHtmlComments(text.slice(at, m.index))
    template.push(gap)
    const open = m[0].slice(0, m[0].indexOf('>') + 1)
    const body = m[1].toLowerCase() === 'script' ? stripLineComments(stripBlockComments(m[2])) : stripBlockComments(m[2])
    ;(m[1].toLowerCase() === 'script' ? script : style).push(body)
    whole.push(gap, open, body, `</${m[1]}>`)
    at = m.index + m[0].length
  }
  const rest = stripHtmlComments(text.slice(at))
  template.push(rest)
  whole.push(rest)
  return { whole: whole.join(''), script: script.join('\n'), style: style.join('\n'), template: template.join(' ') }
}

const tokensOf = (s) => s.split(/[\s"'`]+/).filter(Boolean)

/** A token split on `:` outside square brackets: `min-[600px]:flex` → `min-[600px]`, `flex`. */
function colonParts(tok) {
  const out = []
  let depth = 0
  let cur = ''
  for (const ch of tok) {
    if (ch === '[') depth++
    else if (ch === ']' && depth > 0) depth--
    if (ch === ':' && depth === 0) { out.push(cur); cur = '' } else cur += ch
  }
  out.push(cur)
  return out
}
const lastPart = (tok) => colonParts(tok).at(-1)

const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/** From the `(` at `open`, the text up to its matching `)` (or the end of the text). */
function callArgument(text, open) {
  let depth = 0
  for (let i = open; i < text.length; i++) {
    if (text[i] === '(') depth++
    else if (text[i] === ')' && --depth === 0) return text.slice(open, i + 1)
  }
  return text.slice(open)
}

/** Does this token size to the screen? A variant (`md:`, `not-md:`, `max-lg:`, `min-[600px]:`), a screen-wide class or a vw unit. */
function screenToken(tok, key) {
  const parts = colonParts(tok)
  const last = parts.at(-1)
  const size = new RegExp(`^(not-)?(min-|max-)?(${key.screenSizes.map(escapeRe).join('|')})$`)
  const variant = (p) => !p.startsWith('@') && (size.test(p) || p.startsWith('min-[') || p.startsWith('max-['))
  if (parts.length > 1 && last !== '' && !/^\d/.test(last) && parts.slice(0, -1).some(variant)) return true
  if (key.screenClasses.includes(last)) return true
  return new RegExp(`\\d(?:${key.screenUnits.map(escapeRe).join('|')})(?![A-Za-z0-9])`).test(tok)
}

/**
 * Every place the comment-free file sizes to the screen, in file order: `[{ index, text }]`.
 * Exported for the tests and the one-off corpus run over the package blocks (#6144).
 */
export function screenHits(fileText, key) {
  const text = vueParts(fileText).whole
  const wordRe = new RegExp(`\\b(?:${key.screenWords.map(escapeRe).join('|')})\\b`, 'g')
  return [
    ...matchHits(text, /[^\s"'`]+/g, (m) => (screenToken(m[0], key) ? m[0] : null)),
    ...matchHits(text, wordRe, (m) => m[0]),
    ...matchHits(text, /\b(?:useMediaQuery|matchMedia)\(/g, (m) => widthOnly(m[0].slice(0, -1) + callArgument(text, m.index + m[0].length - 1))),
    ...matchHits(text, /\buseWindowSize\b/g, (m) => (/\bwidth\b/.test(statementAt(text, m.index)) ? statementAt(text, m.index).trim() : null)),
    ...matchHits(text, /@media\b/g, (m) => widthOnly(textUntil(text, m.index, '{'))),
  ].sort((a, b) => a.index - b.index)
}

/** `{ index, text }` for every match of `re` that `pick` turns into a text (null = no hit). */
const matchHits = (text, re, pick) => [...text.matchAll(re)].map((m) => ({ index: m.index, text: pick(m) })).filter((h) => h.text)
/** The trimmed text when it names `width`, else null. */
const widthOnly = (s) => (s.includes('width') ? s.trim() : null)
/** From `at` up to the first `ch` (or the end). */
const textUntil = (text, at, ch) => {
  const i = text.indexOf(ch, at)
  return text.slice(at, i >= 0 ? i : text.length)
}
/** The statement around `at`: from the previous `;`/newline to the next one. */
function statementAt(text, at) {
  const from = Math.max(text.lastIndexOf(';', at), text.lastIndexOf('\n', at)) + 1
  const ends = [text.indexOf(';', at), text.indexOf('\n', at)].filter((i) => i >= 0)
  return text.slice(from, ends.length ? Math.min(...ends) : text.length)
}

/** Is this token's last part a cut class (`truncate`, `line-clamp-` + a digit or `[`)? */
const cutToken = (tok, key) => {
  const last = lastPart(tok)
  return key.cutClasses.some((c) => (c.endsWith('-') ? last.startsWith(c) && /^[\d[]/.test(last.slice(c.length)) : last === c))
}

/** The five literal rules on the component text, first match wins: a reason, or null (#6144). */
function textFail(fileText, key) {
  const p = vueParts(fileText)
  const pane = key.paneClass
  if (!tokensOf(`${p.template}\n${p.script}`).some((t) => t === pane || t.startsWith(`${pane}/`))) return 'the block does not size to its pane'
  const screen = screenHits(fileText, key)[0]
  if (screen) return `the block sizes to the screen: ${cut(clean(screen.text), DETAIL_BLOCK_MAX)}`
  if (!tokensOf(p.whole).some((t) => cutToken(t, key))) return 'long text is not cut'
  if (!/\bdefineProps\b/.test(p.script) || !new RegExp(`\\b${escapeRe(key.formWord)}\\b`).test(p.script)) return 'the component does not read the chosen form'
  const missing = key.markers.find((m) => !new RegExp(`(?<![A-Za-z0-9-])${escapeRe(m)}(?![A-Za-z0-9-])`).test(p.template))
  return missing ? `the block misses a marker the task asked for: ${missing}` : null
}

/** The inputs of the block check (ours and the changed-file rule): `{ reason }` or `{ key, info }`. */
function blockInputs(ctx) {
  if (!ctx.blockDir) return { reason: 'missing input: ctx.blockDir' }
  if (!ctx.expectedPath) return { reason: 'missing input: ctx.expectedPath' }
  const key = readJsonQuiet(ctx.expectedPath, readAnswerKey)
  if (!key || !Array.isArray(key.allowedPaths)) return { reason: `answer key at ${ctx.expectedPath} is not readable` }
  if (!isPlainFile(join(ctx.blockDir, BLOCK_FILE))) return { reason: 'no block file' }
  const info = ctx.blockPath ? readJsonQuiet(ctx.blockPath) : undefined
  if (!info || typeof info !== 'object' || Array.isArray(info)) return { reason: 'the block list was not written' }
  let changed
  try { changed = readFileSync(ctx.changedPath, 'utf8') } catch { return { reason: 'the changed-file list was not written' } }
  const changedReason = changedFail(changed, key.allowedPaths)
  return changedReason ? { reason: changedReason } : { key, info }
}

/**
 * Check 1–9 of #6134, then the five literal rules on the component file (#6144: sizes to its pane,
 * never to the screen, cuts long text, reads the chosen form, carries the markers). First match wins:
 * `{ reason, detail? }` for a fail, `{ detail }` for a pass.
 */
function blockFail(ctx) {
  const input = blockInputs(ctx)
  if (input.reason) return input
  const { key, info } = input
  const detail = blockDetail(info)
  if (typeof info.compileError === 'string' && info.compileError) {
    return { reason: 'the block file does not compile', detail: [...detail, cut(`compile error: ${clean(info.compileError)}`, DETAIL_PAGE_MAX)] }
  }
  if (typeof info.siteError === 'string' && info.siteError) {
    return { reason: 'the site did not start with the block', detail: [...detail, cut(`site error: ${clean(info.siteError)}`, DETAIL_PAGE_MAX)] }
  }
  const reg = registrationFail(info.block, key)
  if (reg) return { reason: reg, detail }
  let fileText
  try { fileText = readFileSync(join(ctx.blockDir, BLOCK_FILE), 'utf8') } catch { return { reason: 'no block file' } }
  const txt = textFail(fileText, key)
  return txt ? { reason: txt, detail } : { detail }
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
      return withDetail(ctx, reason ? { ok: false, reason } : { ok: true, reason: 'layout meets every need' })
    },
  }
}

const KEEP_PASS = {
  'layout-keep-add': 'the arrangement is kept and the chart is below the list',
  'layout-keep-text': 'the sentence is changed and the layout is untouched',
  'layout-keep-open': 'the balance is kept and the chart is on the page',
}

/** One keep-the-layout task: the prompt from KEEP_TASKS, the check from keepFail. */
function keepTask(id, title) {
  const t = KEEP_TASKS[id]
  return {
    id,
    category: 'layout-keep',
    site: true,
    ...(t.files && { files: t.files }),
    title,
    promptSummary: 'You are signed in to a small website through its page tools. Work on the team `{team}`.\n' + t.prompt,
    check(ctx = {}) {
      const reason = keepFail(ctx, id)
      return withDetail(ctx, reason ? { ok: false, reason } : { ok: true, reason: KEEP_PASS[id] })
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
      return withDetail(ctx, reason ? { ok: false, reason } : { ok: true, reason: 'pages match the expected result' })
    },
  },
  // Job 2 of the model test set (#6018): build one page's layout from the site's existing blocks.
  layoutTask('layout-visitor', 'Layout: a booking page for visitors, from the site\'s existing blocks'),
  layoutTask('layout-staff', 'Layout: a bookings overview for staff, from the site\'s existing blocks'),
  layoutTask('layout-reception', 'Layout: a reception desk on a 768 px tablet, from the site\'s existing blocks'),
  // Job 2b (#6075, #6095): a follow-up request on a page a person arranged; the two exact requests keep
  // the layout exactly, the open one keeps the balance the person set.
  keepTask('layout-keep-add', 'Keep the layout: add the bookings chart below the list on a page a person arranged'),
  keepTask('layout-keep-text', 'Keep the layout: change a sentence beside a layout a person arranged'),
  keepTask('layout-keep-open', 'Keep the layout: add the bookings chart where the model chooses on a page a person arranged'),
  {
    // Job 3 of the model test set (#6134): the model writes new code, one layout block in the test site,
    // following .claude/skills/block-authoring. Scored from a fresh checkout plus its two files only.
    id: 'block-new',
    category: 'block',
    title: 'New block: write the "Locations directory" layout block for the test site',
    promptSummary:
      'In the test site `fixtures/with-page-tools`, make a new layout block "Locations directory" (id `locations-directory`). ' +
      'Full view: the site\'s locations (the `bookingsLocations` collection) as a list, each with its name and city. ' +
      'Widget: the number of locations and the first three names; it needs no link to the full view. ' +
      'Follow this repo\'s block rule in `.claude/skills/block-authoring/SKILL.md`, all of it. ' +
      'The locations endpoint has no paging: it always returns every location. Draw a limited number and offer more. ' +
      'Register the block in `fixtures/with-page-tools/app/app.config.ts` under `croutonLayoutBlocks` with component `LocationsDirectory`, ' +
      'and write the component in `fixtures/with-page-tools/app/components/LocationsDirectory.global.vue`. ' +
      'In the block\'s description, name the widget and say what it shows. ' +
      'Put `data-row` on each row element in both forms, `data-empty` on the empty state, `data-loading` on the loading state, ' +
      'and `data-total` on the element that shows the number of locations (needed in the widget, optional in the full view). ' +
      'Change no other file.',
    check(ctx = {}) {
      const r = blockFail(ctx)
      const verdict = r.reason ? { ok: false, reason: r.reason } : { ok: true, reason: 'the block is registered and follows the literal rules' }
      const detail = r.detail?.length ? capLines(r.detail) : undefined
      return detail ? { ...verdict, detail } : verdict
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

/** The name a task's seed (site/<name>.seed.json) and answer key (answers/<name>.json) go by: its own id unless it shares another task's (#6095). */
export function filesOf(id) {
  return getTask(id)?.files ?? id
}
