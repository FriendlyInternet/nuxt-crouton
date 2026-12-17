import { describe, it, expect, afterEach } from 'vitest'
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { generateQueryRegistry, discoverCollectionQueries } from '../../../lib/generators/query-registry.ts'

describe('generateQueryRegistry access loader (#3380)', () => {
  it('emits an access loader per entry', () => {
    const out = generateQueryRegistry([{
      layer: 'main',
      collection: 'membernotes',
      collectionKey: 'mainMembernotes',
      prefixedPascalCasePlural: 'MainMembernotes',
      importPath: '~~/layers/main/collections/membernotes/server/database/queries'
    } as any])
    expect(out).toContain("access: () => import('~~/layers/main/collections/membernotes/server/database/queries')")
    expect(out).toContain('.then((m: any) => m.MainMembernotesAccess)')
  })
})

const walks = {
  layer: 'content',
  collection: 'walks',
  collectionKey: 'contentWalks',
  prefixedPascalCasePlural: 'ContentWalks',
  importPath: '~~/layers/content/collections/walks/server/database/queries',
}
const notes = {
  layer: 'content',
  collection: 'notes',
  collectionKey: 'contentNotes',
  prefixedPascalCasePlural: 'ContentNotes',
  importPath: '~~/layers/content/collections/notes/server/database/queries',
}
const TYPE_LINE = '  getBySlug?: () => Promise<(teamId: string, locale: string, slug: string, ownerId?: string) => Promise<any | null>>'

describe('generateQueryRegistry getBySlug (#5346)', () => {
  it('an entry with hasBySlug gets getBySlug and the type gains getBySlug?', () => {
    const out = generateQueryRegistry([{ ...walks, hasBySlug: true }, { ...notes, hasBySlug: false }])
    expect(out).toContain("getBySlug: () => import('~~/layers/content/collections/walks/server/database/queries').then((m: any) => m.getContentWalksBySlug),")
    expect(out).not.toContain('getContentNotesBySlug')
    expect(out).toContain(TYPE_LINE)
  })

  it('without any opted-in entry there is no getBySlug at all', () => {
    const out = generateQueryRegistry([{ ...notes, hasBySlug: false }, walks])
    expect(out).not.toContain('getBySlug')
  })
})

describe('discoverCollectionQueries hasBySlug (#5346)', () => {
  let dir: string
  afterEach(() => { if (dir) rmSync(dir, { recursive: true, force: true }) })

  function writeQueries(collection: string, body: string) {
    const d = join(dir, 'layers', 'content', 'collections', collection, 'server', 'database')
    mkdirSync(d, { recursive: true })
    writeFileSync(join(d, 'queries.ts'), body)
  }

  it('sets hasBySlug from the get<Name>BySlug export in queries.ts', async () => {
    dir = mkdtempSync(join(tmpdir(), 'crouton-registry-'))
    writeQueries('walks', 'export async function getContentWalksBySlug(teamId: string, locale: string, slug: string) {}\n')
    writeQueries('notes', 'export async function getContentNotesByIds(teamId: string, ids: string[]) {}\n')
    const found = await discoverCollectionQueries(dir)
    const byName = Object.fromEntries(found.map(c => [c.collection, c.hasBySlug]))
    expect(byName).toEqual({ walks: true, notes: false })
  })
})
