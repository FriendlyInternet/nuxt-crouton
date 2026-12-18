import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, it, expect } from 'vitest'
import {
  buildPagePath,
  buildEditorFallbackPath,
  buildBinderBasePath,
  buildBinderItemPath,
  binderItemSegment,
  binderItemRedirectPath,
  withItemSegment,
  binderListSlug
} from '../app/utils/page-path'

// #4191 — the one-language setting (hideLocaleInUrl).

describe('buildPagePath — hideLocaleInUrl (T1)', () => {
  const base = { hideTeamInUrl: false, team: 'acme', locale: 'en' }

  it('setting on: drops the locale segment', () => {
    expect(buildPagePath({ ...base, hideLocaleInUrl: true, slugPath: 'about' })).toBe('/acme/about')
    expect(buildPagePath({ ...base, hideLocaleInUrl: true, slugPath: '' })).toBe('/acme')
  })

  it('setting on with hideTeamInUrl: /about and home /', () => {
    const opts = { ...base, hideTeamInUrl: true, hideLocaleInUrl: true }
    expect(buildPagePath({ ...opts, slugPath: 'about' })).toBe('/about')
    expect(buildPagePath({ ...opts, slugPath: '' })).toBe('/')
  })

  it('setting on: nested slugs keep their chain', () => {
    expect(buildPagePath({ ...base, hideLocaleInUrl: true, slugPath: 'events/summer-fair' }))
      .toBe('/acme/events/summer-fair')
  })

  it('setting off or undefined: exactly today\'s output', () => {
    for (const hideLocaleInUrl of [false, undefined]) {
      expect(buildPagePath({ ...base, hideLocaleInUrl, slugPath: 'about' })).toBe('/acme/en/about')
      expect(buildPagePath({ ...base, hideLocaleInUrl, slugPath: '' })).toBe('/acme/en')
      expect(buildPagePath({ ...base, hideTeamInUrl: true, hideLocaleInUrl, slugPath: 'about' })).toBe('/en/about')
      expect(buildPagePath({ ...base, hideTeamInUrl: true, hideLocaleInUrl, slugPath: '' })).toBe('/en')
    }
  })
})

describe('hand-built links keep their exact strings (T5)', () => {
  it('editor fallback, setting off: today\'s strings, trailing slash kept for an empty slug', () => {
    expect(buildEditorFallbackPath({ team: 'acme', locale: 'en', slug: 'about' })).toBe('/acme/en/about')
    expect(buildEditorFallbackPath({ team: 'acme', locale: 'en', slug: '', hideLocaleInUrl: false })).toBe('/acme/en/')
  })

  it('editor fallback, setting on: no locale', () => {
    expect(buildEditorFallbackPath({ team: 'acme', locale: 'en', slug: 'about', hideLocaleInUrl: true })).toBe('/acme/about')
    expect(buildEditorFallbackPath({ team: 'acme', locale: 'en', slug: '', hideLocaleInUrl: true })).toBe('/acme')
  })

  it('binder base path, setting off: today\'s strings', () => {
    expect(buildBinderBasePath({ hideTeamInUrl: false, team: 'acme', locale: 'en', slug: 'locations' })).toBe('/acme/en/locations')
    expect(buildBinderBasePath({ hideTeamInUrl: true, hideLocaleInUrl: false, team: 'acme', locale: 'en', slug: 'locations' })).toBe('/en/locations')
  })

  it('binder base path, setting on: no locale', () => {
    expect(buildBinderBasePath({ hideTeamInUrl: false, hideLocaleInUrl: true, team: 'acme', locale: 'en', slug: 'locations' })).toBe('/acme/locations')
    expect(buildBinderBasePath({ hideTeamInUrl: true, hideLocaleInUrl: true, team: 'acme', locale: 'en', slug: 'locations' })).toBe('/locations')
  })
})

// #5296 case 12 — one shared builder for binder item links, same href as before
describe('buildBinderItemPath', () => {
  // covers: T3
  it('appends the item id to the binder base path', () => {
    expect(buildBinderItemPath('/acme/en/articles', { id: 'x' })).toBe('/acme/en/articles/x')
  })

  // covers: T3
  it('CollectionBinderRenderer uses it in both list layouts, no inline item href left', () => {
    const source = readFileSync(resolve(__dirname, '../app/components/CollectionBinderRenderer.vue'), 'utf8')
    expect(source.match(/buildBinderItemPath\(binderBasePath, item, itemLinkOpts\)/g)).toHaveLength(2)
    expect(source).not.toContain('`${binderBasePath}/${item.id}`')
  })
})

// #5377 — links by readable slug, redirect target, canonical/hreflang segments
const tr = (fr: string, en: string) => ({ en: { slug: en }, fr: { slug: fr } })
const fw = { id: 'fw1', slug: 'forest-walks', translations: tr('promenades-en-foret', 'forest-walks') }

describe('buildBinderItemPath / binderItemSegment — readable addresses (#5377)', () => {
  // covers: T1
  it('opted in: the item\'s slug in that language', () => {
    expect(buildBinderItemPath('/acme/fr/articles', fw, { locale: 'fr', slugAddresses: true })).toBe('/acme/fr/articles/promenades-en-foret')
  })

  // covers: T1
  it('opted in, no slug for this language → the base slug', () => {
    expect(buildBinderItemPath('/acme/es/articles', fw, { locale: 'es', slugAddresses: true })).toBe('/acme/es/articles/forest-walks')
  })

  // covers: T1
  it('opted in, no slug at all → the id', () => {
    expect(buildBinderItemPath('/b', { id: 'x1', translations: null }, { locale: 'en', slugAddresses: true })).toBe('/b/x1')
  })

  // covers: T1
  it('translations given as a JSON string work', () => {
    const row = { ...fw, translations: JSON.stringify(fw.translations) }
    expect(binderItemSegment(row, { locale: 'fr', slugAddresses: true })).toBe('promenades-en-foret')
  })

  // covers: T1
  it('not opted in with a plain slug column → the id (case 12b)', () => {
    expect(buildBinderItemPath('/b', { id: 'ev1', slug: 'summer-fair' }, { locale: 'en', slugAddresses: false })).toBe('/b/ev1')
  })

  // covers: T1
  it('no opts → the id, as before (case 1)', () => {
    expect(buildBinderItemPath('/b', fw)).toBe('/b/fw1')
  })
})

describe('binderItemRedirectPath (#5377 cases 3, 4, 4b)', () => {
  const itemPaths = { en: 'forest-walks', fr: 'promenades-en-foret', es: 'forest-walks', it: 'forest-walks' }
  const fullPath = 'library/articles'

  // covers: T1
  it('id address → the item\'s slug address (case 3)', () => {
    expect(binderItemRedirectPath({ slugPath: 'library/articles/fw1', fullPath, itemPaths, locale: 'en' })).toBe('library/articles/forest-walks')
  })

  // covers: T1
  it('fr opened with the en slug → the fr slug (case 4b)', () => {
    expect(binderItemRedirectPath({ slugPath: 'library/articles/forest-walks', fullPath, itemPaths, locale: 'fr' })).toBe('library/articles/promenades-en-foret')
  })

  // covers: T1
  it('es already at its own address → null, no loop (case 4)', () => {
    expect(binderItemRedirectPath({ slugPath: 'library/articles/forest-walks', fullPath, itemPaths, locale: 'es' })).toBeNull()
  })

  // covers: T1
  it('no itemPaths (topics / plain pages) → null', () => {
    expect(binderItemRedirectPath({ slugPath: 'library/topics/t1', fullPath: 'library/topics', itemPaths: undefined, locale: 'en' })).toBeNull()
    expect(binderItemRedirectPath({ slugPath: 'about', fullPath: 'about', itemPaths: { en: 'x' } as any, locale: 'fr' })).toBeNull()
  })
})

describe('withItemSegment (#5377 case 9)', () => {
  const itemPaths = { en: 'forest-walks', fr: 'promenades-en-foret', es: 'forest-walks', it: 'forest-walks' }

  // covers: T1
  it('per-locale item segments for canonical/hreflang', () => {
    expect(withItemSegment('library/articles', itemPaths, 'fr', 'en')).toBe('library/articles/promenades-en-foret')
    expect(withItemSegment('library/articles', itemPaths, 'es', 'en')).toBe('library/articles/forest-walks')
    expect(withItemSegment('library/articles', itemPaths, 'it', 'en')).toBe('library/articles/forest-walks')
    expect(withItemSegment('library/articles', itemPaths, 'nl', 'fr')).toBe('library/articles/promenades-en-foret')
  })

  // covers: T1
  it('no itemPaths → path unchanged', () => {
    expect(withItemSegment('about', undefined, 'en', 'en')).toBe('about')
  })
})

// #4425 — a binder under a parent page links its items under the full address
describe('binderListSlug — nested binder links (#4425)', () => {
  const fwFr = { id: 'fw', slug: 'forest-walks', translations: tr('promenades-en-foret', 'forest-walks') }

  // covers: T2
  it('nested binder: back link and item link include the parent', () => {
    const base = buildBinderBasePath({ hideTeamInUrl: false, team: 'test1', locale: 'fr', slug: binderListSlug({ slug: 'articles', config: { binderPath: 'library/articles' } }) })
    expect(base).toBe('/test1/fr/library/articles')
    expect(buildBinderItemPath(base, fwFr, { locale: 'fr', slugAddresses: true })).toBe('/test1/fr/library/articles/promenades-en-foret')
  })

  // covers: T2
  it('CollectionBinderRenderer builds its base path from binderListSlug', () => {
    const source = readFileSync(resolve(__dirname, '../app/components/CollectionBinderRenderer.vue'), 'utf8')
    expect(source).toContain('slug: binderListSlug(props.page)')
    expect(source).not.toContain('slug: props.page.slug')
  })

  // covers: T3
  it('top-level binder: links stay as today', () => {
    const base = buildBinderBasePath({ hideTeamInUrl: false, team: 'test1', locale: 'en', slug: binderListSlug({ slug: 'topics', config: { binderPath: 'topics' } }) })
    expect(buildBinderItemPath(base, { id: 'x1' })).toBe('/test1/en/topics/x1')
  })

  // covers: T3
  it('no binderPath (no config, null config, empty string) → the page slug', () => {
    expect(binderListSlug({ slug: 'topics' })).toBe('topics')
    expect(binderListSlug({ slug: 'topics', config: null })).toBe('topics')
    expect(binderListSlug({ slug: 'topics', config: { binderPath: '' } })).toBe('topics')
  })
})

describe('menu links (#5377 case 8)', () => {
  // covers: T1
  it('useNavigation builds binder item links through buildBinderItemPath', () => {
    const source = readFileSync(resolve(__dirname, '../app/composables/useNavigation.ts'), 'utf8')
    expect(source).toContain('buildBinderItemPath(binderPath, item,')
    expect(source).not.toContain('`${binderPath}/${item.id}`')
  })
})
