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
})

describe('collection-pages pages file (#4445)', () => {
  const { pages } = JSON.parse(readFileSync(join(APP, 'crouton.pages.json'), 'utf8')) as {
    pages: Array<{ slug: string, parent?: string, pageType: string, order: number, status: string, visibility: string, config?: Record<string, string>, translations: Record<string, { title?: string }> }>
  }

  it('has a title in all four languages on every page, all published and public', () => {
    for (const page of pages) {
      for (const locale of LOCALES) expect(page.translations[locale]?.title, `${page.slug}/${locale}`).toBeTruthy()
      expect(page.status).toBe('published')
      expect(page.visibility).toBe('public')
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
})
