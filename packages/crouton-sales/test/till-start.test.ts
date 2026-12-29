/**
 * #5952 — the till's own start answer. Only a paired till (cloud sync on AND a
 * device id) answers `{ teamSlug, eventSlug }`; anywhere else it is null (the
 * route's 404). Real SQLite with crouton-auth's real `organization` table
 * (needs packages/crouton-auth/dist, like config-pull-team.test.ts).
 */
import Database from 'better-sqlite3'
import { drizzle } from 'drizzle-orm/better-sqlite3'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { organization } from '@fyit/crouton-auth/server/database/schema/auth'
import { resolveTillStart } from '../server/utils/till-start'
import { salesEvents } from '../collections/events/server/database/schema'

const DEVICE_ID = 'device:till-secret-id-42'
const DEVICE_SECRET = 'very-secret-device-secret'

function makeDb({ withOrg = true } = {}) {
  const sqlite = new Database(':memory:')
  sqlite.exec(`
    CREATE TABLE sales_events (id TEXT PRIMARY KEY, teamId TEXT NOT NULL, owner TEXT NOT NULL, title TEXT NOT NULL, slug TEXT NOT NULL, description TEXT, eventType TEXT, startDate INTEGER, endDate INTEGER, status TEXT NOT NULL, isCurrent INTEGER, requiresClient INTEGER, helperPin TEXT, currency TEXT, metadata TEXT, archivedAt INTEGER, createdAt INTEGER NOT NULL, updatedAt INTEGER NOT NULL, createdBy TEXT NOT NULL, updatedBy TEXT NOT NULL);
    CREATE TABLE organization (id TEXT PRIMARY KEY NOT NULL, name TEXT NOT NULL, slug TEXT NOT NULL UNIQUE, logo TEXT, metadata TEXT, personal INTEGER NOT NULL DEFAULT 0, isDefault INTEGER NOT NULL DEFAULT 0, ownerId TEXT, createdAt INTEGER NOT NULL);
  `)
  const db = drizzle(sqlite)
  if (withOrg) {
    sqlite.prepare('INSERT INTO organization (id, name, slug, createdAt) VALUES (?, ?, ?, ?)').run('A', 'Fanfare Aalst', 'fanfare-aalst', 1)
  }
  db.insert(salesEvents).values({
    id: 'ev1', teamId: 'A', owner: 'u', title: 'Fest', slug: 'kermis', status: 'active', isCurrent: true,
    createdBy: 'u', updatedBy: 'u', createdAt: new Date(1), updatedAt: new Date(1),
  } as any).run()
  return db
}

describe('resolveTillStart (#5952)', () => {
  // covers: T1
  it('is null with no env, with sync on but no device id, and with a device id but sync off', async () => {
    const db = makeDb()
    expect(await resolveTillStart(db, {}, organization)).toBeNull()
    expect(await resolveTillStart(db, { CROUTON_SALES_CLOUD_SYNC: '1' }, organization)).toBeNull()
    expect(await resolveTillStart(db, { CROUTON_SALES_DEVICE_ID: DEVICE_ID }, organization)).toBeNull()
    expect(await resolveTillStart(db, { FANFARE_DEVICE_ID: DEVICE_ID, CROUTON_SALES_CLOUD_SYNC: '0' }, organization)).toBeNull()
  })

  // covers: T1
  it.each([
    ['FANFARE_DEVICE_ID', { CROUTON_SALES_CLOUD_SYNC: '1', FANFARE_DEVICE_ID: DEVICE_ID }],
    ['CROUTON_SALES_DEVICE_ID', { CROUTON_SALES_CLOUD_SYNC: 'true', CROUTON_SALES_DEVICE_ID: DEVICE_ID }],
  ])('a paired till (%s) answers exactly { teamSlug, eventSlug }', async (_name, env) => {
    const db = makeDb()
    const result = await resolveTillStart(db, { ...env, CROUTON_SALES_DEVICE_SECRET: DEVICE_SECRET }, organization)
    expect(result).toEqual({ teamSlug: 'fanfare-aalst', eventSlug: 'kermis' })
    expect(Object.keys(result!).sort()).toEqual(['eventSlug', 'teamSlug'])
    const json = JSON.stringify(result)
    expect(json).not.toContain(DEVICE_ID)
    expect(json).not.toContain(DEVICE_SECRET)
  })

  // covers: T1 — the real route handler: 404 off-till, the answer on a till
  describe('GET /api/crouton-sales/till', () => {
    afterEach(() => {
      vi.unstubAllEnvs()
      vi.unstubAllGlobals()
    })
    async function loadHandler(db: any) {
      vi.stubGlobal('defineEventHandler', (fn: any) => fn)
      vi.stubGlobal('createError', (o: any) => Object.assign(new Error(o.statusText), { statusCode: o.status }))
      vi.stubGlobal('useDB', () => db)
      vi.resetModules()
      return (await import('../server/api/crouton-sales/till.get')).default as any
    }

    it('answers 404 when this is not a paired till (Cloudflare, dev box)', async () => {
      vi.stubEnv('CROUTON_SALES_CLOUD_SYNC', '')
      vi.stubEnv('CROUTON_SALES_DEVICE_ID', '')
      vi.stubEnv('FANFARE_DEVICE_ID', '')
      const handler = await loadHandler(makeDb())
      await expect(handler({})).rejects.toMatchObject({ statusCode: 404 })
    })

    it('answers { teamSlug, eventSlug } on a paired till', async () => {
      vi.stubEnv('CROUTON_SALES_CLOUD_SYNC', '1')
      vi.stubEnv('CROUTON_SALES_DEVICE_ID', DEVICE_ID)
      const handler = await loadHandler(makeDb())
      expect(await handler({})).toEqual({ teamSlug: 'fanfare-aalst', eventSlug: 'kermis' })
    })
  })

  // covers: T1
  it('with no organization row yet, teamSlug (and eventSlug) is null', async () => {
    const db = makeDb({ withOrg: false })
    const env = { CROUTON_SALES_CLOUD_SYNC: '1', CROUTON_SALES_DEVICE_ID: DEVICE_ID }
    expect(await resolveTillStart(db, env, organization)).toEqual({ teamSlug: null, eventSlug: null })
  })
})
