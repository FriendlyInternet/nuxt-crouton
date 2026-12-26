import { describe, it, expect, vi } from 'vitest'
import { ghGet, isOwnerSession, readAtFromReads } from '../server/utils/github-core'

describe('ghGet', () => {
  it('errors without a token and never calls fetch', async () => {
    const f = vi.fn()
    expect(await ghGet('/x', undefined, f as any)).toEqual({ data: null, error: 'GITHUB_TOKEN is not configured' })
    expect(f).not.toHaveBeenCalled()
  })
  it('returns data with bearer auth', async () => {
    const f = vi.fn().mockResolvedValue({ ok: true, json: async () => [1] })
    const r = await ghGet('/repos/a/b', 't', f as any)
    expect(r).toEqual({ data: [1], error: null })
    expect(f.mock.calls[0][1].headers.Authorization).toBe('Bearer t')
  })
  it('reports HTTP and network failures as error', async () => {
    const bad = vi.fn().mockResolvedValue({ ok: false, status: 404, statusText: 'Not Found' })
    expect((await ghGet('/x', 't', bad as any)).error).toBe('GitHub 404 Not Found')
    const boom = vi.fn().mockRejectedValue(new Error('net'))
    expect((await ghGet('/x', 't', boom as any)).error).toBe('net')
  })
})

describe('isOwnerSession', () => {
  it('matches case-insensitively', () => expect(isOwnerSession({ user: { email: 'A@b.c' } }, 'a@B.c')).toBe(true))
  it('fails closed', () => {
    expect(isOwnerSession(null, 'a@b.c')).toBe(false)
    expect(isOwnerSession({ user: { email: 'x@b.c' } }, 'a@b.c')).toBe(false)
    expect(isOwnerSession({ user: { email: '' } }, '')).toBe(false)
  })
})

describe('readAtFromReads (#5781)', () => {
  const NOW = '2026-12-26T12:00:00.000Z'
  // covers: T1
  it('all reads ok → the oldest read time, no problems', () => {
    expect(readAtFromReads([
      { fetchedAt: '2026-12-26T11:58:00.000Z', ok: true },
      { fetchedAt: '2026-12-26T11:55:00.000Z', ok: true },
      { fetchedAt: '2026-12-26T11:59:00.000Z', ok: true }
    ], null, NOW)).toEqual({ at: '2026-12-26T11:55:00.000Z', ok: true, problems: null, lastOkAt: '2026-12-26T11:55:00.000Z' })
  })
  // covers: T1
  it('some reads failed → the oldest ok read time, ok, with the problem', () => {
    expect(readAtFromReads([
      { fetchedAt: '2026-12-26T11:50:00.000Z', ok: false },
      { fetchedAt: '2026-12-26T11:57:00.000Z', ok: true }
    ], 'GitHub 500', NOW)).toEqual({ at: '2026-12-26T11:57:00.000Z', ok: true, problems: 'GitHub 500', lastOkAt: '2026-12-26T11:57:00.000Z' })
  })
  // covers: T1
  it('no read ok → not ok, now, no last ok time', () => {
    expect(readAtFromReads([{ fetchedAt: '2026-12-26T11:50:00.000Z', ok: false }], 'GitHub 403', NOW))
      .toEqual({ at: NOW, ok: false, problems: 'GitHub 403', lastOkAt: null })
  })
  // covers: T1
  it('no reads at all → not ok', () => {
    expect(readAtFromReads([], null, NOW)).toEqual({ at: NOW, ok: false, problems: null, lastOkAt: null })
  })
})
