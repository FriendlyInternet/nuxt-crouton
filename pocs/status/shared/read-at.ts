// When the card sync last read GitHub (#5736). Written by `runCardsSync` (server/utils/cards-sync-run.ts)
// to KV `cards-sync:finished:<team>`; returned by GET /api/status/board (`readAt`) and GET /api/cards/read-at.
// Shown by app/components/ReadAt.vue (rule: app/utils/read-at.ts `readAtLine`). Shared by app and server.

/** A read whose last good one is older than this is late (one :00/:30 slot + 10 min of grace). */
export const READ_FRESH_MS = 40 * 60_000

export interface ReadAtRecord {
  /** When the sync finished (ISO). */
  at: string
  /** The run did not throw and at least one GitHub list was read. */
  ok: boolean
  /** Everything the run collected as an error, or null. */
  problems: string | null
  /** The `at` of the last `ok` run (null when none yet). */
  lastOkAt: string | null
}

export const cardsSyncFinishedKey = (teamId: string) => `cards-sync:finished:${teamId}`
