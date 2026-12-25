/**
 * Review panel shaping (#5572): what the reviewers caught in plain names.
 *   npx vitest run tests/reviews.test.ts
 */
import { describe, it, expect } from 'vitest'
import { caughtRows } from '../app/utils/reviews'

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

  it('puts simplify under clean-ups as "code clean-up", counted in fixes', () => {
    const { serious, cleanups } = caughtRows([], [q('simplify', 499)])
    expect(serious).toEqual([])
    expect(cleanups).toEqual([{ label: 'code clean-up', prs: 499 }])
  })

  it('orders by PRs, highest first', () => {
    const { serious } = caughtRows([g('a11y', 1), g('frontend-review', 9)], [])
    expect(serious.map((r) => r.label)).toEqual(['page code', 'accessibility'])
  })
})
