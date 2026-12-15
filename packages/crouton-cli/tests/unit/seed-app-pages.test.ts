import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import consola from 'consola'
import { buildSeedChunks, readAppPagesFile } from '../../lib/seed-app'
import * as core from '../../../crouton-core/shared/seed'
import * as pages from '../../../crouton-pages/seed/index'

// #5265 — an app may ship `crouton.pages.json` (sample pages: nested, every language);
// those replace crouton-pages' Welkom demo page. Apps without the file seed as before.
// These cases run the REAL crouton-core runner and the REAL crouton-pages provider,
// through the runner's buildSeedChunks (the code path `crouton-seed` runs).

const teamSlug = 'test1'
const teamId = core.seedOrgId(teamSlug)
const pageId = (slug: string) => core.seedId('page', teamSlug, slug)
let appDir: string

function app(extendsList: string[] = ['@fyit/crouton-core', '@fyit/crouton-pages']) {
  writeFileSync(join(appDir, 'nuxt.config.ts'), `export default defineNuxtConfig({ extends: ${JSON.stringify(extendsList)} })\n`)
}

function pagesFile(content: unknown) {
  writeFileSync(join(appDir, 'crouton.pages.json'), typeof content === 'string' ? content : JSON.stringify(content))
}

async function pagesChunk(locale = 'nl') {
  const chunks = await buildSeedChunks({
    core,
    providers: [pages.provider as any],
    createPageWithBlocks: pages.createPageWithBlocks,
    setAppPages: pages.setAppPages,
    appDir,
    teamSlug,
    teamId,
    locale,
  })
  return chunks.find(c => c.label === 'provider:pages')?.sql ?? ''
}

function newDb() {
  const db = new DatabaseSync(':memory:')
  db.exec(`CREATE TABLE pages_pages (
    id text PRIMARY KEY NOT NULL, teamId text NOT NULL, owner text NOT NULL,
    parentId text, path text NOT NULL, depth integer NOT NULL, "order" integer NOT NULL,
    title text NOT NULL, slug text NOT NULL, pageType text NOT NULL, content text, config text,
    status text NOT NULL, visibility text NOT NULL, publishedAt integer, showInNavigation integer,
    layout text, seoTitle text, seoDescription text, ogImage text, robots text, translations text,
    createdAt integer NOT NULL, updatedAt integer NOT NULL, createdBy text NOT NULL, updatedBy text NOT NULL)`)
  db.exec('CREATE UNIQUE INDEX pages_pages_team_slug_idx ON pages_pages (teamId, slug)')
  return db
}

function rows(db: DatabaseSync) {
  return db.prepare('select * from pages_pages order by id').all().map((r: any) => ({
    ...r,
    config: r.config ? JSON.parse(r.config) : r.config,
    translations: r.translations ? JSON.parse(r.translations) : r.translations,
  }))
}

async function seededRows(locale = 'nl') {
  const db = newDb()
  db.exec(await pagesChunk(locale))
  const out = rows(db)
  db.close()
  return out
}

const library = {
  slug: 'library',
  pageType: 'pages:collection-binder',
  order: 1,
  showInNavigation: true,
  config: { collection: 'books', groupBy: 'genre', sortField: 'title' },
  translations: { en: { title: 'Library', slug: 'library' }, fr: { title: 'Bibliothèque', slug: 'bibliotheque' } },
}
const novels = {
  slug: 'novels',
  parent: 'library',
  translations: { en: { title: 'Novels', slug: 'novels', content: '<p>Novels</p>' } },
}

beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(new Date('2026-01-01T00:00:00Z'))
  appDir = mkdtempSync(join(tmpdir(), 'seed-pages-'))
})
afterEach(() => {
  pages.setAppPages(null)
  vi.useRealTimers()
  vi.restoreAllMocks()
  rmSync(appDir, { recursive: true, force: true })
})

describe('app pages file (#5265)', () => {
  // covers: T1
  it('without crouton.pages.json seeds exactly today\'s pages SQL, Welkom included', async () => {
    app()
    const sql = await pagesChunk()
    expect(sql).toContain('seed:page:test1:welcome')
    expect(sql).toMatchSnapshot()
  })

  // covers: T2
  it('keeps every language of a page; the base title/slug are the default locale\'s', async () => {
    app()
    const translations = {
      en: { title: 'About', slug: 'about' },
      fr: { title: 'À propos', slug: 'a-propos' },
      es: { title: 'Acerca de', slug: 'acerca-de' },
      it: { title: 'Chi siamo', slug: 'chi-siamo' },
    }
    pagesFile({ pages: [{ slug: 'about', translations }] })
    const sql = await pagesChunk('fr')
    expect(sql.match(/INSERT INTO "pages_pages"/g)).toHaveLength(1)
    const [row] = await seededRows('fr')
    expect(row.translations).toEqual(translations)
    expect(row).toMatchObject({ title: 'À propos', slug: 'a-propos', parentId: null, depth: 0 })
  })

  // covers: T3
  it('nests a child under its parent even when the child is listed first', async () => {
    app()
    pagesFile({ pages: [novels, library] })
    const all = await seededRows('en')
    const lib = all.find(r => r.id === pageId('library'))
    const child = all.find(r => r.id === pageId('novels'))
    expect(lib).toMatchObject({ parentId: null, path: `/${pageId('library')}/`, depth: 0 })
    expect(child).toMatchObject({
      parentId: pageId('library'),
      path: `/${pageId('library')}/${pageId('novels')}/`,
      depth: 1,
      content: '<p>Novels</p>',
    })
  })

  // covers: T4
  it('seeds no Welkom page when the app has a pages file', async () => {
    app()
    pagesFile({ pages: [library] })
    const sql = await pagesChunk('en')
    expect(sql).not.toContain('seed:page:test1:welcome')
    expect(sql).toContain(pageId('library'))
  })

  // covers: T5
  it('is stable on re-run: same ids, same row count', async () => {
    app()
    pagesFile({ pages: [library, novels] })
    const db = newDb()
    db.exec(await pagesChunk('en'))
    const first = rows(db).map(r => r.id)
    db.exec(await pagesChunk('en'))
    const second = rows(db).map(r => r.id)
    db.close()
    expect(first).toHaveLength(2)
    expect(second).toEqual(first)
  })

  // covers: T6
  it('passes the binder page type and settings through unchanged', async () => {
    app()
    pagesFile({ pages: [library] })
    const [row] = await seededRows('en')
    expect(row.pageType).toBe('pages:collection-binder')
    expect(row.config).toEqual(library.config)
    expect(row).toMatchObject({ order: 1, showInNavigation: 1 })
  })

  // covers: T7
  it('skips a page with an unknown parent, with a warning, and seeds the rest', async () => {
    app()
    const warn = vi.spyOn(consola, 'warn').mockImplementation(() => {})
    pagesFile({ pages: [library, { slug: 'orphan', parent: 'nowhere', translations: { en: { title: 'Orphan', slug: 'orphan' } } }] })
    const ids = (await seededRows('en')).map(r => r.id)
    expect(ids).toEqual([pageId('library')])
    expect(warn.mock.calls.flat().join('\n')).toMatch(/orphan.*nowhere/)
  })

  // covers: T7
  it('skips an unparseable pages file with a warning and seeds Welkom as before', async () => {
    app()
    const warn = vi.spyOn(consola, 'warn').mockImplementation(() => {})
    pagesFile('{ not json')
    expect(readAppPagesFile(appDir)).toBeNull()
    expect(warn).toHaveBeenCalledWith('Skipping unparseable crouton.pages.json')
    expect(await pagesChunk()).toContain('seed:page:test1:welcome')
  })

  // covers: T8
  it('skips both pages of a parent loop with a warning, seeds the rest, and does not hang', async () => {
    app()
    const warn = vi.spyOn(consola, 'warn').mockImplementation(() => {})
    pagesFile({ pages: [
      { slug: 'a', parent: 'b', translations: { en: { title: 'A', slug: 'a' } } },
      { slug: 'b', parent: 'a', translations: { en: { title: 'B', slug: 'b' } } },
      library,
    ] })
    const ids = (await seededRows('en')).map(r => r.id)
    expect(ids).toEqual([pageId('library')])
    const msgs = warn.mock.calls.flat().join('\n')
    expect(msgs).toMatch(/"a".*loop/)
    expect(msgs).toMatch(/"b".*loop/)
  })

  // covers: T9
  it('skips a child whose parent was skipped (unknown parent or loop)', async () => {
    app()
    const warn = vi.spyOn(consola, 'warn').mockImplementation(() => {})
    pagesFile({ pages: [
      { slug: 'grandchild', parent: 'orphan', translations: { en: { title: 'G', slug: 'g' } } },
      { slug: 'orphan', parent: 'nowhere', translations: { en: { title: 'O', slug: 'o' } } },
      { slug: 'a', parent: 'b', translations: { en: { title: 'A', slug: 'a' } } },
      { slug: 'b', parent: 'a', translations: { en: { title: 'B', slug: 'b' } } },
      { slug: 'loop-child', parent: 'a', translations: { en: { title: 'L', slug: 'l' } } },
      library,
    ] })
    const ids = (await seededRows('en')).map(r => r.id)
    expect(ids).toEqual([pageId('library')])
    const msgs = warn.mock.calls.flat().join('\n')
    expect(msgs).toMatch(/"grandchild".*parent was skipped/)
    expect(msgs).toMatch(/"loop-child".*parent was skipped/)
  })

  // covers: T10
  it('ignores the file, with an info line, when the app does not extend crouton-pages', async () => {
    app(['@fyit/crouton-core', '@fyit/crouton-sales'])
    const info = vi.spyOn(consola, 'info').mockImplementation(() => {})
    pagesFile({ pages: [library] })
    expect(readAppPagesFile(appDir)).toBeNull()
    expect(info.mock.calls.flat().join('\n')).toMatch(/Skipping crouton\.pages\.json/)
  })

  it('skips a page whose default-language slug another page already uses', async () => {
    app()
    const warn = vi.spyOn(consola, 'warn').mockImplementation(() => {})
    pagesFile({ pages: [library, { slug: 'library-2', translations: { en: { title: 'Dup', slug: 'library' } } }] })
    const ids = (await seededRows('en')).map(r => r.id)
    expect(ids).toEqual([pageId('library')])
    expect(warn.mock.calls.flat().join('\n')).toMatch(/library-2.*already uses slug/)
  })
})
