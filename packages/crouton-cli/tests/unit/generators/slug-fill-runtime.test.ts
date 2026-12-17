// #5356 — runs the GENERATED prepareContentWalksSlugs (fill + de-duplicate on save) against a real
// in-memory SQLite (better-sqlite3 + drizzle), with the generated schema + queries files. The
// lookup it must agree with (getContentWalksBySlug) is the generated one too.
import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest'
import { eq } from 'drizzle-orm'
import { suiteRoot, loadCollection, freshDb, insert, cleanup, type Mod } from './helpers/slug-sqlite.ts'

const ROOT = suiteRoot('runtime')

let team: Mod
let own: Mod
let named: Mod

beforeAll(async () => {
  team = await loadCollection(ROOT, 'team')
  own = await loadCollection(ROOT, 'own', { access: { list: 'own' } })
  named = await loadCollection(ROOT, 'named', { titleField: 'name' })
})

afterAll(() => cleanup(ROOT))

beforeEach(() => {
  freshDb()
})

let seq = 0
// prepare, then insert like the generated POST does
async function create(mod: Mod, body: Record<string, any>, extra: Record<string, any> = {}) {
  await mod.queries.prepareContentWalksSlugs(extra.teamId ?? 't1', body)
  const id = extra.id ?? `w${++seq}`
  insert(mod, { ...body, ...extra, id })
  return { id, body }
}

async function edit(mod: Mod, id: string, body: Record<string, any>) {
  await mod.queries.prepareContentWalksSlugs('t1', body, id)
  const db = (globalThis as any).useDB()
  db.update(mod.schema.contentWalks).set(body).where(eq(mod.schema.contentWalks.id, id)).run()
  return body
}

const forest = () => ({ translations: { en: { title: 'Forest walks' }, fr: { title: 'Promenades en forêt' } } })

describe('generated prepareContentWalksSlugs — fill (#5356)', () => {
  it('case 6: en + fr titles, no slugs → both slugs filled, base slug in step', async () => {
    const { body } = await create(team, forest())
    expect(body.translations.en.slug).toBe('forest-walks')
    expect(body.translations.fr.slug).toBe('promenades-en-foret')
    expect(body.slug).toBe('forest-walks')
  })

  it('case 9: an editor-given slug is kept but cleaned with slugify', async () => {
    const { body } = await create(team, { translations: { en: { title: 'Whatever', slug: 'Mon Article!' } } })
    expect(body.translations.en.slug).toBe('mon-article')
    expect(body.slug).toBe('mon-article')
  })

  it('case 8b: display.title = name fills from `name`', async () => {
    const { body } = await create(named, { translations: { en: { name: 'Forest walks' } } })
    expect(body.translations.en.slug).toBe('forest-walks')
  })

  it('a body without translations never gets one; the default language fills the base slug from the base title', async () => {
    const { body } = await create(team, { title: 'Forest walks' })
    expect(body.translations).toBeUndefined()
    expect(body.slug).toBe('forest-walks')
  })

  it('a null locale and an unconfigured locale are left alone', async () => {
    const { body } = await create(team, { translations: { en: { title: 'Forest walks' }, fr: null, de: { title: 'Waldwege' } } })
    expect(body.translations.fr).toBeNull()
    expect(body.translations.de).toEqual({ title: 'Waldwege' })
    expect(body.translations.en.slug).toBe('forest-walks')
  })
})

describe('generated prepareContentWalksSlugs — unique per team and language (#5356)', () => {
  it('case 7: 2nd and 3rd "Forest walks" → -2, -3, independently per language', async () => {
    await create(team, forest())
    const second = (await create(team, forest())).body
    const third = (await create(team, forest())).body
    expect(second.translations.en.slug).toBe('forest-walks-2')
    expect(second.translations.fr.slug).toBe('promenades-en-foret-2')
    expect(third.translations.en.slug).toBe('forest-walks-3')
    expect(third.translations.fr.slug).toBe('promenades-en-foret-3')
    // a French-only new row is only compared against French slugs
    const frOnly = (await create(team, { translations: { fr: { title: 'Forest walks' } } })).body
    expect(frOnly.translations.fr.slug).toBe('forest-walks')
  })

  it('case 7b: a seed row with only the base slug counts as taken; the new row is found by its -2', async () => {
    insert(team, { id: 'seed', slug: 'forest-walks', translations: null })
    const { id, body } = await create(team, { translations: { en: { title: 'Forest walks' } } })
    expect(body.translations.en.slug).toBe('forest-walks-2')
    expect((await team.queries.getContentWalksBySlug('t1', 'en', 'forest-walks-2'))?.id).toBe(id)
    expect((await team.queries.getContentWalksBySlug('t1', 'en', 'forest-walks'))?.id).toBe('seed')
  })

  it("the same slug in another team does not count as taken", async () => {
    await create(team, forest(), { teamId: 't2' })
    const { body } = await create(team, forest())
    expect(body.translations.en.slug).toBe('forest-walks')
  })

  it("case 5b: list 'own' — B's \"Forest walks\" gets -2 because A already has it", async () => {
    await create(own, forest(), { owner: 'u-a' })
    const { body } = await create(own, forest(), { owner: 'u-b' })
    expect(body.translations.en.slug).toBe('forest-walks-2')
  })
})

describe('generated prepareContentWalksSlugs — on edit (#5356 case 8)', () => {
  it('an unchanged slug stays (its own row never counts as taken)', async () => {
    const { id } = await create(team, forest())
    const body = await edit(team, id, { translations: { en: { title: 'Forest walks', slug: 'forest-walks', summary: 'x' }, fr: { title: 'Promenades en forêt', slug: 'promenades-en-foret' } } })
    expect(body.translations.en.slug).toBe('forest-walks')
    expect(body.translations.fr.slug).toBe('promenades-en-foret')
    expect(body.slug).toBe('forest-walks')
  })

  it('a seed row (slug only in the base column) keeps its address on a summary-only edit', async () => {
    insert(team, { id: 'seed', slug: 'walks-in-the-forest', translations: { en: { title: 'Forest walks' } } })
    const body = await edit(team, 'seed', { translations: { en: { title: 'Forest walks', summary: 'new' } } })
    expect(body.slug).toBe('walks-in-the-forest')
    expect(body.translations.en.slug).toBe('walks-in-the-forest')
    expect((await team.queries.getContentWalksBySlug('t1', 'en', 'walks-in-the-forest'))?.id).toBe('seed')
  })

  it("renaming to another row's slug gets -2; renaming to its own current slug keeps it", async () => {
    await create(team, { translations: { en: { title: 'Forest walks' } } }, { id: 'a' })
    await create(team, { translations: { en: { title: 'River walks' } } }, { id: 'b' })
    const taken = await edit(team, 'b', { translations: { en: { title: 'River walks', slug: 'forest-walks' } } })
    expect(taken.translations.en.slug).toBe('forest-walks-2')
    const own = await edit(team, 'b', { translations: { en: { title: 'River walks', slug: 'forest-walks-2' } } })
    expect(own.translations.en.slug).toBe('forest-walks-2')
  })
})
