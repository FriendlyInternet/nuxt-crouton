/**
 * #5683 T2 — a ticket cost that was not measured says so, never 0.
 *   npx vitest run tests/cost.test.ts
 */
import { describe, it, expect } from 'vitest'
import { questionCards, NOT_MEASURED } from '../app/utils/questions'
import type { EpicPeriod } from '../app/composables/useLoopData'

const period = (n: number, from: string, to: string, tickets: EpicPeriod['tickets'], stages: EpicPeriod['stages'] = []): EpicPeriod => ({
  n, from, to, epics: [], reviewed: 10, approved: 7, failed: {}, runs: 100, repair: 20,
  repairBy: { revise: 20 }, sentBack: 4, tickets, stages, tokens: null
})

const cost = (periods: EpicPeriod[]) => questionCards(periods).find((c) => c.id === 'cost')!

describe('ticket cost card', () => {
  it('a missing median shows only "Not measured before 22 December." — no value, list, direction or todo', () => {
    const c = cost([period(1, '2026-12-15T13:45:59Z', '2026-12-18T07:52:09Z', { count: 0, median: null }, [
      { stage: 'work', runs: 98, withTokens: 0, median: null }
    ])])
    expect(c.sentence).toBe(NOT_MEASURED)
    expect(NOT_MEASURED).toBe('Not measured before 22 December.')
    expect(c.notMeasured).toBe(true)
    expect(c.value).toBeNull()
    expect(c.stages).toBeUndefined()
    expect(c.direction).toBeNull()
    expect(c.directionText).toBeNull()
    expect(c.todo).toBeNull()
    expect(c.points).toEqual([])
  })

  it('a measured period shows the tokens, lists kinds heaviest first, and a null kind as "not measured", never 0', () => {
    const c = cost([period(1, '2026-12-22T08:00:00Z', '2026-12-28T10:00:00Z', { count: 8, median: 1_240_000 }, [
      { stage: 'plan', runs: 3, withTokens: 3, median: 250_000 },
      { stage: 'fix-ci', runs: 2, withTokens: 0, median: null },
      { stage: 'work', runs: 8, withTokens: 8, median: 900_000 }
    ])])
    expect(c.notMeasured).toBe(false)
    expect(c.value).toBe('1.2M tokens')
    expect(c.sentence).toMatch(/^Half of the tickets used more, half used less\./)
    expect(c.todo).toBe('The kind of run at the top of the list uses the most. Saving there helps most.')
    expect(c.direction).toBe('too-early')
    expect(c.stages!.map((s) => [s.name, s.text])).toEqual([
      ['Building a ticket', '900k tokens'],
      ['Writing a plan', '250k tokens'],
      ['Fixing a failed check', 'not measured']
    ])
    expect(c.stages!.some((s) => /\b0 tokens/.test(s.text))).toBe(false)
    expect(c.points).toEqual([{ label: '22 to 28 Dec', value: 1_240_000, tooltip: '22 to 28 Dec: 1.2M tokens, 8 tickets' }])
  })
})
