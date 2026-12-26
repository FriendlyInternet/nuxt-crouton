#!/usr/bin/env node
// pipeline-context.mjs — WS2 of epic #1685 (#1695): carry the pipeline's
// { epic, depth, epic_branch } context ON the issue, so a fresh single-use run can read it.
//
// WHY this exists. The old in-process pipeline passed `{ epic, depth, epic_branch }` to a
// child decomposer/worker via the `Agent` spawn prompt. The event-driven redesign (#1685)
// has no such channel: `decompose-on-issue-pidev.yml` labels a child and STOPS; a brand-new
// workflow run picks the child up with zero memory of the parent. So the context must live
// on the issue body itself, in a machine-readable block that BOTH the decomposer
// (`decompose-on-issue-pidev`) and the worker (`work-issue-pidev`) parse.
//
// THE FORMAT (canonical — this file is the one place it's defined, per #1695 acceptance):
//
//   <!-- pipeline: epic=1685 depth=2 epic_branch=epic/1685-single-use-pipeline -->
//
//   • An HTML comment, so it renders invisibly in the issue body.
//   • `key=value` tokens, space-separated, in a single line. Keys: epic (int), depth (int),
//     epic_branch (branch name; may contain `/` and `-`, never a space), dispatch (#1923 — the
//     trigger label this issue should be released with, e.g. `work-this`; see below).
//   • Any subset of keys may be present; absent keys parse to null.
//   • Back-compat (#1686): WS1's worker read a bare `pipeline: epic_branch=<name>` line (no
//     HTML-comment wrapper). `parsePipelineBlock` still reads that legacy shape so already-
//     labelled issues keep working; `formatPipelineBlock` always emits the wrapped form.
//
// `base=main` (#3504) means "main on purpose": the worker then ignores the GitHub parent epic.
// Absent → the worker falls back to the open parent epic's branch (scripts/epic-base.mjs).
//
// `dispatch` (#1923). When the decomposer WITHHOLDS a trigger label from a blocked child (#1750),
// the leaf-vs-split classification it already made would otherwise be thrown away — so the wave
// scheduler released everything with `delegate`, spending a whole decompose run to re-derive
// `{"leaf": true}`, and able to re-classify the child differently than its parent planned. Record
// the intended label here instead. A recognised value (see RELEASABLE) is also the ticket's yes.
// Absent → the release needs `work-this` in the ticket's history (#5805), then falls back to `delegate`.
//
// This module is PURE + unit-tested (pipeline-context.test.mjs). The workflows shell out to
// the CLI at the bottom for the values they need (e.g. `... read epic_branch < body.txt`).

import { readFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'

// Allow-list, not passthrough: the body is model-authored, and `dispatch` becomes a label that
// starts a run. Anything unrecognised falls back to `delegate` and is not a yes (#1923, #5805).
// Lives here (not wave-gate.mjs) so can-start.mjs can read it without an import cycle.
export const RELEASABLE = new Set(['work-this', 'delegate-pi', 'delegate'])

// The wrapped, canonical block: `<!-- pipeline: k=v k=v ... -->`. Tolerant of extra inner
// whitespace. The legacy fallback below matches the bare `pipeline: ...` line WS1 emitted.
const BLOCK_RE = /<!--\s*pipeline:\s*([^>]*?)\s*-->/i
const LEGACY_RE = /^[ \t]*pipeline:\s*(.+?)\s*$/im

// Keys we understand. Anything else in the block is ignored (forward-compatible).
// `step` (#3846, #5720): which listed step this ticket builds (a rolling epic's bot list, or the
// epic text's list). Set on the parsed object only when the block carries it. `step=none` reads as
// the string 'none' (an extra ticket, so it survives a rewrite); other non-numbers read as null.
const INT_KEYS = new Set(['epic', 'depth', 'step'])
const STR_KEYS = new Set(['epic_branch', 'dispatch', 'base'])

// A value that can actually be a git branch / label name. Anything else (`…`, `<slug>`, `N`) is
// a placeholder copied from documentation, and a placeholder must read as ABSENT — #2444: an
// issue that QUOTED the block as an example handed the worker `epic_branch=…`, and the finish
// step died on `git checkout -B work-N origin/…` (exit 128) after pi had done the work.
const NAME_RE = /^[A-Za-z0-9][A-Za-z0-9._/-]*$/

// Code spans and fences, where a block is being SHOWN, not set (#2444). Fences first so an
// inline backtick inside a fence doesn't split it.
const CODE_RE = /```[\s\S]*?(?:```|$)|`[^`\n]*`/g

/** The first match of `re` that is not inside a code span or fence, or null. */
function matchOutsideCode(body, re) {
  const code = [...body.matchAll(CODE_RE)].map((m) => [m.index, m.index + m[0].length])
  const g = new RegExp(re.source, re.flags.includes('g') ? re.flags : `${re.flags}g`)
  for (const m of body.matchAll(g)) {
    if (!code.some(([a, b]) => m.index >= a && m.index < b)) return m
  }
  return null
}

/**
 * PURE. The raw text of the issue's OWN `<!-- pipeline: … -->` line — the first wrapped block
 * outside a code span or fence — or null (#5731). Quoted examples in backticks are not it.
 */
export function ownPipelineLine(body) {
  const m = matchOutsideCode(String(body || ''), BLOCK_RE)
  return m ? m[0] : null
}

/** Replace one regex match (from matchOutsideCode) with `text`. */
function spliceMatch(body, m, text) {
  return body.slice(0, m.index) + text + body.slice(m.index + m[0].length)
}

/** Parse the `k=v k=v` token string into a typed object. Unknown keys are dropped. */
function parseTokens(tokenStr) {
  const out = { epic: null, depth: null, epic_branch: null, dispatch: null, base: null }
  if (!tokenStr) return out
  for (const tok of tokenStr.trim().split(/\s+/)) {
    const eq = tok.indexOf('=')
    if (eq < 1) continue
    const key = tok.slice(0, eq)
    const raw = tok.slice(eq + 1)
    if (key === 'step' && raw === 'none') {
      out.step = 'none'
    } else if (INT_KEYS.has(key)) {
      const n = Number.parseInt(raw, 10)
      out[key] = Number.isFinite(n) ? n : null
    } else if (STR_KEYS.has(key)) {
      out[key] = NAME_RE.test(raw) ? raw : null
    }
  }
  return out
}

/**
 * Read the pipeline block out of an issue body.
 * Returns `{ epic, depth, epic_branch }` (each null when absent).
 * Prefers the wrapped `<!-- pipeline: ... -->` form; falls back to the legacy bare line.
 */
export function parsePipelineBlock(body) {
  if (!body || typeof body !== 'string') return { epic: null, depth: null, epic_branch: null, dispatch: null, base: null }
  const wrapped = matchOutsideCode(body, BLOCK_RE)
  if (wrapped) return parseTokens(wrapped[1])
  const legacy = matchOutsideCode(body, LEGACY_RE)
  if (legacy) return parseTokens(legacy[1])
  return { epic: null, depth: null, epic_branch: null, dispatch: null, base: null }
}

/**
 * Render the canonical wrapped block for the given context. Only the keys with a
 * non-null/defined value are emitted, in a stable order (epic, depth, epic_branch, dispatch).
 * Returns null if nothing is worth writing (so callers can skip an empty block).
 */
export function formatPipelineBlock({ epic, depth, epic_branch, dispatch, base, step } = {}) {
  const toks = []
  if (epic !== null && epic !== undefined && `${epic}` !== '') toks.push(`epic=${epic}`)
  if (depth !== null && depth !== undefined && `${depth}` !== '') toks.push(`depth=${depth}`)
  if (step !== null && step !== undefined && `${step}` !== '') toks.push(`step=${step}`)
  if (epic_branch) toks.push(`epic_branch=${epic_branch}`)
  if (dispatch) toks.push(`dispatch=${dispatch}`)
  if (base) toks.push(`base=${base}`)
  if (toks.length === 0) return null
  return `<!-- pipeline: ${toks.join(' ')} -->`
}

/**
 * Upsert the pipeline block into an issue body, idempotently. If a block (wrapped OR legacy)
 * already exists it is REPLACED in place; otherwise the block is appended after a blank line.
 * Passing the same context twice yields byte-identical output (idempotent — #1695 acceptance).
 * If the merged context is empty, the body is returned unchanged (any existing block removed).
 */
export function writePipelineBlock(body, context = {}) {
  const base = typeof body === 'string' ? body : ''
  // Merge onto whatever is already there so a partial update (e.g. only depth) preserves the
  // other keys. `null`/`undefined` in `context` mean "not supplied → keep the base value" (never
  // "clear it") — so both the function contract (undefined) and the CLI write path (parseTokens
  // yields null for absent keys) do a true partial update instead of nulling siblings.
  const merged = { ...parsePipelineBlock(base), ...stripEmpty(context) }
  const block = formatPipelineBlock(merged)

  // Only a block OUTSIDE code is the real one; a quoted example stays untouched (#2444).
  const existing = matchOutsideCode(base, BLOCK_RE) || matchOutsideCode(base, LEGACY_RE)

  if (block === null) {
    // Nothing to write — drop any existing block so the body doesn't keep a stale one.
    if (existing) return spliceMatch(base, existing, '').replace(/\n{3,}/g, '\n\n').trimEnd()
    return base
  }
  if (existing) return spliceMatch(base, existing, block)
  const sep = base.trim() === '' ? '' : `${base.replace(/\s+$/, '')}\n\n`
  return `${sep}${block}`
}

function stripEmpty(obj) {
  const out = {}
  for (const [k, v] of Object.entries(obj)) if (v !== undefined && v !== null) out[k] = v
  return out
}

// ── CLI ──────────────────────────────────────────────────────────────────────────
// Reads an issue body from stdin (or a file arg after the command), for the workflows.
//   node scripts/pipeline-context.mjs read [<field>]   < body.txt
//     • no field → prints JSON `{ epic, depth, epic_branch, dispatch }`
//     • field    → prints just that value (empty string when absent) — for `epic_branch=$(...)`
//   node scripts/pipeline-context.mjs write epic=.. depth=.. epic_branch=.. dispatch=..  < body.txt
//     • prints the body with the block upserted
function readStdin() {
  try { return readFileSync(0, 'utf8') } catch { return '' }
}

function main(argv) {
  const [cmd, ...rest] = argv
  if (cmd === 'read') {
    const ctx = parsePipelineBlock(readStdin())
    const field = rest[0]
    if (field) {
      const v = ctx[field]
      process.stdout.write(v === null || v === undefined ? '' : String(v))
    } else {
      process.stdout.write(JSON.stringify(ctx))
    }
    return
  }
  if (cmd === 'write') {
    const ctx = parseTokens(rest.join(' '))
    process.stdout.write(writePipelineBlock(readStdin(), ctx))
    return
  }
  console.error('usage: node scripts/pipeline-context.mjs read [<field>] | write <k=v ...>   (body on stdin)')
  process.exit(2)
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  main(process.argv.slice(2))
}
