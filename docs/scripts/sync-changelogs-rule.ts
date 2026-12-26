// The rule that turns the changelog sync's counts into an exit code (#5756). Pure, no imports, so
// a test can load it without running the sync (sync-changelogs.ts runs on import).

export interface SyncCounts { packages: number, failedPackages: number, summariesTried: number, summariesFailed: number }

/** A reason the run must end red, or null when it is fine (#5756). */
export function syncFailure(c: SyncCounts): string | null {
  if (c.packages > 0 && c.failedPackages === c.packages) return `every package failed to sync (${c.failedPackages} of ${c.packages})`
  if (c.summariesTried > 0 && c.summariesFailed === c.summariesTried) return `every AI summary failed (${c.summariesFailed} of ${c.summariesTried})`
  return null
}
