import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { readFileSync, readdirSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { DatabaseSync } from 'node:sqlite'
import { collectCollectionFixtureSql } from '../../../packages/crouton-cli/lib/seed-app'
import { buildUpsert, raw, sqlValue } from '../../../packages/crouton-core/shared/seed/sql'
import { seedId } from '../../../packages/crouton-core/shared/seed/id'

// #4445 — the test site's data is what every #4428 "How to test" points at, so it is
// checked through the real path: this POC's own committed migrations build the
// database, and the real seed runner (`crouton-seed`'s collection-fixture step)
// fills it from this POC's seed.json files.

const APP = join(dirname(fileURLToPath(import.meta.url)), '..')
const MIGRATIONS = join(APP, 'server/db/migrations/sqlite')
const core = { buildUpsert, raw, sqlValue, seedId }
const LOCALES = ['en', 'fr', 'es', 'it']

let db: DatabaseSync

beforeAll(() => {
  db = new DatabaseSync(':memory:')
  for (const file of readdirSync(MIGRATIONS).filter(f => f.endsWith('.sql')).sort()) {
    for (const stmt of readFileSync(join(MIGRATIONS, file), 'utf8').split('--> statement-breakpoint')) {
      if (stmt.trim()) db.exec(stmt)
    }
  }
  db.exec(collectCollectionFixtureSql(APP, core, 'team-test1'))
})
afterAll(() => db.close())

describe('collection-pages seed data (#4445)', () => {
  it('seeds 2 topics and 6 articles for the team', () => {
    expect(db.prepare('SELECT count(*) AS n FROM main_topics WHERE teamId = ?').get('team-test1')).toEqual({ n: 2 })
    expect(db.prepare('SELECT count(*) AS n FROM main_articles WHERE teamId = ?').get('team-test1')).toEqual({ n: 6 })
  })

  it('points every article at a seeded topic, 3 per topic', () => {
    const rows = db.prepare(
      'SELECT t.title AS topic, count(*) AS n FROM main_articles a JOIN main_topics t ON t.id = a.topic GROUP BY t.title ORDER BY t.title',
    ).all()
    expect(rows).toEqual([{ topic: 'Cities', n: 3 }, { topic: 'Nature', n: 3 }])
  })

  it('gives every article and topic a French translation and no es/it one (they fall back)', () => {
    for (const table of ['main_topics', 'main_articles']) {
      for (const row of db.prepare(`SELECT translations FROM ${table}`).all() as Array<{ translations: string }>) {
        const translations = JSON.parse(row.translations)
        expect(translations.fr?.title).toBeTruthy()
        expect(translations.es).toBeUndefined()
        expect(translations.it).toBeUndefined()
      }
    }
  })

  // covers: T7
  // no en workaround: an English/Spanish page's menu says Cities because tContent
  // reads the base title before other languages, not because of a copied en entry
  it('gives every topic a base title and no en translation, so the page falls back to it (#5537)', () => {
    for (const row of db.prepare('SELECT title, translations FROM main_topics').all() as Array<{ title: string, translations: string }>) {
      expect(row.title).toBeTruthy()
      expect(JSON.parse(row.translations).en).toBeUndefined()
    }
  })
})

describe('collection-pages article text (#4440)', () => {
  // covers: T10
  it('gives Forest walks a block-document body in base, en and fr, and no es/it one', () => {
    const row = db.prepare('SELECT body, translations FROM main_articles WHERE slug = ?').get('forest-walks') as { body: string, translations: string }
    const translations = JSON.parse(row.translations)
    const texts = { base: row.body, en: translations.en?.body, fr: translations.fr?.body }
    for (const [where, raw] of Object.entries(texts)) {
      expect(typeof raw, where).toBe('string')
      const doc = JSON.parse(raw)
      expect(doc.type, where).toBe('doc')
      expect(doc.content.map((n: { type: string }) => n.type), where).toEqual(['heading', 'paragraph', 'paragraph', 'bulletList'])
    }
    expect(texts.en).toBe(texts.base)
    expect(JSON.parse(texts.fr).content[0].content[0].text).toBe('Avant de partir')
    expect(translations.es).toBeUndefined()
    expect(translations.it).toBeUndefined()
  })

  // covers: T10
  it('leaves the other articles without a text (their page shows nothing extra)', () => {
    const rows = db.prepare('SELECT slug, body FROM main_articles WHERE slug != ?').all('forest-walks') as Array<{ slug: string, body: string | null }>
    expect(rows).toHaveLength(5)
    for (const row of rows) expect(row.body ?? '', row.slug).toBe('')
  })
})

describe('collection-pages readable article addresses (#4424)', () => {
  const EXPECTED: Record<string, string> = {
    'forest-walks': 'promenades-en-foret',
    'city-parks': 'parcs-urbains',
    'birds-by-the-river': 'oiseaux-au-bord-de-la-riviere',
    'old-bridges': 'vieux-ponts',
    'mountain-lakes': 'lacs-de-montagne',
    'night-markets': 'marches-de-nuit'
  }

  it('gives every article a base slug, an equal en slug and its fr slug', () => {
    const rows = db.prepare('SELECT slug, translations FROM main_articles').all() as Array<{ slug: string, translations: string }>
    expect(rows).toHaveLength(6)
    const seen: Record<string, string> = {}
    for (const row of rows) {
      const translations = JSON.parse(row.translations)
      expect(translations.en?.slug).toBe(row.slug)
      seen[row.slug] = translations.fr?.slug
    }
    expect(seen).toEqual(EXPECTED)
  })

  it('has 6 distinct en and 6 distinct fr slugs', () => {
    expect(new Set(Object.keys(EXPECTED)).size).toBe(6)
    expect(new Set(Object.values(EXPECTED)).size).toBe(6)
  })

  it('opens forest-walks by its fr slug the way the generated lookup does', () => {
    const row = db.prepare(
      "SELECT slug FROM main_articles WHERE teamId = ? AND json_extract(translations, '$.fr.slug') = ?"
    ).get('team-test1', 'promenades-en-foret') as { slug: string } | undefined
    expect(row?.slug).toBe('forest-walks')
  })

  it('leaves topics without a slug column (they keep id addresses)', () => {
    const cols = (db.prepare('PRAGMA table_info(main_topics)').all() as Array<{ name: string }>).map(c => c.name)
    expect(cols).not.toContain('slug')
  })
})

describe('collection-pages pages file (#4445)', () => {
  const { pages } = JSON.parse(readFileSync(join(APP, 'crouton.pages.json'), 'utf8')) as {
    pages: Array<{ slug: string, parent?: string, pageType: string, order: number, status: string, visibility: string, showInNavigation?: boolean, config?: Record<string, unknown>, translations: Record<string, { title?: string, content?: string }> }>
  }

  it('has a title in all four languages on every page, all published and public', () => {
    for (const page of pages) {
      for (const locale of LOCALES) expect(page.translations[locale]?.title, `${page.slug}/${locale}`).toBeTruthy()
      expect(page.status).toBe('published')
      expect(page.visibility).toBe('public')
    }
  })

  // covers: T1
  it('gives every menu page its own content in all four languages, unless it is a binder (#5440)', () => {
    const menuPages = pages.filter(p => p.showInNavigation && p.pageType !== 'pages:collection-binder')
    expect(menuPages.map(p => p.slug)).toContain('library')
    for (const page of menuPages) {
      for (const locale of LOCALES) expect(page.translations[locale]?.content, `${page.slug}/${locale}`).toBeTruthy()
    }
  })

  it('opens Library with its line of text, then a collection block of the articles as cards, in all four languages (#5473)', () => {
    const sentences: Record<string, string> = {
      en: 'The library holds the site\'s articles, grouped by topic. Open Articles to read them.',
      fr: 'La bibliothèque rassemble les articles du site, classés par thème. Ouvrez Articles pour les lire.',
      es: 'La biblioteca reúne los artículos del sitio, agrupados por tema. Abre Artículos para leerlos.',
      it: 'La biblioteca raccoglie gli articoli del sito, divisi per argomento. Apri Articoli per leggerli.'
    }
    const library = pages.find(p => p.slug === 'library')!
    for (const locale of LOCALES) {
      const content = library.translations[locale]?.content ?? ''
      // A `{`-prefixed string is what the renderer reads as blocks (content-detector.ts)
      expect(content.startsWith('{'), locale).toBe(true)
      const doc = JSON.parse(content)
      expect(doc.type).toBe('doc')
      expect(doc.content[0].type).toBe('paragraph')
      expect(doc.content[0].content.map((n: { text: string }) => n.text).join('')).toBe(sentences[locale])
      expect(doc.content[1].type).toBe('collectionBlock')
      expect(doc.content[1].attrs).toMatchObject({ collection: 'mainArticles', layout: 'cards' })
    }
  })

  it('has no "Welkom" page', () => {
    expect(JSON.stringify(pages)).not.toMatch(/welkom/i)
  })

  it('makes home the lowest-order top-level page', () => {
    const top = pages.filter(p => !p.parent).sort((a, b) => a.order - b.order)
    expect(top[0]?.slug).toBe('home')
  })

  it('nests the Articles binder under Library, grouped by topic', () => {
    const articles = pages.find(p => p.slug === 'articles')
    expect(articles?.parent).toBe('library')
    expect(articles?.pageType).toBe('pages:collection-binder')
    expect(articles?.config).toMatchObject({ collection: 'mainArticles', groupBy: 'topic', sortField: 'position' })
  })

  // covers: T7
  it('nests filtered Nature and Cities binders under Library, each filter a seeded topic id (#4426)', () => {
    const topicIds = (db.prepare('SELECT id FROM main_topics').all() as Array<{ id: string }>).map(r => r.id)
    const expected = [
      { slug: 'nature', order: 1, value: 'seed:main:topics:nature', slugs: { en: 'nature', fr: 'nature', es: 'naturaleza', it: 'natura' } },
      { slug: 'cities', order: 2, value: 'seed:main:topics:cities', slugs: { en: 'cities', fr: 'villes', es: 'ciudades', it: 'citta' } }
    ]
    for (const want of expected) {
      const page = pages.find(p => p.slug === want.slug)
      expect(page?.parent, want.slug).toBe('library')
      expect(page?.pageType).toBe('pages:collection-binder')
      expect(page?.order).toBe(want.order)
      expect(page?.showInNavigation).toBe(true)
      expect(page?.config).toEqual({ collection: 'mainArticles', sortField: 'position', filter: { field: 'topic', value: want.value } })
      expect(topicIds).toContain(want.value)
      for (const locale of LOCALES) {
        expect((page?.translations[locale] as { slug?: string })?.slug, `${want.slug}/${locale}`).toBe(want.slugs[locale as keyof typeof want.slugs])
      }
    }
  })
})
