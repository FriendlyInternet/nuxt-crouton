/**
 * The pull reply carries the paired team, and the till keeps it as its one
 * organization row (#5900). Uses crouton-auth's REAL `organization` table
 * (needs packages/crouton-auth/dist): the SQL below has no `createdAt` default,
 * so an insert only succeeds when Drizzle's `$default` filled it.
 */
import Database from 'better-sqlite3'
import { drizzle } from 'drizzle-orm/better-sqlite3'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { organization } from '@fyit/crouton-auth/server/database/schema/auth'
import { collectConfigChanges, loadPullTeam, pullConfigChanges, type PullReply } from '../server/utils/sync-pull'
import { setClockOffset } from '../server/utils/sync-clock'
import { salesSyncPullState, salesSyncTombstones } from '../server/database/schema'
import { salesProducts } from '../collections/products/server/database/schema'
import { salesEvents } from '../collections/events/server/database/schema'

function makeDb() {
  const sqlite = new Database(':memory:')
  sqlite.exec(`
    CREATE TABLE sales_sync_outbox (seq INTEGER PRIMARY KEY AUTOINCREMENT, id TEXT NOT NULL, entity_type TEXT NOT NULL, entity_id TEXT NOT NULL, operation TEXT NOT NULL DEFAULT 'upsert', order_id TEXT, team_id TEXT, event_id TEXT, payload TEXT NOT NULL, created_at INTEGER NOT NULL DEFAULT (unixepoch()), synced_at INTEGER);
    CREATE TABLE sales_sync_tombstones (id TEXT PRIMARY KEY NOT NULL, entity_type TEXT NOT NULL, entity_id TEXT NOT NULL, team_id TEXT NOT NULL, deleted_at INTEGER NOT NULL);
    CREATE UNIQUE INDEX uq_t ON sales_sync_tombstones(entity_type, entity_id);
    CREATE TABLE sales_sync_pull_state (id TEXT PRIMARY KEY NOT NULL, cursor INTEGER NOT NULL, skip INTEGER NOT NULL DEFAULT 0, updated_at INTEGER NOT NULL);
    CREATE TABLE sales_products (id TEXT PRIMARY KEY, teamId TEXT NOT NULL, owner TEXT NOT NULL, "order" INTEGER NOT NULL DEFAULT 0, eventId TEXT NOT NULL, categoryId TEXT NOT NULL, locationId TEXT NOT NULL, title TEXT NOT NULL, description TEXT, price REAL NOT NULL, isActive INTEGER, requiresRemark INTEGER, remarkPrompt TEXT, hasOptions INTEGER, multipleOptionsAllowed INTEGER, options TEXT, createdAt INTEGER, updatedAt INTEGER NOT NULL, createdBy TEXT, updatedBy TEXT);
    CREATE TABLE sales_events (id TEXT PRIMARY KEY, teamId TEXT NOT NULL, owner TEXT NOT NULL, title TEXT NOT NULL, slug TEXT NOT NULL, description TEXT, eventType TEXT, startDate INTEGER, endDate INTEGER, status TEXT NOT NULL, isCurrent INTEGER, requiresClient INTEGER, helperPin TEXT, currency TEXT, metadata TEXT, archivedAt INTEGER, createdAt INTEGER NOT NULL, updatedAt INTEGER NOT NULL, createdBy TEXT NOT NULL, updatedBy TEXT NOT NULL);
    CREATE TABLE organization (id TEXT PRIMARY KEY NOT NULL, name TEXT NOT NULL, slug TEXT NOT NULL UNIQUE, logo TEXT, metadata TEXT, personal INTEGER NOT NULL DEFAULT 0, isDefault INTEGER NOT NULL DEFAULT 0, ownerId TEXT, createdAt INTEGER NOT NULL);
    CREATE TABLE org_writes (n INTEGER);
    CREATE TRIGGER org_ins AFTER INSERT ON organization BEGIN INSERT INTO org_writes VALUES (1); END;
    CREATE TRIGGER org_upd AFTER UPDATE ON organization BEGIN INSERT INTO org_writes VALUES (1); END;
  `)
  return { db: drizzle(sqlite), sqlite }
}

const T0 = 1_700_000_000_000
const tables: any = { event: salesEvents, product: salesProducts }
const tombstones = salesSyncTombstones
const product = (over: Record<string, unknown> = {}) => ({
  id: 'p1', teamId: 'A', owner: 'u', eventId: 'ev1', categoryId: 'c', locationId: 'l',
  title: 'Beer', price: 3, createdBy: 'u', updatedBy: 'u', ...over,
})

describe('the pull reply carries the team (#5900)', () => {
  let till: ReturnType<typeof makeDb>
  let cloud: ReturnType<typeof makeDb>
  let errorSpy: ReturnType<typeof vi.spyOn>

  /** The cloud's reply as pull.get.ts builds it. */
  const cloudReply = async (init: any, withTeam = true): Promise<PullReply> => {
    const reply = await collectConfigChanges(cloud.db, 'A', Number(init.query.since), { limit: init.query.limit, skip: init.query.skip, tables, tombstones })
    const team = withTeam ? await loadPullTeam(cloud.db, 'A', organization) : null
    return team ? { ...reply, team } : reply
  }
  const pull = (withTeam = true) => pullConfigChanges(till.db, {
    url: 'http://cloud/ingest', deviceId: 'till-1', deviceSecret: 's', tables, tombstones, organization,
    pullFetcher: async (_u, init: any) => cloudReply(init, withTeam),
  })
  const orgs = (d: ReturnType<typeof makeDb>) => d.sqlite.prepare('SELECT id, name, slug, personal, isDefault, createdAt FROM organization ORDER BY id').all() as any[]
  const writes = (d: ReturnType<typeof makeDb>) => (d.sqlite.prepare('SELECT count(*) AS n FROM org_writes').get() as any).n
  const productIds = (d: ReturnType<typeof makeDb>) => d.db.select().from(salesProducts).all().map(r => r.id).sort()
  const cursorRows = (d: ReturnType<typeof makeDb>) => d.sqlite.prepare('SELECT id, cursor, skip FROM sales_sync_pull_state').all()

  beforeEach(() => {
    vi.stubEnv('CROUTON_SALES_CLOUD_SYNC', '1')
    setClockOffset(0)
    till = makeDb()
    cloud = makeDb()
    cloud.sqlite.prepare('INSERT INTO organization (id, name, slug, logo, metadata, ownerId, createdAt) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .run('A', 'Fanfare Aalst', 'fanfare-aalst', 'logo.png', '{"x":1}', 'owner-1', Math.floor(T0 / 1000))
    cloud.db.insert(salesEvents).values({ id: 'ev1', teamId: 'A', owner: 'u', title: 'Fest', slug: 'fest', status: 'draft', createdBy: 'u', updatedBy: 'u', createdAt: new Date(T0), updatedAt: new Date(T0) } as any).run()
    cloud.db.insert(salesProducts).values({ ...product(), updatedAt: new Date(T0) } as any).run()
    errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
  })

  afterEach(() => {
    errorSpy.mockRestore()
    vi.unstubAllEnvs()
  })

  it('T1: loadPullTeam returns exactly id, name and slug of the team, and null for an unknown team', async () => {
    const team = await loadPullTeam(cloud.db, 'A', organization)
    expect(team).toEqual({ id: 'A', name: 'Fanfare Aalst', slug: 'fanfare-aalst' })
    expect(Object.keys(team!).sort()).toEqual(['id', 'name', 'slug'])
    expect(await loadPullTeam(cloud.db, 'nope', organization)).toBeNull()
  })

  it('T2: an empty till gets the organization row, follows a rename, and writes nothing when unchanged', async () => {
    await pull()
    const [row] = orgs(till)
    expect(orgs(till)).toHaveLength(1)
    expect(row).toMatchObject({ id: 'A', name: 'Fanfare Aalst', slug: 'fanfare-aalst', personal: 0, isDefault: 0 })
    // The SQL has no createdAt default: Drizzle's $default filled it.
    expect(row.createdAt).toBeGreaterThan(0)
    expect(productIds(till)).toEqual(['p1'])
    expect(writes(till)).toBe(1)

    cloud.sqlite.prepare('UPDATE organization SET name = ?, slug = ? WHERE id = ?').run('Fanfare Aalst vzw', 'fanfare-aalst-vzw', 'A')
    await pull()
    expect(orgs(till)).toMatchObject([{ id: 'A', name: 'Fanfare Aalst vzw', slug: 'fanfare-aalst-vzw' }])
    expect(writes(till)).toBe(2)

    await pull()
    expect(writes(till)).toBe(2)
  })

  it('T3: a till holding another team applies nothing, keeps its cursor, does not throw and logs once', async () => {
    till.sqlite.prepare('INSERT INTO organization (id, name, slug, createdAt) VALUES (?, ?, ?, ?)').run('B', 'Harmonie Gent', 'harmonie-gent', 1)
    till.sqlite.prepare('INSERT INTO sales_sync_pull_state (id, cursor, skip, updated_at) VALUES (?, ?, ?, ?)').run('till-1', 5, 0, 1)
    const before = cursorRows(till)

    await expect(pull()).resolves.toBeDefined()
    await expect(pull()).resolves.toBeDefined()

    expect(productIds(till)).toEqual([])
    expect(orgs(till).map(o => o.id)).toEqual(['B'])
    expect(writes(till)).toBe(1) // only the seed insert above
    expect(cursorRows(till)).toEqual(before)
    expect(errorSpy).toHaveBeenCalledTimes(1)
    expect(String(errorSpy.mock.calls[0]![0])).toContain('"Harmonie Gent"')
    expect(String(errorSpy.mock.calls[0]![0])).toContain('"Fanfare Aalst"')
    expect(String(errorSpy.mock.calls[0]![0])).toContain('Moving a till to another team')
  })

  it('T3: a reply without team still applies the menu as today', async () => {
    await pull(false)
    expect(productIds(till)).toEqual(['p1'])
    expect(orgs(till)).toEqual([])
    expect(cursorRows(till)).toHaveLength(1)
  })
})
