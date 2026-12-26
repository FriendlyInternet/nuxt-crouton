// The changelog sync ends red only when every package or every AI summary failed (#5756).
// Imports the pure rule — sync-changelogs.ts runs the sync on import.
import { describe, expect, it } from 'vitest'
import { syncFailure } from '../scripts/sync-changelogs-rule'

const counts = (packages: number, failedPackages: number, summariesTried: number, summariesFailed: number) =>
  ({ packages, failedPackages, summariesTried, summariesFailed })

describe('syncFailure (#5756)', () => {
  it('every package failed → a reason', () => {
    expect(syncFailure(counts(5, 5, 0, 0))).toMatch(/every package failed to sync \(5 of 5\)/)
  })
  it('one package of five failed → fine', () => {
    expect(syncFailure(counts(5, 1, 0, 0))).toBeNull()
  })
  it('every AI summary failed → a reason', () => {
    expect(syncFailure(counts(5, 0, 3, 3))).toMatch(/every AI summary failed \(3 of 3\)/)
  })
  it('one AI summary of three failed → fine', () => {
    expect(syncFailure(counts(5, 0, 3, 1))).toBeNull()
  })
  it('no summaries tried and no failed packages → fine', () => {
    expect(syncFailure(counts(5, 0, 0, 0))).toBeNull()
  })
  it('no packages at all → fine', () => {
    expect(syncFailure(counts(0, 0, 0, 0))).toBeNull()
  })
})
