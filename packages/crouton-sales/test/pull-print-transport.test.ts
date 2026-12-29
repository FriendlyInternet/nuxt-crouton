/**
 * The pull carries each event's print choice to the till, and the till's
 * drainer age back to the cloud (#6020). Real `pullConfigChanges` on two
 * in-memory SQLite databases; crouton-printing's real `printTransports` table.
 */
import Database from 'better-sqlite3'
import { drizzle } from 'drizzle-orm/better-sqlite3'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { organization } from '@fyit/crouton-auth/server/database/schema/auth'
import {
  applyPulledPrintTransports,
  collectConfigChanges,
  loadPullPrintTransports,
  loadPullTeam,
  localDrainerAge,
  pullConfigChanges,
  stampDrainerHeartbeat,
  type PullReply,
} from '../server/utils/sync-pull'
import { setClockOffset } from '../server/utils/sync-clock'
import { salesSyncTombstones } from '../server/database/schema'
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
    CREATE TABLE print_transports (event_id TEXT PRIMARY KEY, team_id TEXT, transport TEXT NOT NULL, last_spooler_poll_at TEXT, last_drainer_tick_at TEXT, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL);
    CREATE TABLE pt_writes (n INTEGER);
    CREATE TRIGGER pt_ins AFTER INSERT ON print_transports BEGIN INSERT INTO pt_writes VALUES (1); END;
    CREATE TRIGGER pt_upd AFTER UPDATE ON print_transports BEGIN INSERT INTO pt_writes VALUES (1); END;
  `)
  return { db: drizzle(sqlite), sqlite }
}

type Db = ReturnType<typeof makeDb>

const T0 = 1_700_000_000_000
const tables: any = { event: salesEvents, product: salesProducts }
const tombstones = salesSyncTombstones

const addTransport = (d: Db, eventId: string, teamId: string | null, transport: string, tick: string | null = null) =>
  d.sqlite.prepare('INSERT INTO print_transports (event_id, team_id, transport, last_drainer_tick_at, created_at, updated_at) VALUES (?, ?, ?, ?, 1, 1)')
    .run(eventId, teamId, transport, tick)
const rows = (d: Db) => d.sqlite.prepare('SELECT event_id AS eventId, team_id AS teamId, transport, last_drainer_tick_at AS tick FROM print_transports ORDER BY event_id').all() as any[]
const writes = (d: Db) => (d.sqlite.prepare('SELECT count(*) AS n FROM pt_writes').get() as any).n
const outboxCount = (d: Db) => (d.sqlite.prepare('SELECT count(*) AS n FROM sales_sync_outbox').get() as any).n
const cursorRows = (d: Db) => d.sqlite.prepare('SELECT id, cursor, skip FROM sales_sync_pull_state').all()

describe('the pull carries the print choice (#6020)', () => {
  let till: Db
  let cloud: Db
  let queries: any[]
  let warnSpy: ReturnType<typeof vi.spyOn>
  let errorSpy: ReturnType<typeof vi.spyOn>

  /** The cloud's reply as pull.get.ts builds it. */
  const cloudReply = async (init: any, withTransports = true): Promise<PullReply> => {
    queries.push(init.query)
    const reply = await collectConfigChanges(cloud.db, 'A', Number(init.query.since), { limit: init.query.limit, skip: init.query.skip, tables, tombstones })
    const team = await loadPullTeam(cloud.db, 'A', organization)
    return {
      ...reply,
      ...(team ? { team } : {}),
      ...(withTransports ? { printTransports: await loadPullPrintTransports(cloud.db, 'A') } : {}),
    }
  }
  const pull = (withTransports = true) => pullConfigChanges(till.db, {
    url: 'http://cloud/ingest', deviceId: 'till-1', deviceSecret: 's', tables, tombstones, organization,
    pullFetcher: async (_u, init: any) => cloudReply(init, withTransports),
  })

  beforeEach(() => {
    vi.stubEnv('CROUTON_SALES_CLOUD_SYNC', '1')
    setClockOffset(0)
    queries = []
    till = makeDb()
    cloud = makeDb()
    cloud.sqlite.prepare('INSERT INTO organization (id, name, slug, createdAt) VALUES (?, ?, ?, ?)').run('A', 'Fanfare Aalst', 'fanfare-aalst', 1)
    warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})
    errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
  })

  afterEach(() => {
    warnSpy.mockRestore()
    errorSpy.mockRestore()
    vi.unstubAllEnvs()
  })

  // covers: T1
  it('T1: the cloud lists only the team\'s rows, each with only eventId and transport', async () => {
    addTransport(cloud, 'ev1', 'A', 'local-drainer', '2026-12-29T10:00:00.000Z')
    addTransport(cloud, 'ev2', 'A', 'none')
    addTransport(cloud, 'ev3', 'B', 'local-drainer')
    addTransport(cloud, 'ev4', null, 'local-drainer')
    const list = await loadPullPrintTransports(cloud.db, 'A')
    expect(list.sort((a, b) => a.eventId.localeCompare(b.eventId))).toEqual([
      { eventId: 'ev1', transport: 'local-drainer' },
      { eventId: 'ev2', transport: 'none' },
    ])
    for (const item of list) expect(Object.keys(item).sort()).toEqual(['eventId', 'transport'])
  })

  // covers: T2
  it('T2: the till adds a missing row, changes a different one, leaves an equal one and its heartbeat alone', async () => {
    addTransport(cloud, 'ev1', 'A', 'local-drainer')
    addTransport(cloud, 'ev2', 'A', 'local-drainer')
    addTransport(cloud, 'ev3', 'A', 'router-spooler')
    addTransport(till, 'ev2', 'A', 'router-spooler', '2026-12-29T09:00:00.000Z')
    addTransport(till, 'ev3', 'A', 'router-spooler', '2026-12-29T08:00:00.000Z')
    const seeded = writes(till)

    await pull()
    const first = cursorRows(till)
    expect(rows(till)).toEqual([
      { eventId: 'ev1', teamId: 'A', transport: 'local-drainer', tick: null },
      { eventId: 'ev2', teamId: 'A', transport: 'local-drainer', tick: '2026-12-29T09:00:00.000Z' },
      { eventId: 'ev3', teamId: 'A', transport: 'router-spooler', tick: '2026-12-29T08:00:00.000Z' },
    ])
    expect(writes(till) - seeded).toBe(2) // ev1 added, ev2 changed; ev3 equal → not written
    expect(outboxCount(till)).toBe(0)

    // A second pull with the same list writes nothing and leaves the cursor as the config pull set it.
    await pull()
    expect(writes(till) - seeded).toBe(2)
    expect(cursorRows(till)).toEqual(first)
    expect(outboxCount(till)).toBe(0)
  })

  // covers: T3
  it('T3: no list keeps the rows; an event not in the list keeps its row; an unknown value is skipped', async () => {
    addTransport(till, 'ev1', 'A', 'local-drainer')
    addTransport(till, 'ev9', 'A', 'none')
    await pull(false)
    expect(rows(till).map(r => [r.eventId, r.transport])).toEqual([['ev1', 'local-drainer'], ['ev9', 'none']])

    addTransport(cloud, 'ev1', 'A', 'router-spooler')
    addTransport(cloud, 'ev2', 'A', 'laser')
    await pull()
    expect(rows(till).map(r => [r.eventId, r.transport])).toEqual([['ev1', 'router-spooler'], ['ev9', 'none']])

    // Garbage in the list is skipped, not thrown.
    expect(await applyPulledPrintTransports(till.db, [null, {}, { eventId: 'x', transport: 'laser' }], 'A')).toBe(0)
    expect(await applyPulledPrintTransports(till.db, 'nope', 'A')).toBe(0)
  })

  // covers: T3
  it('T3: a till holding another team\'s organization applies nothing', async () => {
    till.sqlite.prepare('INSERT INTO organization (id, name, slug, createdAt) VALUES (?, ?, ?, ?)').run('B', 'Harmonie Gent', 'harmonie-gent', 1)
    addTransport(cloud, 'ev1', 'A', 'local-drainer')
    await pull()
    expect(rows(till)).toEqual([])
    expect(writes(till)).toBe(0)
  })

  // covers: T4
  it('T4: drainerAge stamps only the team\'s local-drainer rows, throttled against the tick', async () => {
    const now = new Date('2026-12-29T12:00:00.000Z')
    addTransport(cloud, 'ev1', 'A', 'local-drainer')
    addTransport(cloud, 'ev2', 'A', 'router-spooler')
    addTransport(cloud, 'ev3', 'B', 'local-drainer')

    expect(await stampDrainerHeartbeat(cloud.db, 'A', '2000', now)).toBe(1)
    const tick = (id: string) => rows(cloud).find(r => r.eventId === id)!.tick
    expect(tick('ev1')).toBe('2026-12-29T11:59:58.000Z')
    expect(tick('ev2')).toBeNull()
    expect(tick('ev3')).toBeNull()

    // Not again within 30 s.
    expect(await stampDrainerHeartbeat(cloud.db, 'A', 0, new Date(now.getTime() + 10_000))).toBe(0)
    expect(tick('ev1')).toBe('2026-12-29T11:59:58.000Z')
    // Fresh tick after 30 s.
    expect(await stampDrainerHeartbeat(cloud.db, 'A', 0, new Date(now.getTime() + 40_000))).toBe(1)
    expect(tick('ev1')).toBe('2026-12-29T12:00:40.000Z')
    // An older tick (a second Pi stopped printing) never replaces a newer one.
    expect(await stampDrainerHeartbeat(cloud.db, 'A', 3_600_000, new Date(now.getTime() + 50_000))).toBe(0)
    expect(tick('ev1')).toBe('2026-12-29T12:00:40.000Z')
  })

  // covers: T4
  it('T4: a 10-minute age sent twice 5 s apart writes once', async () => {
    addTransport(cloud, 'ev1', 'A', 'local-drainer')
    const before = writes(cloud)
    const now = new Date('2026-12-29T12:00:00.000Z')
    expect(await stampDrainerHeartbeat(cloud.db, 'A', 600000, now)).toBe(1)
    expect(await stampDrainerHeartbeat(cloud.db, 'A', 600000, new Date(now.getTime() + 5_000))).toBe(0)
    expect(writes(cloud) - before).toBe(1)
  })

  // covers: T4
  it('T4: missing, empty, negative, text, far too large or an array stamp nothing and do not throw', async () => {
    addTransport(cloud, 'ev1', 'A', 'local-drainer')
    for (const bad of [undefined, null, '', -1, '-1', 'abc', 1e300, 9e15, ['1', '2']]) {
      await expect(stampDrainerHeartbeat(cloud.db, 'A', bad)).resolves.toBe(0)
    }
    expect(rows(cloud)[0].tick).toBeNull()
    expect(writes(cloud)).toBe(1) // only the seed insert
  })

  // covers: T6
  it('T6: the till sends drainerAge from its newest local-drainer tick, and leaves it out when it has none', async () => {
    await pull()
    expect(queries.at(-1)).not.toHaveProperty('drainerAge')

    const now = Date.parse('2026-12-29T12:00:00.000Z')
    addTransport(till, 'ev1', 'A', 'local-drainer', '2026-12-29T11:59:00.000Z')
    addTransport(till, 'ev2', 'A', 'local-drainer', '2026-12-29T11:58:00.000Z')
    addTransport(till, 'ev3', 'A', 'router-spooler', '2026-12-29T11:59:59.000Z')
    expect(await localDrainerAge(till.db, now)).toBe(60_000)

    const newest = Date.parse('2026-12-29T11:59:00.000Z')
    const lower = Date.now() - newest
    await pull()
    const upper = Date.now() - newest
    const age = queries.at(-1).drainerAge
    expect(typeof age).toBe('number')
    expect(age).toBeGreaterThanOrEqual(lower)
    expect(age).toBeLessThanOrEqual(upper)
  })

  // covers: T6
  it('T6: no local-drainer tick gives no age', async () => {
    addTransport(till, 'ev1', 'A', 'local-drainer')
    addTransport(till, 'ev2', 'A', 'router-spooler', '2026-12-29T11:59:59.000Z')
    expect(await localDrainerAge(till.db)).toBeUndefined()
  })
})
