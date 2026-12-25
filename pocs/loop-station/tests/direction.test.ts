/**
 * #5683 T1 — "better", "worse", "about the same": newest vs the average of the three before.
 *   npx vitest run tests/direction.test.ts
 */
import { describe, it, expect } from 'vitest'
import { direction, directionText } from '../app/utils/questions'

const PCT_UP = { kind: 'pct', higherIsBetter: true } as const
const PCT_DOWN = { kind: 'pct', higherIsBetter: false } as const
const NUM_UP = { kind: 'number', higherIsBetter: true } as const
const NUM_DOWN = { kind: 'number', higherIsBetter: false } as const

describe('direction — percentages count from 5 points', () => {
  // earlier average = 70
  it('4.9 points up or down is about the same', () => {
    expect(direction([70, 70, 70, 74.9], PCT_UP)).toBe('same')
    expect(direction([70, 70, 70, 65.1], PCT_UP)).toBe('same')
    expect(direction([70, 70, 70, 74.9], PCT_DOWN)).toBe('same')
  })
  it('5 points up is better when higher is better, worse when lower is better', () => {
    expect(direction([70, 70, 70, 75], PCT_UP)).toBe('better')
    expect(direction([70, 70, 70, 75], PCT_DOWN)).toBe('worse')
  })
  it('5 points down is worse when higher is better, better when lower is better', () => {
    expect(direction([70, 70, 70, 65], PCT_UP)).toBe('worse')
    expect(direction([70, 70, 70, 65], PCT_DOWN)).toBe('better')
  })
  it('compares unrounded: the average of 60, 70, 80 is 70', () => {
    expect(direction([60, 70, 80, 75], PCT_UP)).toBe('better')
  })
})

describe('direction — other numbers count from 20% of the average', () => {
  // earlier average = 50; 19% = 9.5, 20% = 10
  it('19% up or down is about the same', () => {
    expect(direction([50, 50, 50, 59.5], NUM_DOWN)).toBe('same')
    expect(direction([50, 50, 50, 40.5], NUM_UP)).toBe('same')
  })
  it('20% up is worse when lower is better, better when higher is better', () => {
    expect(direction([50, 50, 50, 60], NUM_DOWN)).toBe('worse')
    expect(direction([50, 50, 50, 60], NUM_UP)).toBe('better')
  })
  it('20% down is better when lower is better, worse when higher is better', () => {
    expect(direction([50, 50, 50, 40], NUM_DOWN)).toBe('better')
    expect(direction([50, 50, 50, 40], NUM_UP)).toBe('worse')
  })
  it('a 5-point step on a number is not judged as points', () => {
    expect(direction([50, 50, 50, 55], NUM_DOWN)).toBe('same')
  })
})

describe('direction — too early and not measured', () => {
  it('two earlier values → too early to compare', () => {
    expect(direction([70, 70, 80], PCT_UP)).toBe('too-early')
  })
  it('only the last three earlier measured values count; unmeasured ones are skipped', () => {
    expect(direction([0, 70, null, 70, 70, 75], PCT_UP)).toBe('better')
    expect(direction([70, null, 70, 75], PCT_UP)).toBe('too-early')
  })
  it('newest not measured → no direction', () => {
    expect(direction([70, 70, 70, null], PCT_UP)).toBeNull()
    expect(direction([], PCT_UP)).toBeNull()
  })
})

describe('directionText', () => {
  it('says what it is compared with', () => {
    expect(directionText('better')).toBe('better than the 30 epics before')
    expect(directionText('worse')).toBe('worse than the 30 epics before')
    expect(directionText('same')).toBe('about the same as the 30 epics before')
    expect(directionText('too-early')).toBe('too early to compare')
    expect(directionText(null)).toBeNull()
  })
})
