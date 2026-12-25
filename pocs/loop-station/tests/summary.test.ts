/**
 * #5683 T3 — on the committed epic-blocks.json, cut after the period ending 18 Dec, the
 * summary line and the card numbers are the ones in the ticket.
 *   npx vitest run tests/summary.test.ts
 */
import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { questionCards, summaryFor, summaryLine } from '../app/utils/questions'
import type { EpicPeriod } from '../app/composables/useLoopData'

const CUT = Date.parse('2026-12-18T07:52:09Z')
const periods = (): EpicPeriod[] => {
  const src = fileURLToPath(new URL('../../../writeups/loop-station/epic-blocks.json', import.meta.url))
  const file = JSON.parse(readFileSync(src, 'utf8')) as { periods: EpicPeriod[] }
  return file.periods.filter((p) => Date.parse(p.to) <= CUT)
}

describe('the period 15 to 18 Dec', () => {
  it('is the newest after the cut', () => {
    const list = periods()
    expect(list.length).toBe(9)
    expect(list.at(-1)!.to).toBe('2026-12-18T07:52:09Z')
  })

  it('gives the summary line of change 5, word for word', () => {
    expect(summaryFor(periods())).toBe("In the last period (15 to 18 Dec): 1 better, 2 about the same, 0 worse. 1 can't be compared yet.")
  })

  it('right first time: 75%, 65 of 87, about the same, todo from the top reason', () => {
    const c = questionCards(periods()).find((x) => x.id === 'first-time')!
    expect(c.value).toBe('75%')
    expect(c.sentence).toBe('65 of 87 PRs passed their first review. The others went back to the worker, which costs an extra round.')
    expect(c.directionText).toBe('about the same as the 30 epics before')
    expect(c.todo).toBe('Make tickets smaller, with fewer steps.')
    expect(c.reasons!.map((r) => [r.id, r.count])).toEqual([['6', 15], ['5', 11], ['1', 6]])
    expect(c.points).toHaveLength(9)
    expect(c.points.at(-1)!.tooltip).toBe('15 to 18 Dec: 75%, 65 of 87 PRs')
  })

  it('repair: 20%, 154 of 765, kinds biggest first', () => {
    const c = questionCards(periods()).find((x) => x.id === 'repair')!
    expect(c.value).toBe('20%')
    expect(c.sentence).toBe('154 of 765 runs fixed or redid earlier work.')
    expect(c.direction).toBe('same')
    expect(c.todo).toBe('Look at the reasons under the first question: those cause most of these changes.')
    expect(c.repairs!.map((r) => [r.id, r.count])).toEqual([['revise', 73], ['fix-ci', 41], ['ticket-revise', 35], ['conflict', 5]])
    expect(c.points.at(-1)!.tooltip).toBe('15 to 18 Dec: 20%, 154 of 765 runs')
  })

  it('sent back: 43 per 100 PRs, better', () => {
    const c = questionCards(periods()).find((x) => x.id === 'sent-back')!
    expect(c.value).toBe('43 per 100 PRs')
    expect(c.sentence).toBe('37 times, you or one of your chats asked for a change on something the pipeline had made.')
    expect(c.directionText).toBe('better than the 30 epics before')
    expect(c.points.at(-1)!.tooltip).toBe('15 to 18 Dec: 43 per 100 PRs, 37 times')
  })

  it('ticket cost: not measured', () => {
    const c = questionCards(periods()).find((x) => x.id === 'cost')!
    expect(c.sentence).toBe('Not measured before 22 December.')
    expect(c.direction).toBeNull()
  })
})

describe('summaryLine', () => {
  it('says so when no period is saved', () => {
    expect(summaryFor([])).toBe('No period of 10 finished epics is saved yet.')
    expect(summaryLine([], null)).toBe('No period of 10 finished epics is saved yet.')
  })
})
