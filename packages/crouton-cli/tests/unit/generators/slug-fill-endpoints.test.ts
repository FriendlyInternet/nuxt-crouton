// #5356 — the GENERATED POST and PATCH handlers really fill and de-duplicate slugs: each handler is
// written to disk and run (its own zod body schema, translations merge and queries) against a real
// in-memory SQLite. Only the Nitro/h3 auto-imports and the crouton-auth helpers are stubbed
// (helpers/slug-sqlite.ts) — a test has no request or session to resolve them from.
import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest'
import { suiteRoot, loadCollection, freshDb, insert, cleanup, installHandlerGlobals, type Mod } from './helpers/slug-sqlite.ts'
import type Database from 'better-sqlite3'

const ROOT = suiteRoot('endpoints')

let mod: Mod
let sqlite: Database.Database

beforeAll(async () => {
  installHandlerGlobals()
  mod = await loadCollection(ROOT, 'endpoints', {}, true)
})

afterAll(() => cleanup(ROOT))

beforeEach(() => {
  sqlite = freshDb()
  ;(globalThis as any).__slugCaller = { teamId: 't1', userId: 'u-a' }
})

function stored(id: string): { slug: string | null, translations: any } {
  const row = sqlite.prepare('SELECT slug, translations FROM content_walks WHERE id = ?').get(id) as any
  return { slug: row.slug, translations: row.translations ? JSON.parse(row.translations) : null }
}

const post = (body: Record<string, any>) => mod.post({ body })
const patch = (id: string, body: Record<string, any>) => mod.patch({ body, params: { walkId: id } })

describe('generated POST fills slugs (#5356)', () => {
  it('case 6: en + fr titles → both slugs stored, base slug in step', async () => {
    const result = await post({ translations: { en: { title: 'Forest walks' }, fr: { title: 'Promenades en forêt' } } })
    const row = stored(result.id)
    expect(row.translations.en.slug).toBe('forest-walks')
    expect(row.translations.fr.slug).toBe('promenades-en-foret')
    expect(row.slug).toBe('forest-walks')
  })

  it('case 9: an editor-given "Mon Article!" is stored as mon-article', async () => {
    const result = await post({ translations: { en: { title: 'Whatever', slug: 'Mon Article!' } } })
    expect(stored(result.id).translations.en.slug).toBe('mon-article')
  })
})

describe('generated PATCH keeps and de-duplicates slugs (#5356)', () => {
  it('a summary-only edit keeps both slugs', async () => {
    const { id } = await post({ translations: { en: { title: 'Forest walks' }, fr: { title: 'Promenades en forêt' } } })
    await patch(id, { translations: { en: { summary: 'Shady paths' } } })
    const row = stored(id)
    expect(row.translations.en).toEqual({ title: 'Forest walks', slug: 'forest-walks', summary: 'Shady paths' })
    expect(row.translations.fr.slug).toBe('promenades-en-foret')
    expect(row.slug).toBe('forest-walks')
  })

  it('a summary-only edit of a seed row keeps its base slug, and the old address still finds it', async () => {
    insert(mod, { id: 'seed', slug: 'walks-in-the-forest', translations: { en: { title: 'Forest walks' } } })
    await patch('seed', { translations: { en: { summary: 'Shady paths' } } })
    expect(stored('seed').slug).toBe('walks-in-the-forest')
    expect((await mod.queries.getContentWalksBySlug('t1', 'en', 'walks-in-the-forest'))?.id).toBe('seed')
  })

  it("case 8: renaming to another row's slug stores -2", async () => {
    await post({ translations: { en: { title: 'Forest walks' } } })
    const { id } = await post({ translations: { en: { title: 'River walks' } } })
    await patch(id, { translations: { en: { slug: 'forest-walks' } } })
    expect(stored(id).translations.en.slug).toBe('forest-walks-2')
    expect(stored(id).slug).toBe('forest-walks-2')
  })
})

describe('an opted-out collection (#5356)', () => {
  it('its POST and PATCH never call a prepare step', async () => {
    const off = await loadCollection(ROOT, 'off', { optIn: false })
    expect(off.postSrc).not.toContain('prepare')
    expect(off.patchSrc).not.toContain('prepare')
    expect(mod.postSrc).toContain('await prepareContentWalksSlugs(team.id, dataWithoutId)')
    expect(mod.patchSrc).toContain('await prepareContentWalksSlugs(team.id, body, walkId)')
  })
})
