// #4312 — runs the GENERATED delete<Item> query against an in-memory fake db, so the owner rule
// is checked in the code that ships (not by string-matching the template).
// A member deleting a teammate's row gets 403 (the client shows an error toast); a row that is
// really gone — or lives in another team — stays a quiet 404 (the client treats it as "already gone").
import { describe, it, expect, beforeAll, beforeEach } from 'vitest'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { generateQueries } from '../../../lib/generators/database-queries.ts'
import { apiEndpointData } from '../../fixtures/sample-data.mjs'

type Row = { id: string, teamId: string, owner: string }
type Pred = (row: Row) => boolean

let rows: Row[] = []
let dbCalls = 0

const seed = (): Row[] => [
  { id: 'mine', teamId: 't1', owner: 'u1' },
  { id: 'theirs', teamId: 't1', owner: 'u2' },
  { id: 'other-team', teamId: 't2', owner: 'u2' },
]

const fake = {
  eq: (col: string, v: unknown): Pred => (row: any) => row[col] === v,
  and: (...ps: Pred[]): Pred => row => ps.every(p => p(row)),
  tables: { shopProducts: new Proxy({}, { get: (_t, col) => String(col) }) },
  createError: ({ status, statusText }: { status: number, statusText: string }) =>
    Object.assign(new Error(statusText), { status, statusText }),
  useDB: () => ({
    delete: () => ({
      where: (p: Pred) => ({
        returning: async () => {
          dbCalls++
          const hit = rows.filter(p)
          rows = rows.filter(r => !p(r))
          return hit
        },
      }),
    }),
    select: () => ({
      from: () => ({
        where: (p: Pred) => ({
          limit: async (n: number) => {
            dbCalls++
            return rows.filter(p).slice(0, n).map(r => ({ id: r.id }))
          },
        }),
      }),
    }),
  }),
}

let deleteShopProduct: (id: string, teamId: string, userId: string, options?: { seesAll?: boolean }) => Promise<unknown>

beforeAll(async () => {
  const src = generateQueries({ ...apiEndpointData }, null)
  const start = src.indexOf('export async function deleteShopProduct(')
  expect(start).toBeGreaterThan(-1)
  const end = src.indexOf('\n}', start)
  const fn = src.slice(start, end + 2)
  const dir = mkdtempSync(join(tmpdir(), 'crouton-delete-'))
  const file = join(dir, 'delete-query.ts')
  writeFileSync(file, `const { useDB, tables, eq, and, createError } = (globalThis as any).__q\n${fn}\n`)
  ;(globalThis as any).__q = fake
  deleteShopProduct = (await import(pathToFileURL(file).href)).deleteShopProduct
})

beforeEach(() => {
  rows = seed()
  dbCalls = 0
})

const ids = () => rows.map(r => r.id).sort()

describe('generated delete<Item> owner rule (#4312)', () => {
  // covers: T1
  it('own row → deleted, { success: true }, one query', async () => {
    await expect(deleteShopProduct('mine', 't1', 'u1')).resolves.toEqual({ success: true })
    expect(ids()).toEqual(['other-team', 'theirs'])
    expect(dbCalls).toBe(1)
  })

  // covers: T1
  it("teammate's row without seesAll → 403, row still there", async () => {
    await expect(deleteShopProduct('theirs', 't1', 'u1')).rejects.toMatchObject({
      status: 403,
      statusText: 'ShopProduct can only be deleted by its owner',
    })
    expect(ids()).toEqual(['mine', 'other-team', 'theirs'])
  })

  // covers: T1
  it("missing row or another team's row → 404", async () => {
    await expect(deleteShopProduct('ghost', 't1', 'u1')).rejects.toMatchObject({ status: 404 })
    await expect(deleteShopProduct('other-team', 't1', 'u1')).rejects.toMatchObject({ status: 404 })
    expect(ids()).toEqual(['mine', 'other-team', 'theirs'])
  })

  // covers: T1
  it("with seesAll → teammate's row deleted, one query", async () => {
    await expect(deleteShopProduct('theirs', 't1', 'u1', { seesAll: true })).resolves.toEqual({ success: true })
    expect(ids()).toEqual(['mine', 'other-team'])
    expect(dbCalls).toBe(1)
  })

  // covers: T1
  it('with seesAll a miss → 404 with no lookup', async () => {
    await expect(deleteShopProduct('ghost', 't1', 'u1', { seesAll: true })).rejects.toMatchObject({ status: 404 })
    expect(dbCalls).toBe(1)
  })
})
