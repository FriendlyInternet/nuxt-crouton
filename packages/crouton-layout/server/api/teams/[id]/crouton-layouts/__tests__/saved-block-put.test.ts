// @vitest-environment node
/**
 * #6070 — `PUT /api/teams/[id]/crouton-layouts/[layoutId]` for saved blocks.
 *
 * T1: replacing a saved block keeps name + meta, stores the cleaned tree, moves updatedAt.
 * T2: unknown id / another team's id → 404, nothing written.
 * T3: `requireCan('pages:edit')` refuses → 403, row unchanged.
 * T4: a tree with breakpoints → 400.
 * T5: the block inside itself (directly or through another saved block) → 400.
 * T6: an invalid tree → 400.
 * T7: `default` keeps the member-level upsert, no `requireCan`.
 *
 * The real handler runs against a REAL in-memory SQLite `layout_configs` table
 * (same harness as saved-blocks.test.ts). Only the team lookup and the permission
 * check are mocked (crouton-auth is tested on its own).
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import Database from 'better-sqlite3'
import { drizzle } from 'drizzle-orm/better-sqlite3'
import { generateSQLiteDrizzleJson, generateSQLiteMigration } from 'drizzle-kit/api'
import * as schema from '../../../../../database/schema/layoutConfigs'
import { layoutConfigs } from '../../../../../database/schema/layoutConfigs'

type Ev = { teamId: string, layoutId: string, allow?: boolean }

const mocks = vi.hoisted(() => {
  const createErr = (o: { status: number, statusText?: string }) =>
    Object.assign(new Error(o.statusText ?? 'error'), { status: o.status, statusCode: o.status })
  return {
    createErr,
    resolveTeamAndCheckMembership: vi.fn(async (event: { teamId: string }) => ({ team: { id: event.teamId } })),
    requireCan: vi.fn(async (event: { teamId: string, allow?: boolean }, _action: string) => {
      if (!event.allow) throw createErr({ status: 403 })
      return { team: { id: event.teamId } }
    }),
  }
})

vi.mock('@fyit/crouton-auth/server/utils/team', () => ({
  resolveTeamAndCheckMembership: mocks.resolveTeamAndCheckMembership,
}))
vi.mock('@fyit/crouton-auth/server/utils/team-auth', () => ({
  requireCan: mocks.requireCan,
}))

let db: ReturnType<typeof drizzle>
let body: unknown

// The real `nuxt/server` module (#6123); only the body and the route param are steered.
vi.mock('nuxt/server', async orig => ({
  ...(await orig<typeof import('nuxt/server')>()),
  readBody: async () => body,
  getRouterParam: (e: Ev) => e.layoutId
}))
vi.stubGlobal('useDB', () => db)

type Handler = (event: Ev) => Promise<any>
const handler = async () => (await import('../[layoutId].put')).default as unknown as Handler
const put = async (layoutId: string, tree: unknown, opts: { teamId?: string, allow?: boolean } = {}) => {
  body = { tree }
  return (await handler())({ teamId: opts.teamId ?? 'team-a', layoutId, allow: opts.allow ?? true })
}
const status = async (p: Promise<unknown>) => p.then(() => 200, (e: { status?: number }) => e.status)

beforeEach(async () => {
  const sqlite = new Database(':memory:')
  const statements = await generateSQLiteMigration(await generateSQLiteDrizzleJson({}), await generateSQLiteDrizzleJson(schema))
  for (const s of statements) sqlite.exec(s)
  db = drizzle(sqlite)
  body = undefined
  mocks.requireCan.mockClear()
  mocks.resolveTeamAndCheckMembership.mockClear()
})

const leaf = (blockId: string) => ({ type: 'leaf', blockId })
const tree = (root: unknown) => ({ renderer: 'panes', root })
const nested = (ref: string, inner: unknown = tree(leaf('x'))) => ({ type: 'nested', ref, layout: inner })

const seed = (id: string, teamId: string, t: Record<string, unknown>, name = 'Planning') =>
  db.insert(layoutConfigs).values({
    id, teamId, name, renderer: 'panes', tree: t,
    createdAt: new Date('2020-01-01'), updatedAt: new Date('2020-01-01'),
  }).run()
const row = (id: string, teamId = 'team-a') =>
  db.select().from(layoutConfigs).all().find(r => r.id === id && r.teamId === teamId)

const meta = { icon: 'i-lucide-calendar', description: 'Mine' }

describe('T1 — replace a saved block', () => {
  // covers: T1
  it('keeps name and meta, stores the cleaned tree, and moves updatedAt', async () => {
    seed('saved-block-1', 'team-a', { ...tree(leaf('a')), meta })
    const out = await put('saved-block-1', tree({ ...leaf('b'), junk: 1 }))
    expect(out).toEqual({ ok: true })
    const r = row('saved-block-1')!
    expect(r.name).toBe('Planning')
    expect(r.tree).toEqual({ renderer: 'panes', root: { type: 'leaf', blockId: 'b' }, meta })
    expect(r.updatedAt.getTime()).toBeGreaterThan(new Date('2020-01-01').getTime())
    expect(db.select().from(layoutConfigs).all()).toHaveLength(1)
  })
})

describe('T2 — unknown ids', () => {
  // covers: T2
  it('404s an unknown saved-block id and inserts nothing', async () => {
    seed('saved-block-1', 'team-a', { ...tree(leaf('a')), meta })
    expect(await status(put('saved-block-nope', tree(leaf('b'))))).toBe(404)
    expect(db.select().from(layoutConfigs).all().map(r => r.id)).toEqual(['saved-block-1'])
  })

  // covers: T2
  it('404s another team\'s saved block and leaves it unchanged', async () => {
    seed('saved-block-b', 'team-b', { ...tree(leaf('a')), meta })
    const before = row('saved-block-b', 'team-b')
    expect(await status(put('saved-block-b', tree(leaf('b')), { teamId: 'team-a' }))).toBe(404)
    expect(row('saved-block-b', 'team-b')).toEqual(before)
    expect(db.select().from(layoutConfigs).all()).toHaveLength(1)
  })
})

describe('T3 — permission', () => {
  // covers: T3
  it('403s when requireCan refuses, asks for pages:edit, row unchanged', async () => {
    seed('saved-block-1', 'team-a', { ...tree(leaf('a')), meta })
    const before = row('saved-block-1')
    expect(await status(put('saved-block-1', tree(leaf('b')), { allow: false }))).toBe(403)
    expect(mocks.requireCan).toHaveBeenCalledWith(expect.anything(), 'pages:edit')
    expect(row('saved-block-1')).toEqual(before)
  })
})

describe('T4 — breakpoints', () => {
  // covers: T4
  it('400s a tree with breakpoints, with and without exactBreakpoints', async () => {
    seed('saved-block-1', 'team-a', { ...tree(leaf('a')), meta })
    const before = row('saved-block-1')
    const bp = { ...tree(leaf('b')), breakpoints: [{ minWidth: 720, root: leaf('c') }] }
    expect(await status(put('saved-block-1', bp))).toBe(400)
    expect(await status(put('saved-block-1', { ...bp, exactBreakpoints: true }))).toBe(400)
    expect(row('saved-block-1')).toEqual(before)
  })
})

describe('T5 — self-reference', () => {
  // covers: T5
  it('400s the block directly inside itself, also deep inside a split', async () => {
    seed('saved-block-1', 'team-a', { ...tree(leaf('a')), meta })
    const before = row('saved-block-1')
    expect(await status(put('saved-block-1', tree(nested('saved-block-1'))))).toBe(400)
    const deep = tree({ type: 'split', direction: 'horizontal', children: [
      leaf('a'),
      { type: 'split', direction: 'vertical', children: [leaf('b'), nested('saved-block-1')] },
    ] })
    expect(await status(put('saved-block-1', deep))).toBe(400)
    expect(row('saved-block-1')).toEqual(before)
  })

  // covers: T5
  it('400s the block inside itself through another saved block', async () => {
    seed('saved-block-1', 'team-a', { ...tree(leaf('a')), meta })
    seed('saved-block-2', 'team-a', tree(nested('saved-block-1')), 'Other')
    const before = row('saved-block-1')
    expect(await status(put('saved-block-1', tree(nested('saved-block-2'))))).toBe(400)
    expect(row('saved-block-1')).toEqual(before)
  })

  // covers: T5
  it('accepts a different, non-looping saved block', async () => {
    seed('saved-block-1', 'team-a', { ...tree(leaf('a')), meta })
    seed('saved-block-2', 'team-a', tree(leaf('z')), 'Other')
    expect(await put('saved-block-1', tree(nested('saved-block-2')))).toEqual({ ok: true })
    expect((row('saved-block-1')!.tree as { root: { ref?: string } }).root.ref).toBe('saved-block-2')
  })
})

describe('T6 — invalid tree', () => {
  // covers: T6
  it('400s an invalid tree, row unchanged', async () => {
    seed('saved-block-1', 'team-a', { ...tree(leaf('a')), meta })
    const before = row('saved-block-1')
    expect(await status(put('saved-block-1', { renderer: 'panes', root: { type: 'leaf' } }))).toBe(400)
    expect(await status(put('saved-block-1', undefined))).toBe(400)
    expect(row('saved-block-1')).toEqual(before)
  })
})

describe('T7 — other ids keep the member-level upsert', () => {
  // covers: T7
  it('inserts default when missing and updates it when present, without requireCan', async () => {
    expect(await put('default', tree(leaf('a')), { allow: false })).toEqual({ ok: true })
    expect(row('default')).toMatchObject({ name: 'layout', tree: tree(leaf('a')) })
    expect(await put('default', tree(leaf('b')), { allow: false })).toEqual({ ok: true })
    expect(row('default')!.tree).toEqual(tree(leaf('b')))
    expect(db.select().from(layoutConfigs).all()).toHaveLength(1)
    expect(mocks.resolveTeamAndCheckMembership).toHaveBeenCalledTimes(2)
    expect(mocks.requireCan).not.toHaveBeenCalled()
  })
})
