// #5346 — runs the GENERATED get<Name>BySlug (with its three user joins in place) against a real
// in-memory SQLite (better-sqlite3 + drizzle): json_extract on translations.<locale>.slug, the
// default language's base-column fallback, oldest-first order, team and owner scoping.
// The generated schema.ts + queries.ts are written under tests/.tmp-slug-*/ (never collected,
// see vitest.config.ts) so drizzle-orm and nanoid resolve; `~~/server/db/schema` is rewritten to
// a stub `user` table.
import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from 'vitest'
import { mkdirSync, writeFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import Database from 'better-sqlite3'
import { drizzle } from 'drizzle-orm/better-sqlite3'
import { generateQueries } from '../../../lib/generators/database-queries.ts'
import { generateSchema } from '../../../lib/generators/database-schema.ts'

const ROOT = join(import.meta.dirname, '..', '..', `.tmp-slug-${process.pid}`)

const config: any = {
  locales: ['en', 'fr'],
  defaultLocale: 'en',
  translations: { collections: { walks: ['title', 'slug'] } },
}

function collectionData(access?: Record<string, string>) {
  return {
    singular: 'walk',
    plural: 'walks',
    camelCase: 'walk',
    camelCasePlural: 'walks',
    pascalCase: 'Walk',
    pascalCasePlural: 'Walks',
    layer: 'content',
    layerPascalCase: 'Content',
    layerCamelCase: 'content',
    originalCollectionName: 'walks',
    fields: [
      { name: 'title', type: 'string', meta: { translatable: true } },
      { name: 'slug', type: 'string', meta: { translatable: true } },
    ],
    hierarchy: null,
    sortable: null,
    ...(access ? { collectionConfig: { access } } : {}),
  }
}

const USER_STUB = `import { sqliteTable, text } from 'drizzle-orm/sqlite-core'
export const user = sqliteTable('user', { id: text('id').primaryKey(), name: text('name'), email: text('email'), image: text('image') })
`

const DDL = `
CREATE TABLE user (id text PRIMARY KEY, name text, email text, image text);
CREATE TABLE content_walks (
  id text PRIMARY KEY, teamId text NOT NULL, owner text NOT NULL, title text, slug text, translations text,
  createdAt integer NOT NULL, updatedAt integer NOT NULL, createdBy text NOT NULL, updatedBy text NOT NULL
);
INSERT INTO user (id, name, email) VALUES ('u-a', 'A', 'a@x'), ('u-b', 'B', 'b@x');
`

type Mod = { schema: any, queries: any }

async function load(name: string, access?: Record<string, string>): Promise<Mod> {
  const dir = join(ROOT, name)
  mkdirSync(dir, { recursive: true })
  const data = collectionData(access)
  writeFileSync(join(dir, 'user-stub.ts'), USER_STUB)
  writeFileSync(join(dir, 'schema.ts'), generateSchema(data, 'sqlite', config))
  const src = generateQueries(data, config).replace(`'~~/server/db/schema'`, `'./user-stub'`)
  writeFileSync(join(dir, 'queries.ts'), src)
  return {
    schema: await import(pathToFileURL(join(dir, 'schema.ts')).href),
    queries: await import(pathToFileURL(join(dir, 'queries.ts')).href),
  }
}

let sqlite: Database.Database
let team: Mod
let own: Mod

beforeAll(async () => {
  team = await load('team')
  own = await load('own', { list: 'own' })
})

afterAll(() => {
  rmSync(ROOT, { recursive: true, force: true })
  delete (globalThis as any).useDB
})

beforeEach(() => {
  vi.useRealTimers()
  sqlite = new Database(':memory:')
  sqlite.exec(DDL)
  const db = drizzle(sqlite)
  ;(globalThis as any).useDB = () => db
})

// Insert through drizzle + the generated table, so createdAt comes from the schema's default
function insert(mod: Mod, row: Record<string, any>) {
  const db = (globalThis as any).useDB()
  db.insert(mod.schema.contentWalks).values({
    teamId: 't1', owner: 'u-a', createdBy: 'u-a', updatedBy: 'u-a', ...row,
  }).run()
}

describe('generated getContentWalksBySlug against real SQLite (#5346)', () => {
  const bySlug = (...args: any[]) => team.queries.getContentWalksBySlug(...args)

  it('fr finds the row by translations.fr.slug (with the user joins)', async () => {
    insert(team, { id: 'w1', translations: { en: { slug: 'forest-walks' }, fr: { slug: 'promenades-en-foret' } } })
    const row = await bySlug('t1', 'fr', 'promenades-en-foret')
    expect(row?.id).toBe('w1')
    expect(row?.ownerUser?.name).toBe('A')
  })

  it('en (default) finds a form row with an empty base column, and a seed row with only the base column', async () => {
    insert(team, { id: 'form', slug: null, translations: { en: { slug: 'forest-walks' } } })
    insert(team, { id: 'seed', slug: 'river-walks', translations: null })
    expect((await bySlug('t1', 'en', 'forest-walks'))?.id).toBe('form')
    expect((await bySlug('t1', 'en', 'river-walks'))?.id).toBe('seed')
  })

  it('fr never matches a slug that is only in the base column', async () => {
    insert(team, { id: 'seed', slug: 'river-walks', translations: null })
    expect(await bySlug('t1', 'fr', 'river-walks')).toBeNull()
  })

  it('a duplicate slug resolves to the older row', async () => {
    insert(team, { id: 'newer', createdAt: new Date('2025-01-02T00:00:00Z'), translations: { en: { slug: 'dup' } } })
    insert(team, { id: 'older', createdAt: new Date('2025-01-01T00:00:00Z'), translations: { en: { slug: 'dup' } } })
    expect((await bySlug('t1', 'en', 'dup'))?.id).toBe('older')
  })

  it('two rows inserted in the same second (createdAt not set) → the first-inserted, every time', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2025-03-01T10:00:00.250Z'))
    // ids chosen so that ordering by id would pick the wrong row. (SQLite's scan already follows
    // insert order, so this also passes without the rowid tie-break; what it proves is that the
    // table-qualified rowid runs with the three user joins — a bare `rowid` is "ambiguous".)
    insert(team, { id: 'zzz-first', translations: { en: { slug: 'same' } } })
    vi.setSystemTime(new Date('2025-03-01T10:00:00.750Z'))
    insert(team, { id: 'aaa-second', translations: { en: { slug: 'same' } } })
    vi.useRealTimers()
    const created = sqlite.prepare('SELECT DISTINCT createdAt FROM content_walks').all()
    expect(created).toHaveLength(1)
    for (let i = 0; i < 5; i++) {
      expect((await bySlug('t1', 'en', 'same'))?.id).toBe('zzz-first')
    }
  })

  it('an unknown slug → null; an unconfigured locale → null', async () => {
    insert(team, { id: 'w1', translations: { en: { slug: 'forest-walks' }, de: { slug: 'waldwege' } } })
    expect(await bySlug('t1', 'en', 'nope')).toBeNull()
    expect(await bySlug('t1', 'de', 'waldwege')).toBeNull()
  })

  it("another team's row with the same slug is never returned", async () => {
    insert(team, { id: 'other', teamId: 't2', translations: { en: { slug: 'forest-walks' } } })
    expect(await bySlug('t1', 'en', 'forest-walks')).toBeNull()
    insert(team, { id: 'mine', teamId: 't1', translations: { en: { slug: 'forest-walks' } } })
    expect((await bySlug('t1', 'en', 'forest-walks'))?.id).toBe('mine')
  })
})

describe("generated getContentWalksBySlug for a list: 'own' collection (#5346 case 5b)", () => {
  it("with B's id → null; without an owner → A's row", async () => {
    insert(own, { id: 'a-walk', owner: 'u-a', translations: { en: { slug: 'forest-walks' } } })
    expect(await own.queries.getContentWalksBySlug('t1', 'en', 'forest-walks', 'u-b')).toBeNull()
    expect((await own.queries.getContentWalksBySlug('t1', 'en', 'forest-walks', 'u-a'))?.id).toBe('a-walk')
    expect((await own.queries.getContentWalksBySlug('t1', 'en', 'forest-walks'))?.id).toBe('a-walk')
  })
})
