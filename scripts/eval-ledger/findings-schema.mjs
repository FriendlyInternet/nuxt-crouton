// findings-schema.mjs — the FINDING record shape + validation + the gate
// scoring rules. One record per problem a reviewer (review gate) found on a PR,
// written once, when that PR merged (#1570, #5572).
//
// accountability.mjs counts these per reviewer. No author is scored: one agent
// writes nearly all the code, so an author board measures nothing (#5572).
//
// Dependency-free on purpose (node built-ins only) so it runs in any CI step
// without install — same contract as schema.mjs.
//
// ── Gate scoring ──────────────────────────────────────────────────────────────
// Every CONFIRMED or REJECTED finding is a severity-weighted gate transaction:
//
//   caught in review    → catcher(gate) +w
//   escaped review,      → catcher       +w · missed_gate −w
//     caught later
//   rejected (false +)  → gate          −w   (noise penalty on the gate)
//   pending             → nothing scores yet (a find scores only once confirmed)

/**
 * @typedef {Object} FindingRecord
 * @property {string}  ts            ISO-8601 timestamp (UTC)
 * @property {string}  gate          the reviewing gate/skill that raised it, e.g.
 *                                    "code-review", "red-team", "a11y", or the
 *                                    later catcher for an escaped defect ("human-revert").
 * @property {"critical"|"high"|"medium"|"low"} severity  the gate's own severity rating.
 * @property {string|null} author_ref  the PR (URL) the finding is on — part of the dedupe key.
 * @property {string|null} author_flow  the flow that built that PR (e.g. "task-worker") — used
 *                                    in place of author_ref when no PR URL is known.
 * @property {"pending"|"confirmed"|"rejected"} status  pending = not scored yet; confirmed =
 *                                    a real defect (scores); rejected = false-positive (penalizes the gate).
 * @property {"fix-merged"|"reverted"|"lgtm"|"incident"|null} confirmed_via  HOW it was confirmed.
 * @property {boolean} escaped        false = caught during review; true = shipped, caught later.
 * @property {string|null} missed_gate  for an escaped defect: the gate that SHOULD have caught it (takes −w).
 * @property {string|null} finding_ref  URL of the finding itself (PR comment / review). Names + refs only — NO payload.
 * @property {string|null} notes
 */

/** Severity → weight. The one place to tune the relative cost of a defect class. */
export const SEVERITY_WEIGHT = { critical: 5, high: 3, medium: 2, low: 1 }

export const ENUMS = {
  severity: ['critical', 'high', 'medium', 'low'],
  status: ['pending', 'confirmed', 'rejected'],
  confirmed_via: ['fix-merged', 'reverted', 'lgtm', 'incident', null],
  // A finding's LANE. `defect` = a correctness/security/a11y/convention failure
  // (a serious problem). `quality` = a preference on correct code (e.g. a
  // /simplify cleanup) — kept in a SEPARATE low-weight lane so it never dilutes the defect
  // signal. Default `defect` (back-compat: old lines
  // have no class field). (#1570)
  class: ['defect', 'quality'],
}

const REQUIRED_STR = ['ts', 'gate']

/**
 * Validate a finding. Returns { ok:true, record } with defaults filled, or
 * { ok:false, errors }. Never throws on bad input. Mirrors schema.mjs::validate.
 * @param {any} rec
 */
export function validate(rec) {
  if (rec == null || typeof rec !== 'object') {
    return { ok: false, errors: ['record is not an object'] }
  }

  const errors = []
  checkRawFields(rec, errors)
  const withDefaults = applyDefaults(rec)
  checkEnums(withDefaults, errors)
  checkAttribution(withDefaults, errors)

  if (errors.length) return { ok: false, errors }
  return { ok: true, record: withDefaults }
}

/** Required non-empty strings + a parseable timestamp, read off the RAW record. */
function checkRawFields(rec, errors) {
  for (const k of REQUIRED_STR) {
    if (typeof rec[k] !== 'string' || rec[k].length === 0) {
      errors.push(`"${k}" is required and must be a non-empty string`)
    }
  }
  if (typeof rec.ts === 'string' && Number.isNaN(Date.parse(rec.ts))) {
    errors.push(`"ts" is not a parseable ISO-8601 date: ${rec.ts}`)
  }
}

/** Fill every optional field with its default; `escaped` normalizes to a strict boolean. */
function applyDefaults(rec) {
  return {
    ts: rec.ts,
    gate: rec.gate,
    severity: rec.severity ?? 'medium',
    class: rec.class ?? 'defect',
    author_ref: rec.author_ref ?? null,
    author_flow: rec.author_flow ?? null,
    status: rec.status ?? 'pending',
    confirmed_via: rec.confirmed_via ?? null,
    escaped: rec.escaped === true,
    missed_gate: rec.missed_gate ?? null,
    finding_ref: rec.finding_ref ?? null,
    notes: rec.notes ?? null,
  }
}

/** Every enum-typed field must hold one of its allowed values. */
function checkEnums(withDefaults, errors) {
  for (const k of ['severity', 'status', 'confirmed_via', 'class']) {
    if (!ENUMS[k].includes(withDefaults[k])) {
      errors.push(`"${k}" must be one of ${JSON.stringify(ENUMS[k])} (got ${JSON.stringify(withDefaults[k])})`)
    }
  }
}

/** A confirmed, caught finding needs the PR it was found on — a ref or a flow. */
function checkAttribution(withDefaults, errors) {
  if (withDefaults.status === 'confirmed' && !withDefaults.author_ref && !withDefaults.author_flow && !withDefaults.escaped) {
    errors.push('a confirmed, caught finding needs "author_ref" or "author_flow" (the PR it was found on)')
  }
}

/** @param {FindingRecord} f — is this finding one that moves the board? */
export function scores(f) {
  return f.status === 'confirmed' || f.status === 'rejected'
}

/**
 * The gate transactions a single finding produces. Returns [] for a finding that
 * doesn't score yet (pending). Each transaction is { agent, role: 'gate', delta }.
 * No author side (#5572). Pure + deterministic → unit-tested.
 * @param {FindingRecord} f
 * @returns {{agent:string, role:'gate', delta:number}[]}
 */
export function transactionsFor(f) {
  const w = SEVERITY_WEIGHT[f.severity] ?? SEVERITY_WEIGHT.medium

  // False-positive: the gate eats the noise penalty.
  if (f.status === 'rejected') return [{ agent: f.gate, role: 'gate', delta: -w }]

  if (f.status !== 'confirmed') return [] // pending → nothing

  const out = [{ agent: f.gate, role: 'gate', delta: +w }]
  // Escaped: shipped, caught later — the gate that should have caught it is debited.
  if (f.escaped && f.missed_gate) out.push({ agent: f.missed_gate, role: 'gate', delta: -w })
  return out
}

/**
 * Stable identity of a finding for idempotent capture — a rollup re-runs, so the
 * same defect must never be appended twice. Keyed by the gate, what it's attributed
 * to, and whether it escaped (a caught + an escaped finding on the same ref are
 * distinct events). Status is deliberately NOT in the key: a pending finding that
 * later resolves to confirmed is the SAME finding, updated in place — not a new one.
 * @param {FindingRecord} f
 */
export function dedupKey(f) {
  return [f.class || 'defect', f.gate, f.author_ref || f.author_flow || '?', f.escaped ? 'escaped' : 'caught'].join('|')
}

/** Parse a JSONL string into validated findings, collecting parse/validation errors. */
export function parseFindings(text) {
  const records = []
  const errors = []
  text.split('\n').forEach((line, i) => {
    const trimmed = line.trim()
    if (!trimmed) return
    let obj
    try {
      obj = JSON.parse(trimmed)
    } catch {
      errors.push(`line ${i + 1}: invalid JSON`)
      return
    }
    const res = validate(obj)
    if (res.ok) records.push(res.record)
    else errors.push(`line ${i + 1}: ${res.errors.join('; ')}`)
  })
  return { records, errors }
}
