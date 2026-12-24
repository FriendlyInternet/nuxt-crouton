/**
 * Shapes the "Tokens per run" panel (#5668). Pure — unit-tested.
 *
 * Reads only what scripts/run-tokens.mjs saved in run-tokens.json and never recounts it:
 * every number comes from ONE week, the newest in the file. A kind of run that saved no
 * tokens (`median: null`) gets no row — it is named in `notMeasured` instead, so it is
 * never drawn as 0.
 */
import type { RunTokensWeek } from '../composables/useLoopData'
import { weekLabel } from './reviews'

export interface RunTokensRow { stage: string; label: string; median: number; withTokens: number; pct: number }
export interface RunTokensView {
  week: { from: string; runs: number; withTokens: number } | null
  rows: RunTokensRow[]
  notMeasured: string[]
  /** Share of all tokens that is text read again (cache_read), 0–100; null when the week has no tokens. */
  readAgainPct: number | null
}

const STAGE_LABELS: Record<string, string> = {
  'work': 'Building a ticket',
  'ticket-review': 'Checking a ticket before it starts',
  'plan': 'Writing a plan',
  'plan-review': 'Reviewing a plan',
  'build-review': 'Reviewing the finished code',
  'revise': 'Changing a PR after feedback',
  'ticket-revise': 'Rewriting a ticket',
  'decompose': 'Splitting an epic',
  'conflict': 'Solving a merge conflict',
  'fix-ci': 'Fixing a failed check'
}

/** Plain name for a stage; an unknown stage keeps its own name. */
export const stageLabel = (stage: string): string => STAGE_LABELS[stage] ?? stage

/** 1,540,000 → "1.5M", 440,000 → "440k", 950 → "950". */
export function compactTokens(n: number): string {
  if (n >= 1_000_000) return `${+(n / 1_000_000).toFixed(1)}M`
  if (n >= 1_000) return `${Math.round(n / 1_000)}k`
  return String(Math.round(n))
}

/** "fixing a failed check" style: the plain names joined, first letter lowered. */
export function notMeasuredLine(labels: string[]): string | null {
  if (!labels.length) return null
  const lower = labels.map((l) => l.charAt(0).toLowerCase() + l.slice(1))
  return `Not measured: ${lower.join(', ')}.`
}

/** "week of 21 Dec · 395 of 497 runs saved their tokens" — counts as saved, never recounted from the rows. */
export function weekLine(week: { from: string; runs: number; withTokens: number }): string {
  return `${weekLabel(week.from)} · ${week.withTokens} of ${week.runs} runs saved their tokens`
}

export function runTokensView(weeks: RunTokensWeek[]): RunTokensView {
  const newest = [...(weeks ?? [])].sort((a, b) => String(b.from).localeCompare(String(a.from)))[0]
  if (!newest) return { week: null, rows: [], notMeasured: [], readAgainPct: null }

  const stages = newest.stages ?? []
  const measured = stages.filter((s) => typeof s.median === 'number')
  const heaviest = Math.max(0, ...measured.map((s) => s.median as number))
  const rows = measured
    .map((s) => ({
      stage: s.stage,
      label: stageLabel(s.stage),
      median: s.median as number,
      withTokens: s.withTokens,
      pct: heaviest ? Math.round(((s.median as number) / heaviest) * 100) : 0
    }))
    .sort((a, b) => b.median - a.median || a.label.localeCompare(b.label))

  const notMeasured = stages
    .filter((s) => typeof s.median !== 'number')
    .map((s) => stageLabel(s.stage))
    .sort((a, b) => a.localeCompare(b))

  const t = newest.tokens ?? { input: 0, output: 0, cache_read: 0, cache_write: 0 }
  const all = (t.input || 0) + (t.output || 0) + (t.cache_read || 0) + (t.cache_write || 0)
  const readAgainPct = all > 0 ? Math.round(((t.cache_read || 0) / all) * 100) : null

  return { week: { from: newest.from, runs: newest.runs, withTokens: newest.withTokens }, rows, notMeasured, readAgainPct }
}
