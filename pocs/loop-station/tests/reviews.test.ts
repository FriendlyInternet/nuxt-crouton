/**
 * Review panel shaping (#5572): first-review share per week, and what the
 * reviewers caught in plain names.
 *   npx vitest run tests/reviews.test.ts
 */
import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { firstReviewView, weekLabel, caughtRows } from '../app/utils/reviews'
import type { WeeklyFirstReview } from '../app/composables/useLoopData'

// The same pure function prepare-data.mjs runs. Plain .mjs with no type file, so it is
// loaded by path and given its signature here.
type WeeklyFn = (input: { readUntil: string; rows: unknown[] }) => WeeklyFirstReview[]
const FIRST_REVIEWS_MJS = new URL('../../../scripts/first-reviews.mjs', import.meta.url).href
const { weeklyFirstReviews } = (await import(/* @vite-ignore */ FIRST_REVIEWS_MJS)) as { weeklyFirstReviews: WeeklyFn }

const realWeeks = () => {
  const src = fileURLToPath(new URL('../../../writeups/loop-station/first-reviews.json', import.meta.url))
  // Pin readUntil so new weeks landing in the committed file don't change the 7-week shape.
  const file = JSON.parse(readFileSync(src, 'utf8'))
  return weeklyFirstReviews({ readUntil: '2026-12-22T00:00:00Z', rows: file.rows })
}

const wk = (from: string, reviewed: number, approved: number) => ({ week: `W-${from}`, from, reviewed, approved })

describe('firstReviewView', () => {
  it('on the 7 real weeks: latest is 74% (98 of 133, week of 14 Dec), rows newest first', () => {
    const weeks = realWeeks()
    expect(weeks).toHaveLength(7)
    const v = firstReviewView(weeks)
    expect(v.latest).toEqual({ pct: 74, approved: 98, reviewed: 133, from: '2026-12-14' })
    expect(v.rows).toHaveLength(7)
    expect(v.rows[0]!.from).toBe('2026-12-14')
    expect(v.rows[6]!.from).toBe('2026-11-02')
    const froms = v.rows.map((r) => r.from)
    expect([...froms].sort().reverse()).toEqual(froms)
  })

  it('a week with 0 reviewed gives pct null', () => {
    const v = firstReviewView([wk('2026-12-14', 0, 0)])
    expect(v.rows[0]!.pct).toBeNull()
    expect(v.latest!.pct).toBeNull()
  })

  it('an empty list gives latest null', () => {
    expect(firstReviewView([])).toEqual({ latest: null, rows: [] })
  })

  it('keeps only the newest 8 weeks', () => {
    const weeks = Array.from({ length: 10 }, (_, i) => wk(`2026-10-${String(i + 10).padStart(2, '0')}`, 10, 5))
    const v = firstReviewView(weeks)
    expect(v.rows).toHaveLength(8)
    expect(v.rows[0]!.from).toBe('2026-10-19')
    expect(v.rows[7]!.from).toBe('2026-10-12')
  })
})

describe('weekLabel', () => {
  it('formats the Monday as "week of 14 Dec"', () => {
    expect(weekLabel('2026-12-14')).toBe('week of 14 Dec')
    expect(weekLabel('2026-11-02')).toBe('week of 2 Nov')
  })
})

describe('caughtRows', () => {
  const g = (agent: string, catches: number) => ({ agent, net: catches, catches, falsePositives: 0 })
  const q = (agent: string, fixes: number) => ({ agent, net: fixes, fixes })

  it('maps gate names to plain labels and keeps an unknown gate\'s own name', () => {
    const { serious } = caughtRows([g('a11y', 32), g('frontend-review', 31), g('red-team', 2), g('lint-x', 1)], [])
    expect(serious).toEqual([
      { label: 'accessibility', prs: 32 },
      { label: 'page code', prs: 31 },
      { label: 'security', prs: 2 },
      { label: 'lint-x', prs: 1 }
    ])
  })

  it('drops human-revert and revert, and drops rows with 0 PRs', () => {
    const { serious } = caughtRows([g('human-revert', 1), g('revert', 3), g('red-team', 0), g('a11y', 4)], [])
    expect(serious).toEqual([{ label: 'accessibility', prs: 4 }])
  })

  it('puts simplify under clean-ups, counted in fixes', () => {
    const { serious, cleanups } = caughtRows([], [q('simplify', 499)])
    expect(serious).toEqual([])
    expect(cleanups).toEqual([{ label: 'simplify', prs: 499 }])
  })

  it('orders by PRs, highest first', () => {
    const { serious } = caughtRows([g('a11y', 1), g('frontend-review', 9)], [])
    expect(serious.map((r) => r.label)).toEqual(['page code', 'accessibility'])
  })
})
