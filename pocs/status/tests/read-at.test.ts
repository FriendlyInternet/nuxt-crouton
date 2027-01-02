import { describe, expect, it } from 'vitest'
import { loadFinishedAt, olderReadAt, readAtLine, tabRereadDue } from '../app/utils/read-at'
import { readAtFromReads } from '../server/utils/github-core'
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

// #5782: the Apps tab joins the apps + to test records.
describe('olderReadAt', () => {
  const apps = rec({ at: '2026-12-25T09:44:00Z', lastOkAt: '2026-12-25T09:44:00Z' }) // 10:44
  const totest = rec({ at: '2026-12-25T09:40:00Z', lastOkAt: '2026-12-25T09:40:00Z' }) // 10:40
  const failed = (problems: string | null) => rec({ at: '2026-12-25T09:42:00Z', ok: false, problems, lastOkAt: null })

  it('both ok → the older `at` (10:40), in both argument orders', () => {
    expect(olderReadAt(apps, totest)).toEqual(totest)
    expect(olderReadAt(totest, apps)).toEqual(totest)
    expect(readAtLine(olderReadAt(apps, totest)!, NOW).text).toBe('GitHub read at 10:40 · 2 minutes ago')
  })

  it('both ok → both problem texts joined', () => {
    expect(olderReadAt({ ...apps, problems: 'a' }, { ...totest, problems: 'b' })).toEqual({ ...totest, problems: 'a; b' })
  })

  it('one failed → ok with the ok one\'s times and the failed one\'s text (or name) as problems', () => {
    expect(olderReadAt(apps, failed('GitHub 500'))).toEqual({ ...apps, problems: 'GitHub 500' })
    expect(olderReadAt(apps, failed(null))).toEqual({ ...apps, problems: 'to test could not be read' })
    expect(olderReadAt(failed(null), totest)).toEqual({ ...totest, problems: 'apps could not be read' })
    expect(readAtLine(olderReadAt(apps, failed('GitHub 500'))!, NOW).text).toMatch(/· with problems$/)
  })

  it('both failed → ok false, the later `at`, lastOkAt null', () => {
    const early = { ...failed('x'), at: '2026-12-25T09:30:00Z' }
    expect(olderReadAt(early, failed('y'))).toEqual({ at: '2026-12-25T09:42:00Z', ok: false, problems: 'x; y', lastOkAt: null })
    expect(olderReadAt(failed('y'), early)).toEqual({ at: '2026-12-25T09:42:00Z', ok: false, problems: 'y; x', lastOkAt: null })
  })

  // covers: T3 (#6148)
  it('#6148: one ok + one failed with an earlier good read → not ok, the later at, lastOkAt the older time', () => {
    const kept = rec({ at: '2026-12-25T09:41:00Z', ok: false, problems: 'GitHub 502', lastOkAt: '2026-12-25T09:10:00Z' }) // last ok 10:10
    const joined = olderReadAt(apps, kept)
    expect(joined).toEqual({ at: '2026-12-25T09:44:00Z', ok: false, problems: 'GitHub 502', lastOkAt: '2026-12-25T09:10:00Z' })
    expect(olderReadAt(kept, apps)).toEqual(joined)
    expect(readAtLine(joined!, NOW).text).toBe('No read from GitHub since 10:10')
    // the ok one's at is older than the failed one's last good read → the ok one's at
    const recentKept = { ...kept, lastOkAt: '2026-12-25T09:43:00Z' }
    expect(olderReadAt(totest, recentKept)).toEqual({ at: '2026-12-25T09:41:00Z', ok: false, problems: 'GitHub 502', lastOkAt: '2026-12-25T09:40:00Z' })
    // no text on the failed one → its name
    expect(olderReadAt(apps, { ...kept, problems: null })!.problems).toBe('to test could not be read')
  })

  // covers: T3 (#6148)
  it('#6148: two failed with an earlier good read → the older lastOkAt', () => {
    const a = rec({ at: '2026-12-25T09:41:00Z', ok: false, problems: 'x', lastOkAt: '2026-12-25T09:20:00Z' })
    const b = rec({ at: '2026-12-25T09:42:00Z', ok: false, problems: 'y', lastOkAt: '2026-12-25T09:05:00Z' })
    expect(olderReadAt(a, b)).toEqual({ at: '2026-12-25T09:42:00Z', ok: false, problems: 'x; y', lastOkAt: '2026-12-25T09:05:00Z' })
  })

  it('one missing (still loading) → the other as is; both missing → nothing', () => {
    expect(olderReadAt(undefined, totest)).toEqual(totest)
    expect(olderReadAt(apps, undefined)).toEqual(apps)
    expect(olderReadAt(undefined, undefined)).toBeUndefined()
  })
})

describe('tabRereadDue', () => {
  const T = Date.parse('2026-12-25T09:45:00Z')
  it('false 10 s after a load, even when its readAt.at is 4 min 50 s old (measured from loadedAt)', () => {
    const readAt = rec({ at: new Date(T - 290_000).toISOString() })
    expect(Date.parse(readAt.at)).toBe(T - 290_000)
    expect(tabRereadDue({ loadedAt: [T], now: T + 10_000, visible: true, busy: false })).toBe(false)
  })
  it('true 5 min 1 s after while visible and not busy', () => {
    expect(tabRereadDue({ loadedAt: [T], now: T + 301_000, visible: true, busy: false })).toBe(true)
  })
  it('false when hidden or busy', () => {
    expect(tabRereadDue({ loadedAt: [T], now: T + 301_000, visible: false, busy: false })).toBe(false)
    expect(tabRereadDue({ loadedAt: [T], now: T + 301_000, visible: true, busy: true })).toBe(false)
  })
  it('two loadedAt → true when either one is due', () => {
    expect(tabRereadDue({ loadedAt: [T + 300_000, T], now: T + 301_000, visible: true, busy: false })).toBe(true)
    expect(tabRereadDue({ loadedAt: [T + 300_000, T + 200_000], now: T + 301_000, visible: true, busy: false })).toBe(false)
  })
  it('empty list (first load still pending) → false', () => {
    expect(tabRereadDue({ loadedAt: [], now: T, visible: true, busy: false })).toBe(false)
  })
})

describe('loadFinishedAt', () => {
  it('success / error → now; pending / idle → null', () => {
    expect(loadFinishedAt('success', 123)).toBe(123)
    expect(loadFinishedAt('error', 123)).toBe(123)
    expect(loadFinishedAt('pending', 123)).toBeNull()
    expect(loadFinishedAt('idle', 123)).toBeNull()
  })
})

// #5782 step 6: the records the five endpoints send (`readAtFromReads`) give the existing lines.
describe('endpoint records → readAtLine', () => {
  it('nothing read → case 2, the warning with the error under it', () => {
    const r = readAtFromReads([{ fetchedAt: minus(1), ok: false }], 'GitHub 502', '2026-12-25T09:40:00Z')
    expect(readAtLine(r, NOW)).toEqual({ tone: 'warning', text: 'GitHub could not be read at 10:40', problems: 'GitHub 502' })
  })
  it('a normal read → case 4; a partial problem adds "· with problems"', () => {
    const reads = [{ fetchedAt: minus(2, 30), ok: true }, { fetchedAt: minus(1), ok: true }]
    expect(readAtLine(readAtFromReads(reads, null, NOW.toISOString()), NOW)).toEqual({ tone: 'muted', text: 'GitHub read at 10:40 · 2 minutes ago', problems: null })
    expect(readAtLine(readAtFromReads([...reads, { fetchedAt: minus(0), ok: false }], 'GitHub 500 for /pulls/7', NOW.toISOString()), NOW).text).toBe('GitHub read at 10:40 · 2 minutes ago · with problems')
  })
  it('a page left open > 40 min without a re-read → case 3', () => {
    const r = readAtFromReads([{ fetchedAt: minus(41), ok: true }], null, minus(41))
    expect(readAtLine(r, NOW)).toEqual({ tone: 'warning', text: 'No read from GitHub since 10:01', problems: null })
  })
})
