/**
 * "Tokens per run" panel shaping (#5668, cases T6–T8 from #5658).
 *   npx vitest run tests/runTokens.test.ts
 */
import { describe, it, expect } from 'vitest'
import { compactTokens, notMeasuredLine, runTokensView, stageLabel, weekLine } from '../app/utils/runTokens'
import type { RunTokensStage, RunTokensWeek } from '../app/composables/useLoopData'

// The same pure function the weekly job runs to write run-tokens.json. Plain .mjs with no type
// file, so it is loaded by path and given its signature here.
type WeeklyFn = (records: unknown[], opts: { until: string }) => RunTokensWeek[]
const RUN_TOKENS_MJS = new URL('../../../scripts/run-tokens.mjs', import.meta.url).href
const { weeklyRunTokens } = (await import(/* @vite-ignore */ RUN_TOKENS_MJS)) as { weeklyRunTokens: WeeklyFn }

const stage = (name: string, median: number | null, withTokens = 1, runs = withTokens): RunTokensStage => ({ stage: name, runs, withTokens, median })
const week = (from: string, stages: RunTokensStage[], extra: Partial<RunTokensWeek> = {}): RunTokensWeek => ({
  week: `W-${from}`,
  from,
  runs: 10,
  withTokens: 8,
  tokens: { input: 1, output: 1, cache_read: 95, cache_write: 3 },
  stages,
  ...extra
})

describe('T6 — rows, names and the empty state', () => {
  it('sorts rows heaviest first, with bars relative to the heaviest kind', () => {
    const v = runTokensView([week('2026-12-21', [stage('plan', 440_000, 85), stage('work', 1_540_000, 70), stage('decompose', 210_000, 20)])])
    expect(v.rows.map((r) => r.stage)).toEqual(['work', 'plan', 'decompose'])
    expect(v.rows.map((r) => r.label)).toEqual(['Building a ticket', 'Writing a plan', 'Splitting an epic'])
    expect(v.rows[0].pct).toBe(100)
    expect(v.rows[1].pct).toBe(29)
    expect(v.rows[1].withTokens).toBe(85)
  })

  it('formats 1,540,000 as 1.5M and 440,000 as 440k', () => {
    expect(compactTokens(1_540_000)).toBe('1.5M')
    expect(compactTokens(440_000)).toBe('440k')
    expect(compactTokens(2_000_000)).toBe('2M')
  })

  it('gives a kind with median null no row and names it in the "Not measured" line', () => {
    const v = runTokensView([week('2026-12-21', [stage('work', 1_500_000, 70), stage('fix-ci', null, 0, 4)])])
    expect(v.rows.map((r) => r.stage)).toEqual(['work'])
    expect(v.notMeasured).toEqual(['Fixing a failed check'])
    expect(notMeasuredLine(v.notMeasured)).toBe('Not measured: fixing a failed check.')
  })

  it('has no "Not measured" line when every kind saved tokens', () => {
    expect(notMeasuredLine(runTokensView([week('2026-12-21', [stage('work', 5)])]).notMeasured)).toBeNull()
  })

  it('keeps the name of an unknown stage', () => {
    expect(stageLabel('mystery-step')).toBe('mystery-step')
    const v = runTokensView([week('2026-12-21', [stage('mystery-step', 1000)])])
    expect(v.rows[0].label).toBe('mystery-step')
  })

  it('names every known stage in plain words', () => {
    expect(['work', 'ticket-review', 'plan', 'plan-review', 'build-review', 'revise', 'ticket-revise', 'decompose', 'conflict', 'fix-ci'].map(stageLabel)).toEqual([
      'Building a ticket',
      'Checking a ticket before it starts',
      'Writing a plan',
      'Reviewing a plan',
      'Reviewing the finished code',
      'Changing a PR after feedback',
      'Rewriting a ticket',
      'Splitting an epic',
      'Solving a merge conflict',
      'Fixing a failed check'
    ])
  })

  it('gives the empty state with no weeks', () => {
    expect(runTokensView([])).toEqual({ week: null, rows: [], notMeasured: [], readAgainPct: null })
  })
})

describe('T7 — the "read again" share', () => {
  it('is 95% for cache_read 95 of 100 tokens', () => {
    const v = runTokensView([week('2026-12-21', [stage('work', 100)], { tokens: { input: 2, output: 1, cache_read: 95, cache_write: 2 } })])
    expect(v.readAgainPct).toBe(95)
  })

  it('is absent when the week has no tokens at all', () => {
    const v = runTokensView([week('2026-12-21', [stage('work', null, 0)], { tokens: { input: 0, output: 0, cache_read: 0, cache_write: 0 } })])
    expect(v.readAgainPct).toBeNull()
  })
})

describe('T8 — every number comes from the newest week, as saved', () => {
  const older = week('2026-12-14', [stage('work', 9_000_000, 50), stage('fix-ci', 300_000, 3)], {
    runs: 100,
    withTokens: 99,
    tokens: { input: 50, output: 0, cache_read: 50, cache_write: 0 }
  })
  const newest = week('2026-12-21', [stage('work', 1_500_000, 70), stage('plan', 1_400_000, 85), stage('fix-ci', null, 0, 6)], {
    runs: 497,
    withTokens: 395,
    tokens: { input: 3, output: 1, cache_read: 95, cache_write: 1 }
  })

  it('reads the newest week whatever the order in the file', () => {
    for (const file of [[older, newest], [newest, older]]) {
      const v = runTokensView(file)
      expect(v.week).toEqual({ from: '2026-12-21', runs: 497, withTokens: 395 })
      expect(weekLine(v.week!)).toBe('week of 21 Dec · 395 of 497 runs saved their tokens')
      expect(v.rows.map((r) => [r.stage, r.median, r.withTokens])).toEqual([['work', 1_500_000, 70], ['plan', 1_400_000, 85]])
      expect(v.readAgainPct).toBe(95)
    }
  })

  it('never shows a row with 0 for a kind with median null and withTokens 0', () => {
    const v = runTokensView([older, newest])
    expect(v.rows.some((r) => r.median === 0 || r.withTokens === 0)).toBe(false)
    expect(v.notMeasured).toEqual(['Fixing a failed check'])
  })

  it('uses the saved withTokens and runs, not a count from the rows', () => {
    const v = runTokensView([newest])
    const fromRows = v.rows.reduce((s, r) => s + r.withTokens, 0)
    expect(fromRows).not.toBe(395)
    expect(weekLine(v.week!)).toContain('395 of 497')
  })

  it('shapes what scripts/run-tokens.mjs really writes', () => {
    const tok = (input: number, cache_read = 0) => ({ input, output: 0, cache_read, cache_write: 0 })
    const weeks = weeklyRunTokens([
      { stage: 'work', ended_at: '2026-12-15T10:00:00Z', tokens: tok(9_000_000) },
      { stage: 'work', ended_at: '2026-12-22T10:00:00Z', tokens: tok(100_000, 1_400_000) },
      { stage: 'plan', ended_at: '2026-12-22T11:00:00Z', tokens: tok(40_000, 400_000) },
      { stage: 'fix-ci', ended_at: '2026-12-23T11:00:00Z' }
    ], { until: '2026-12-29T00:00:00Z' })
    expect(weeks).toHaveLength(2)
    const v = runTokensView(weeks)
    expect(weekLine(v.week!)).toBe('week of 21 Dec · 2 of 3 runs saved their tokens')
    expect(v.rows.map((r) => [r.label, compactTokens(r.median)])).toEqual([['Building a ticket', '1.5M'], ['Writing a plan', '440k']])
    expect(notMeasuredLine(v.notMeasured)).toBe('Not measured: fixing a failed check.')
    expect(v.readAgainPct).toBe(93)
  })
})
