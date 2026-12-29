/**
 * #5952 — one shared current-event lookup. Several `isCurrent` events: the
 * newest `startDate` wins, then the lowest `id`. Real SQLite (better-sqlite3),
 * the collection's real `salesEvents` table.
 */
import Database from 'better-sqlite3'
import { drizzle } from 'drizzle-orm/better-sqlite3'
import { describe, expect, it } from 'vitest'
import { organization } from '@fyit/crouton-auth/server/database/schema/auth'
import { findCurrentEvent } from '../server/utils/current-event'
import { resolveTillStart } from '../server/utils/till-start'
import { salesEvents } from '../collections/events/server/database/schema'

function makeDb() {
  const sqlite = new Database(':memory:')
  sqlite.exec(`
    CREATE TABLE sales_events (id TEXT PRIMARY KEY, teamId TEXT NOT NULL, owner TEXT NOT NULL, title TEXT NOT NULL, slug TEXT NOT NULL, description TEXT, eventType TEXT, startDate INTEGER, endDate INTEGER, status TEXT NOT NULL, isCurrent INTEGER, requiresClient INTEGER, helperPin TEXT, currency TEXT, metadata TEXT, archivedAt INTEGER, createdAt INTEGER NOT NULL, updatedAt INTEGER NOT NULL, createdBy TEXT NOT NULL, updatedBy TEXT NOT NULL);
    CREATE TABLE organization (id TEXT PRIMARY KEY NOT NULL, name TEXT NOT NULL, slug TEXT NOT NULL UNIQUE, logo TEXT, metadata TEXT, personal INTEGER NOT NULL DEFAULT 0, isDefault INTEGER NOT NULL DEFAULT 0, ownerId TEXT, createdAt INTEGER NOT NULL);
  `)
  return { db: drizzle(sqlite), sqlite }
}

const T0 = 1_700_000_000_000
function addEvent(db: any, over: { id: string, teamId: string, slug: string, isCurrent: boolean, startDate: number | null }) {
  db.insert(salesEvents).values({
    owner: 'u', title: over.slug, status: 'active', createdBy: 'u', updatedBy: 'u',
    createdAt: new Date(T0), updatedAt: new Date(T0),
    ...over,
    startDate: over.startDate === null ? null : new Date(over.startDate),
  } as any).run()
}

describe('findCurrentEvent (#5952)', () => {
  // covers: T2
  it('the newer startDate wins between two current events of the team', async () => {
    const { db } = makeDb()
    addEvent(db, { id: 'a', teamId: 'A', slug: 'old', isCurrent: true, startDate: T0 })
    addEvent(db, { id: 'b', teamId: 'A', slug: 'new', isCurrent: true, startDate: T0 + 86_400_000 })
    expect(await findCurrentEvent(db, 'A')).toEqual({ id: 'b', slug: 'new' })
  })

  // covers: T2
  it('with an equal startDate the lower id wins', async () => {
    const { db } = makeDb()
    addEvent(db, { id: 'z', teamId: 'A', slug: 'zed', isCurrent: true, startDate: T0 })
    addEvent(db, { id: 'm', teamId: 'A', slug: 'em', isCurrent: true, startDate: T0 })
    expect(await findCurrentEvent(db, 'A')).toEqual({ id: 'm', slug: 'em' })
  })

  // covers: T2
  it('ignores another team\'s current event and non-current events', async () => {
    const { db } = makeDb()
    addEvent(db, { id: 'x', teamId: 'B', slug: 'other-team', isCurrent: true, startDate: T0 + 999_999 })
    addEvent(db, { id: 'y', teamId: 'A', slug: 'not-current', isCurrent: false, startDate: T0 + 999_999 })
    addEvent(db, { id: 'a', teamId: 'A', slug: 'mine', isCurrent: true, startDate: T0 })
    expect(await findCurrentEvent(db, 'A')).toEqual({ id: 'a', slug: 'mine' })
  })

  // covers: T2
  it('returns null when the team has no current event, and the till answers eventSlug null', async () => {
    const { db, sqlite } = makeDb()
    addEvent(db, { id: 'x', teamId: 'B', slug: 'other-team', isCurrent: true, startDate: T0 })
    expect(await findCurrentEvent(db, 'A')).toBeNull()

    sqlite.prepare('INSERT INTO organization (id, name, slug, createdAt) VALUES (?, ?, ?, ?)').run('A', 'Team A', 'team-a', 1)
    const env = { CROUTON_SALES_CLOUD_SYNC: '1', CROUTON_SALES_DEVICE_ID: 'device:till-1' }
    expect(await resolveTillStart(db, env, organization)).toEqual({ teamSlug: 'team-a', eventSlug: null })
  })
})
