import { describe, expect, it } from 'vitest'
import { readAtLine } from '../app/utils/read-at'
import type { ReadAtRecord } from '../shared/read-at'

// T1 (#5736): the "GitHub read at …" line. Pure rule; first match wins. December → Brussels = UTC+1.

const NOW = new Date('2026-12-25T09:42:30Z') // 10:42:30 in Brussels
const rec = (o: Partial<ReadAtRecord>): ReadAtRecord => ({ at: '2026-12-25T09:40:00Z', ok: true, problems: null, lastOkAt: '2026-12-25T09:40:00Z', ...o })
const minus = (min: number, secs = 0) => new Date(NOW.getTime() - min * 60_000 - secs * 1000).toISOString()

describe('readAtLine', () => {
  // covers: T1
  it('no record → "Not read from GitHub yet", muted', () => {
    expect(readAtLine(null, NOW)).toEqual({ tone: 'muted', text: 'Not read from GitHub yet', problems: null })
  })

  // covers: T1
  it('never read ok (lastOkAt null) → warning with `at` and the problems', () => {
    const line = readAtLine(rec({ ok: false, lastOkAt: null, problems: 'GITHUB_TOKEN is not configured' }), NOW)
    expect(line).toEqual({ tone: 'warning', text: 'GitHub could not be read at 10:40', problems: 'GITHUB_TOKEN is not configured' })
  })

  // covers: T1
  it('a failed run with an old lastOkAt → "No read from GitHub since" lastOkAt\'s time (the order)', () => {
    const line = readAtLine(rec({ at: minus(2), ok: false, problems: 'GitHub 500', lastOkAt: '2026-12-25T08:10:00Z' }), NOW)
    expect(line).toEqual({ tone: 'warning', text: 'No read from GitHub since 09:10', problems: 'GitHub 500' })
  })

  // covers: T1
  it('a failed run right after a good one is still a warning (ok false)', () => {
    const line = readAtLine(rec({ at: minus(1), ok: false, problems: 'boom', lastOkAt: minus(3) }), NOW)
    expect(line.tone).toBe('warning')
    expect(line.text).toMatch(/^No read from GitHub since /)
  })

  // covers: T1
  it('an ok run whose lastOkAt is 41 minutes old → warning with no problems', () => {
    const line = readAtLine(rec({ at: minus(41), ok: true, problems: 'one item failed', lastOkAt: minus(41) }), NOW)
    expect(line).toEqual({ tone: 'warning', text: 'No read from GitHub since 10:01', problems: null })
  })

  // covers: T1
  it('fresh → minute wording: just now / 1 minute ago / 2 minutes ago', () => {
    const at = (min: number, secs = 0) => { const t = minus(min, secs); return rec({ at: t, lastOkAt: t }) }
    expect(readAtLine(at(0, 30), NOW).text).toBe('GitHub read at 10:42 · just now')
    expect(readAtLine(at(1, 10), NOW).text).toBe('GitHub read at 10:41 · 1 minute ago')
    expect(readAtLine(at(2, 30), NOW)).toEqual({ tone: 'muted', text: 'GitHub read at 10:40 · 2 minutes ago', problems: null })
  })

  // covers: T1
  it('fresh with problems → "· with problems", still muted, problems below', () => {
    const t = minus(2, 30)
    const line = readAtLine(rec({ at: t, lastOkAt: t, problems: 'GitHub 500 for /pulls/7' }), NOW)
    expect(line).toEqual({ tone: 'muted', text: 'GitHub read at 10:40 · 2 minutes ago · with problems', problems: 'GitHub 500 for /pulls/7' })
  })

  // covers: T1
  it('times are Europe/Brussels: 09:40Z in December shows 10:40', () => {
    expect(readAtLine(rec({ lastOkAt: null, ok: false }), NOW).text).toBe('GitHub could not be read at 10:40')
  })
})
