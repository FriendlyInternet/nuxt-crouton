import { describe, it, expect } from 'vitest'
import { nextCopy } from '../server/utils/stored-copy'

// T1 (#6132): one rule for every stored list copy (the Changes list #6124, the Clock list #6132) —
// how one read of GitHub turns into the next copy. Moved here from changelog-core.test.ts (`nextSnapshot`).
describe('nextCopy (#6124, #6132)', () => {
  const row = (n: number) => ({ date: '2026-12-20', mergedAt: '2026-12-20T10:00:00Z', number: n, title: 't', area: 'a', kind: 'change' as const, url: 'u' })
  const T0 = '2026-12-20T10:00:00.000Z'
  const T1 = '2026-12-20T10:30:00.000Z'
  const good = { rows: [row(1)], readAt: { at: T0, ok: true, problems: null, lastOkAt: T0 } }

  // covers: T1
  it('(a) no earlier copy + a good read → its rows, ok, lastOkAt = at', () => {
    expect(nextCopy(null, { rows: [row(2)], error: null }, T1))
      .toEqual({ rows: [row(2)], readAt: { at: T1, ok: true, problems: null, lastOkAt: T1 } })
  })
  // covers: T1
  it('(b) a good copy + a good read → rows replaced, lastOkAt = the new at', () => {
    expect(nextCopy(good, { rows: [row(3)], error: null }, T1))
      .toEqual({ rows: [row(3)], readAt: { at: T1, ok: true, problems: null, lastOkAt: T1 } })
  })
  // covers: T1
  it('(c) a good copy + a failed read → rows kept, ok false, the error as problems, lastOkAt kept', () => {
    expect(nextCopy(good, { rows: null, error: 'GitHub 502' }, T1))
      .toEqual({ rows: [row(1)], readAt: { at: T1, ok: false, problems: 'GitHub 502', lastOkAt: T0 } })
  })
  // covers: T1
  it('(d) no earlier copy + a failed read → no rows, lastOkAt null', () => {
    expect(nextCopy(null, { rows: null, error: 'GitHub 502' }, T1))
      .toEqual({ rows: [], readAt: { at: T1, ok: false, problems: 'GitHub 502', lastOkAt: null } })
  })
  // covers: T2 (#6148)
  it('(e) a good read with problems → still ok, the new rows, the problems kept', () => {
    expect(nextCopy(good, { rows: [row(4)], error: null, problems: 'apps/x/deploy.config.json: malformed JSON' }, T1))
      .toEqual({ rows: [row(4)], readAt: { at: T1, ok: true, problems: 'apps/x/deploy.config.json: malformed JSON', lastOkAt: T1 } })
  })
})
