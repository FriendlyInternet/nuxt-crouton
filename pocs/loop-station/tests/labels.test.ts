/**
 * #5683 T4 — every reason and kind of repair has a plain name and a "what to do" sentence.
 *   npx vitest run tests/labels.test.ts
 */
import { describe, it, expect } from 'vitest'
import { REASONS, REPAIRS, reasonRows, repairRows, periodLabel } from '../app/utils/questions'

describe('reasons', () => {
  it('ids 1–7 each have a name and a sentence', () => {
    for (const id of ['1', '2', '3', '4', '5', '6', '7']) {
      expect(REASONS[id]?.name, id).toBeTruthy()
      expect(REASONS[id]?.todo, id).toMatch(/[.?]$/)
    }
  })
  it('an unknown id shows its own name and no sentence', () => {
    expect(reasonRows({ '9': 4 })).toEqual([{ id: '9', name: '9', count: 4, todo: null }])
  })
  it('top three by count; on a tie the lowest id first', () => {
    const rows = reasonRows({ '7': 3, '2': 3, '5': 3, '1': 1, '6': 8 })
    expect(rows.map((r) => r.id)).toEqual(['6', '2', '5'])
    expect(rows[0]).toEqual({ id: '6', name: 'Not every step of the ticket was done', count: 8, todo: 'Make tickets smaller, with fewer steps.' })
  })
  it('no failures → no rows', () => {
    expect(reasonRows({})).toEqual([])
    expect(reasonRows(undefined)).toEqual([])
  })
})

describe('kinds of repair', () => {
  it('revise, fix-ci, ticket-revise and conflict each have a name and a sentence', () => {
    for (const stage of ['revise', 'fix-ci', 'ticket-revise', 'conflict']) {
      expect(REPAIRS[stage]?.name, stage).toBeTruthy()
      expect(REPAIRS[stage]?.todo, stage).toMatch(/[.?]$/)
    }
  })
  it('an unknown kind shows its own name and no sentence', () => {
    expect(repairRows({ 'rebase': 2 })).toEqual([{ id: 'rebase', name: 'rebase', count: 2, todo: null }])
  })
  it('biggest first, a tie in table order, a 0 count left out', () => {
    const rows = repairRows({ 'conflict': 5, 'fix-ci': 5, 'revise': 9, 'ticket-revise': 0 })
    expect(rows.map((r) => r.id)).toEqual(['revise', 'fix-ci', 'conflict'])
  })
})

describe('periodLabel', () => {
  it('"15 to 18 Dec" within a month, "19 Nov to 1 Dec" across one', () => {
    expect(periodLabel('2026-12-15T13:45:59Z', '2026-12-18T07:52:09Z')).toBe('15 to 18 Dec')
    expect(periodLabel('2026-11-19T20:58:23Z', '2026-12-01T18:11:52Z')).toBe('19 Nov to 1 Dec')
  })
})
