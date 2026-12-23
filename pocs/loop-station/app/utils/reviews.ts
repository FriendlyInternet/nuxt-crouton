/**
 * Shapes the two review panels (#5572). Pure — unit-tested.
 *
 *  • firstReviewView — the share of PRs approved at the first build review, per
 *    full week (#5559): the newest week as the big number, then up to 8 rows,
 *    newest first.
 *  • caughtRows — what the reviewers caught, in plain names, counted in PRs:
 *    serious problems (defect lane) and clean-ups (quality lane). No author side.
 */
import type { GateScore, QualityGateScore, WeeklyFirstReview } from '../composables/useLoopData'

export interface FirstReviewRow { week: string; from: string; reviewed: number; approved: number; pct: number | null }
export interface FirstReviewView {
  latest: { pct: number | null; reviewed: number; approved: number; from: string } | null
  rows: FirstReviewRow[]
}

const MAX_ROWS = 8
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

const pctOf = (approved: number, reviewed: number) => (reviewed ? Math.round((approved / reviewed) * 100) : null)

export function firstReviewView(weeks: WeeklyFirstReview[]): FirstReviewView {
  const rows = [...(weeks ?? [])]
    .sort((a, b) => b.from.localeCompare(a.from))
    .slice(0, MAX_ROWS)
    .map((w) => ({ week: w.week, from: w.from, reviewed: w.reviewed, approved: w.approved, pct: pctOf(w.approved, w.reviewed) }))
  const top = rows[0]
  return {
    latest: top ? { pct: top.pct, reviewed: top.reviewed, approved: top.approved, from: top.from } : null,
    rows
  }
}

/** "2026-12-14" → "week of 14 Dec" — fixed English months, UTC, so it never depends on the machine's locale. */
export function weekLabel(from: string): string {
  const d = new Date(`${from}T00:00:00Z`)
  if (Number.isNaN(d.getTime())) return `week of ${from}`
  return `week of ${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]}`
}

export interface CaughtRow { label: string; prs: number }

const LABELS: Record<string, string> = {
  'a11y': 'accessibility',
  'frontend-review': 'page code',
  'red-team': 'security'
}
const DROPPED = new Set(['human-revert', 'revert'])

const shape = (rows: { agent: string; prs: number }[]): CaughtRow[] =>
  rows
    .filter((r) => !DROPPED.has(r.agent) && r.prs > 0)
    .map((r) => ({ label: LABELS[r.agent] ?? r.agent, prs: r.prs }))
    .sort((a, b) => b.prs - a.prs || a.label.localeCompare(b.label))

export function caughtRows(gates: GateScore[], qualityGates: QualityGateScore[]): { serious: CaughtRow[]; cleanups: CaughtRow[] } {
  return {
    serious: shape((gates ?? []).map((g) => ({ agent: g.agent, prs: g.catches }))),
    cleanups: shape((qualityGates ?? []).map((g) => ({ agent: g.agent, prs: g.fixes })))
  }
}
