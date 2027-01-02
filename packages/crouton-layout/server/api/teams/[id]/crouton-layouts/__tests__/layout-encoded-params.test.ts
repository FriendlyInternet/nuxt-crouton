// @vitest-environment node
/**
 * #6123 — the layout routes import their Nuxt server helpers from `nuxt/server`
 * and read the layout id with `{ decode: true }`, so an encoded address still
 * reaches the lookup decoded on any server runtime.
 *
 * The REAL handlers and the real `getRouterParam` from `nuxt/server` run against a
 * REAL in-memory SQLite `layout_configs` table (as in saved-blocks.test.ts); only
 * the team lookup and the body are faked.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import Database from 'better-sqlite3'
import { drizzle } from 'drizzle-orm/better-sqlite3'
import { generateSQLiteDrizzleJson, generateSQLiteMigration } from 'drizzle-kit/api'
import * as schema from '../../../../../database/schema/layoutConfigs'
import { layoutConfigs } from '../../../../../database/schema/layoutConfigs'

vi.mock('@fyit/crouton-auth/server/utils/team', () => ({
  resolveTeamAndCheckMembership: async () => ({ team: { id: 'team-a' } })
}))
vi.mock('@fyit/crouton-auth/server/utils/team-auth', () => ({
  requireCan: async () => ({ team: { id: 'team-a' } })
}))

const TREE = { renderer: 'panes', root: { type: 'leaf', blockId: 'x' } }

vi.mock('nuxt/server', async orig => ({
  ...(await orig<typeof import('nuxt/server')>()),
  readBody: async () => ({ tree: { renderer: 'panes', root: { type: 'leaf', blockId: 'y' } } })
}))

let db: ReturnType<typeof drizzle>
vi.stubGlobal('useDB', () => db)

beforeEach(async () => {
  const sqlite = new Database(':memory:')
  const statements = await generateSQLiteMigration(await generateSQLiteDrizzleJson({}), await generateSQLiteDrizzleJson(schema))
  for (const s of statements) sqlite.exec(s)
  db = drizzle(sqlite)
  await db.insert(layoutConfigs).values({ id: 'seed:x', teamId: 'team-a', name: 'layout', renderer: 'panes', tree: TREE })
})

const ev = () => ({ context: { params: { id: 'team-a', layoutId: 'seed%3Ax' } } }) as any
const load = async (p: string) => (await import(/* @vite-ignore */ p)).default as (e: any) => Promise<any>
const rows = async () => (await db.select().from(layoutConfigs)).map(r => ({ id: r.id, tree: r.tree }))

describe('an encoded layout id reaches the lookup decoded (#6123)', () => {
  // covers: T5
  it('GET seed%3Ax returns the seed:x row', async () => {
    const row = await (await load('../[layoutId].get'))(ev())
    expect(row?.id).toBe('seed:x')
  })

  // covers: T5
  it('PUT seed%3Ax updates the seed:x row and adds none', async () => {
    await (await load('../[layoutId].put'))(ev())
    const all = await rows()
    expect(all.map(r => r.id)).toEqual(['seed:x'])
    expect((all[0]!.tree as any).root.blockId).toBe('y')
  })
})
