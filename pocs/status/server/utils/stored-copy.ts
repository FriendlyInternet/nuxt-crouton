// One shape for a list the app stores in KV instead of asking GitHub on every open (#6132): its rows and
// when GitHub was read for them. Used by the Changes list (#6124) and the Clock list (#6132). Pure — no
// Nitro auto-imports, so it unit-tests.
import type { ReadAtRecord } from '../../shared/read-at'

/** A stored list: its rows and when GitHub was read for them. */
export interface StoredCopy<T> {
  rows: T[]
  readAt: ReadAtRecord
}

/**
 * The next stored copy. A good read replaces the rows; a failed read keeps the earlier rows (or none),
 * marks it not ok with the error, and carries the last good time over.
 */
export function nextCopy<T>(
  prev: StoredCopy<T> | null,
  read: { rows: T[] | null, error: string | null },
  at: string
): StoredCopy<T> {
  if (read.rows && !read.error) return { rows: read.rows, readAt: { at, ok: true, problems: null, lastOkAt: at } }
  return {
    rows: prev?.rows ?? [],
    readAt: { at, ok: false, problems: read.error ?? 'No data from GitHub', lastOkAt: prev?.readAt.lastOkAt ?? null }
  }
}
