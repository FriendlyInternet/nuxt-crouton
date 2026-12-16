// #5346 — which collections opt in to the find-by-slug lookup, and the required/unique refusal.
// Goes through resolveTranslationConfig first, the same order `crouton config` runs them in.
import { describe, it, expect } from 'vitest'
import { resolveSlugOptIn } from '../../../lib/utils/slug-opt-in.ts'
import { resolveTranslationConfig } from '../../../lib/generate-collection.ts'

const title = { name: 'title', type: 'string', meta: { translatable: true } }

function optIn(fields: any[], config: any = null) {
  const merged = resolveTranslationConfig({ fields, config, collectionConfig: null, noTranslations: false, plural: 'walks' })
  return resolveSlugOptIn({ fields, config: merged, plural: 'walks', collection: 'walks' })
}

describe('resolveSlugOptIn (#5346)', () => {
  it('a slug with meta.translatable opts in', () => {
    expect(optIn([title, { name: 'slug', type: 'string', meta: { translatable: true } }])).toEqual({ locales: ['en'], defaultLocale: 'en' })
  })

  it('a slug listed only in crouton.config translations.collections opts in', () => {
    const config = { translations: { collections: { walks: ['title', 'slug'] } } }
    expect(optIn([{ name: 'title', type: 'string' }, { name: 'slug', type: 'string' }], config)).not.toBeNull()
  })

  it('a non-translatable slug does not opt in', () => {
    expect(optIn([title, { name: 'slug', type: 'string' }])).toBeNull()
  })

  it('a non-string slug does not opt in', () => {
    expect(optIn([title, { name: 'slug', type: 'text', meta: { translatable: true } }])).toBeNull()
  })

  it('no slug field does not opt in', () => {
    expect(optIn([title])).toBeNull()
  })

  it.each(['required', 'unique'])('an opted-in slug with %s throws, naming the collection', (flag) => {
    const slug = { name: 'slug', type: 'string', meta: { translatable: true, [flag]: true } }
    expect(() => optIn([title, slug])).toThrow(/Collection "walks".*must not be required or unique/)
  })

  it('a non-translatable required+unique slug is left alone', () => {
    expect(optIn([title, { name: 'slug', type: 'string', meta: { required: true, unique: true } }])).toBeNull()
  })

  it('locales = configured codes plus the default language', () => {
    const config = { locales: [{ code: 'fr' }, 'nl'], defaultLocale: 'en' }
    expect(optIn([title, { name: 'slug', type: 'string', meta: { translatable: true } }], config))
      .toEqual({ locales: ['fr', 'nl', 'en'], defaultLocale: 'en' })
  })

  it('locales default to en without config', () => {
    expect(resolveSlugOptIn({
      fields: [{ name: 'slug', type: 'string' }],
      config: { translations: { collections: { walks: ['slug'] } } },
      plural: 'walks',
      collection: 'walks',
    })).toEqual({ locales: ['en'], defaultLocale: 'en' })
  })
})
