/**
 * #5473 — the page editor's collection block shows visitors a collection's items
 * and links each one to its page in the binder.
 *
 * The `.vue` renderer is stubbed in unit tests (vitest.config.ts), so the block's
 * decisions live in app/utils/collection-block.ts and are tested here; a source
 * check pins that CollectionBlock.vue actually calls them.
 * Data mirrors staging (18 Dec): binder Articles under Library, slugAddresses on.
 */
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, it, expect } from 'vitest'
import {
  pickCollectionBinder,
  collectionBlockSource,
  collectionBlockPublicUrl,
  collectionBlockRows,
  collectionBlockItemHref
} from '../app/utils/collection-block'

const blockSource = readFileSync(
  resolve(__dirname, '../app/components/Blocks/Render/CollectionBlock.vue'),
  'utf8'
)

const forestWalks = {
  id: 'seed:main:articles:forest-walks',
  title: 'Forest walks',
  slug: 'forest-walks',
  translations: { fr: { slug: 'promenades-en-foret' } }
}

const articleRows = Array.from({ length: 6 }, (_, i) => (i === 0 ? forestWalks : { id: `a${i}`, slug: `a-${i}` }))

function binderPage(over: Record<string, unknown> = {}) {
  return {
    id: 'seed:page:test1:articles',
    pageType: 'pages:collection-binder',
    status: 'published',
    order: 0,
    parentId: 'seed:page:test1:library',
    slugAddresses: true,
    config: { collection: 'mainArticles' },
    ...over
  }
}

describe('T1 — on a public page the block reads the public list and links to the binder', () => {
  it('reads /api/public/<team>/<collection>', () => {
    expect(collectionBlockSource({ isPublic: true, hasBinder: true })).toBe('public')
    expect(collectionBlockPublicUrl('test1', 'mainArticles')).toBe('/api/public/test1/mainArticles')
  })

  it('cuts the rows to its page size', () => {
    expect(collectionBlockRows({ data: articleRows }, 3)).toHaveLength(3)
    expect(collectionBlockRows({ data: articleRows }, 3)[0]).toBe(forestWalks)
  })

  it('unwraps { data }, { items } and a bare array; default page size 10', () => {
    expect(collectionBlockRows({ data: articleRows }, 100)).toHaveLength(6)
    expect(collectionBlockRows({ items: articleRows }, 2)).toHaveLength(2)
    expect(collectionBlockRows(articleRows, 4)).toHaveLength(4)
    expect(collectionBlockRows(null, 4)).toEqual([])
    const many = Array.from({ length: 20 }, (_, i) => ({ id: String(i) }))
    expect(collectionBlockRows(many, 0)).toHaveLength(10)
    expect(collectionBlockRows(many, Number.NaN)).toHaveLength(10)
  })

  it('links an item to its slug under the binder address', () => {
    expect(collectionBlockItemHref('/test1/fr/library/articles', { slugAddresses: true }, forestWalks, 'fr'))
      .toBe('/test1/fr/library/articles/promenades-en-foret')
    expect(collectionBlockItemHref('/test1/en/library/articles', { slugAddresses: true }, forestWalks, 'en'))
      .toBe('/test1/en/library/articles/forest-walks')
    expect(collectionBlockItemHref('/test1/fr/library/articles', { slugAddresses: false }, forestWalks, 'fr'))
      .toBe('/test1/fr/library/articles/seed:main:articles:forest-walks')
  })

  it('CollectionBlock.vue uses these helpers, a linked card and a linked title cell', () => {
    expect(blockSource).toContain('collectionBlockPublicUrl(')
    expect(blockSource).toContain('collectionBlockRows(')
    expect(blockSource).toContain('pickCollectionBinder(')
    expect(blockSource).toContain('collectionBlockItemHref(')
    expect(blockSource).toContain(':card-component="CollectionBlockCard"')
    expect(blockSource).toMatch(/#\[`\$\{titleField\}-cell`\]/)
  })
})

describe('T2 — several binders: the one with the lowest order', () => {
  it('picks order 1 over order 3', () => {
    const pages = [binderPage({ id: 'b3', order: 3 }), binderPage({ id: 'b1', order: 1 })]
    expect(pickCollectionBinder(pages, 'mainArticles')?.id).toBe('b1')
  })

  it('equal order → lowest id; missing order goes last', () => {
    const pages = [binderPage({ id: 'zz', order: 2 }), binderPage({ id: 'aa', order: 2 }), binderPage({ id: '00', order: undefined })]
    expect(pickCollectionBinder(pages, 'mainArticles')?.id).toBe('aa')
  })

  it('ignores a draft binder, another collection\'s binder and a regular page', () => {
    const pages = [
      binderPage({ id: 'draft', order: 0, status: 'draft' }),
      binderPage({ id: 'other', order: 0, config: { collection: 'mainEvents' } }),
      { id: 'regular', pageType: 'pages:regular', status: 'published', order: 0, config: { collection: 'mainArticles' } },
      binderPage({ id: 'real', order: 5 })
    ]
    expect(pickCollectionBinder(pages, 'mainArticles')?.id).toBe('real')
  })
})

describe('T3 — no binder: no links; visitors get no list and no error box', () => {
  it('no binder found', () => {
    expect(pickCollectionBinder([], 'mainArticles')).toBeNull()
    expect(pickCollectionBinder(null, 'mainArticles')).toBeNull()
    expect(pickCollectionBinder([binderPage()], 'mainEvents')).toBeNull()
    expect(pickCollectionBinder([binderPage()], '')).toBeNull()
  })

  it('no link', () => {
    expect(collectionBlockItemHref(undefined, null, forestWalks, 'fr')).toBeUndefined()
    expect(collectionBlockItemHref(undefined, { slugAddresses: true }, forestWalks, 'fr')).toBeUndefined()
  })

  it('public page → nothing to fetch; admin view → the members\' query', () => {
    expect(collectionBlockSource({ isPublic: true, hasBinder: false })).toBe('none')
    expect(collectionBlockSource({ isPublic: false, hasBinder: false })).toBe('team')
    expect(collectionBlockSource({ isPublic: false, hasBinder: true })).toBe('team')
  })

  it('CollectionBlock.vue hides the whole block on the none branch (no error box)', () => {
    expect(blockSource).toMatch(/const hidden = computed\(\(\) => source\.value === 'none'/)
    // The root element is the hidden switch, so nothing (title, error, list) renders
    expect(blockSource).toMatch(/<template>\s*<div\s+v-if="!hidden"\s+class="collection-block"/)
    // and the none branch never fetches
    expect(blockSource).toMatch(/if \(!collectionName \|\| src === 'none'\)/)
  })
})

// #4426 — per item: the first binder (by menu order) whose filter shows it
describe('filtered binders: each item links to the first binder that shows it (#4426)', () => {
  const natureArticle = { ...forestWalks, topic: 'seed:main:topics:nature' }
  const cityArticle = { id: 'seed:main:articles:city-lights', slug: 'city-lights', topic: 'seed:main:topics:cities' }
  const articles = binderPage({ id: 'articles', order: 0 })
  const nature = binderPage({
    id: 'nature',
    order: 1,
    config: { collection: 'mainArticles', filter: { field: 'topic', value: 'seed:main:topics:nature' } }
  })

  // covers: T7
  it('shown by Articles (order 0) and Nature (order 1) → Articles', () => {
    expect(pickCollectionBinder([nature, articles], 'mainArticles', natureArticle)?.id).toBe('articles')
  })

  // covers: T7
  it('only Nature shows it → Nature', () => {
    expect(pickCollectionBinder([nature], 'mainArticles', natureArticle)?.id).toBe('nature')
  })

  // covers: T7b
  it('without an item, a collection whose only binders are filtered still has a binder (list on, no hint)', () => {
    const binder = pickCollectionBinder([nature], 'mainArticles')
    expect(binder?.id).toBe('nature')
    expect(collectionBlockSource({ isPublic: true, hasBinder: !!binder })).toBe('public')
  })

  // covers: T7b
  it('an item no binder shows → null and no link', () => {
    const binder = pickCollectionBinder([nature], 'mainArticles', cityArticle)
    expect(binder).toBeNull()
    expect(collectionBlockItemHref(undefined, binder, cityArticle, 'fr')).toBeUndefined()
  })

  // covers: T7
  it('CollectionBlock.vue picks the binder per item inside hrefFor, no shared binderAddress', () => {
    expect(blockSource).toMatch(/const hrefFor = \(item[^)]*\) => \{[\s\S]*?pickCollectionBinder\([^)]*, item\)/)
    expect(blockSource).not.toContain('binderAddress')
  })
})
