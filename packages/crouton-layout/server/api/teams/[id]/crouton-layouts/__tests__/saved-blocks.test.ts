// @vitest-environment node
/**
 * #5338 — saved blocks: `POST` / `GET /api/teams/[id]/crouton-layouts`.
 *
 * T2: POST saves a `saved-block-…` row with the name, `tree.meta.{icon,description}`
 *     and a cleaned tree, and returns `{ id, name, icon, description }`; a missing
 *     name, a bad icon or an invalid tree is a 400.
 * T3: GET returns only this team's `saved-block-` rows (not another team's, not
 *     `default`), newest first, with `meta` lifted to `icon` / `description`.
 *
 * The real handlers run against a REAL in-memory SQLite `layout_configs` table built
 * from this package's schema (as in layoutConfigs.test.ts), so the team filter and
 * the `saved-block-%` match are real SQL. Only the team lookup is mocked: it answers
 * with the team the fake event names (crouton-auth is tested on its own).
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import Database from 'better-sqlite3'
import { drizzle } from 'drizzle-orm/better-sqlite3'
import { generateSQLiteDrizzleJson, generateSQLiteMigration } from 'drizzle-kit/api'
import * as schema from '../../../../../database/schema/layoutConfigs'
import { layoutConfigs } from '../../../../../database/schema/layoutConfigs'

vi.mock('@fyit/crouton-auth/server/utils/team', () => ({
  resolveTeamAndCheckMembership: async (event: { teamId: string }) => ({ team: { id: event.teamId } }),
}))

let db: ReturnType<typeof drizzle>
let body: unknown

vi.stubGlobal('defineEventHandler', (fn: unknown) => fn)
vi.stubGlobal('readBody', async () => body)
vi.stubGlobal('useDB', () => db)
vi.stubGlobal('createError', (o: { status: number, statusText?: string }) =>
  Object.assign(new Error(o.statusText ?? 'error'), { status: o.status, statusCode: o.status }))

type Handler = (event: { teamId: string }) => Promise<any>
const load = async (path: string) => (await import(/* @vite-ignore */ path)).default as Handler
const post = (teamId = 'team-a') => load('../index.post').then(h => h({ teamId }))
const list = (teamId = 'team-a') => load('../index.get').then(h => h({ teamId }))
const status = async (p: Promise<unknown>) => p.then(() => 200, (e: { status?: number }) => e.status)

beforeEach(async () => {
  const sqlite = new Database(':memory:')
  const statements = await generateSQLiteMigration(await generateSQLiteDrizzleJson({}), await generateSQLiteDrizzleJson(schema))
  for (const s of statements) sqlite.exec(s)
  db = drizzle(sqlite)
  body = undefined
})

const box = {
  renderer: 'panes',
  root: { type: 'split', direction: 'horizontal', children: [
    { type: 'leaf', blockId: 'bookings-calendar', source: 'bookings', junk: 1 },
    { type: 'leaf', blockId: 'bookings-list', source: 'bookings' },
  ] },
  sources: { bookings: { options: { scope: 'personal' } } },
}
const cleanBox = {
  renderer: 'panes',
  root: { type: 'split', direction: 'horizontal', children: [
    { type: 'leaf', blockId: 'bookings-calendar', source: 'bookings' },
    { type: 'leaf', blockId: 'bookings-list', source: 'bookings' },
  ] },
  sources: { bookings: { options: { scope: 'personal' } } },
}

describe('T2 — POST saves a saved block', () => {
  // covers: T2
  it('saves a saved-block- row with name, meta and the cleaned tree, and returns it', async () => {
    body = { name: '  Planning  ', icon: 'i-lucide-calendar', description: ' My bookings ', tree: box }
    const out = await post()
    expect(out.id).toMatch(/^saved-block-[0-9a-f-]{36}$/)
    expect(out).toEqual({ id: out.id, name: 'Planning', icon: 'i-lucide-calendar', description: 'My bookings' })
    const rows = db.select().from(layoutConfigs).all()
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({ id: out.id, teamId: 'team-a', name: 'Planning', renderer: 'panes' })
    expect(rows[0]!.tree).toEqual({ ...cleanBox, meta: { icon: 'i-lucide-calendar', description: 'My bookings' } })
  })

  // covers: T2
  it('defaults the icon and omits an empty description', async () => {
    body = { name: 'P', description: '   ', tree: box }
    const out = await post()
    expect(out).toEqual({ id: out.id, name: 'P', icon: 'i-lucide-layout-template' })
    expect(db.select().from(layoutConfigs).all()[0]!.tree).toEqual({ ...cleanBox, meta: { icon: 'i-lucide-layout-template' } })
  })

  // covers: T2
  it('refuses a missing name, a bad icon or an invalid tree with 400 and writes nothing', async () => {
    const bad = [
      { tree: box },
      { name: '   ', tree: box },
      { name: 'x'.repeat(81), tree: box },
      { name: 'P', icon: 'lucide-calendar', tree: box },
      { name: 'P', icon: 'i-lucide-<script>', tree: box },
      { name: 'P', icon: `i-${'a'.repeat(63)}`, tree: box },
      { name: 'P', description: 'x'.repeat(201), tree: box },
      { name: 'P', tree: { renderer: 'panes', root: { type: 'leaf' } } },
      { name: 'P' },
    ]
    for (const b of bad) {
      body = b
      expect(await status(post()), JSON.stringify(b).slice(0, 60)).toBe(400)
    }
    expect(db.select().from(layoutConfigs).all()).toHaveLength(0)
  })
})

describe('T3 — GET lists the team\'s saved blocks', () => {
  const row = (id: string, teamId: string, name: string, createdAt: number, meta?: Record<string, string>) =>
    db.insert(layoutConfigs).values({ id, teamId, name, renderer: 'panes', tree: { ...cleanBox, ...(meta ? { meta } : {}) }, createdAt: new Date(createdAt * 1000), updatedAt: new Date() }).run()

  // covers: T3
  it('returns only this team\'s saved-block- rows, newest first, meta lifted', async () => {
    row('default', 'team-a', 'layout', 50)
    row('saved-block-old', 'team-a', 'Old', 10, { icon: 'i-lucide-star', description: 'first' })
    row('saved-block-new', 'team-a', 'New', 20)
    row('saved-block-other', 'team-b', 'Theirs', 30)
    expect(await list()).toEqual([
      { id: 'saved-block-new', name: 'New', icon: 'i-lucide-layout-template', tree: cleanBox },
      { id: 'saved-block-old', name: 'Old', icon: 'i-lucide-star', description: 'first', tree: cleanBox },
    ])
    expect((await list('team-b')).map((b: { id: string }) => b.id)).toEqual(['saved-block-other'])
  })

  // covers: T3
  it('skips a row whose tree fails the sanitizer, and lists what POST saved', async () => {
    db.insert(layoutConfigs).values({ id: 'saved-block-bad', teamId: 'team-a', name: 'Bad', renderer: 'panes', tree: { root: { type: 'nope' } } }).run()
    body = { name: 'P', icon: 'i-lucide-calendar', tree: box }
    const saved = await post()
    expect(await list()).toEqual([{ id: saved.id, name: 'P', icon: 'i-lucide-calendar', tree: cleanBox }])
  })
})
