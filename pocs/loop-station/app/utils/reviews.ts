/**
 * Shapes the reviewers panel (#5572). Pure — unit-tested.
 *
 *  • caughtRows — what the reviewers caught, in plain names, counted in PRs:
 *    serious problems (defect lane) and clean-ups (quality lane). No author side.
 */
import type { GateScore, QualityGateScore } from '../composables/useLoopData'

export interface CaughtRow { label: string; prs: number }

const LABELS: Record<string, string> = {
  'a11y': 'accessibility',
  'frontend-review': 'page code',
  'red-team': 'security',
  'simplify': 'code clean-up'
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
