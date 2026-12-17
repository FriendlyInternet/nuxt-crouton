// #5356 — the field an opted-in slug is filled from: display.title, else `title`; it must be
// translatable or `crouton config` refuses the collection before anything is written.
import { describe, it, expect } from 'vitest'
import { resolveSlugTitleField } from '../../../lib/utils/slug-opt-in.ts'

const config = (fields: string[]) => ({ translations: { collections: { walks: fields } } })

describe('resolveSlugTitleField (#5356)', () => {
  it('defaults to `title`', () => {
    expect(resolveSlugTitleField({ config: config(['title', 'slug']), plural: 'walks', collection: 'walks' })).toBe('title')
  })

  it('case 8b: display.title = name → `name`', () => {
    expect(resolveSlugTitleField({ config: config(['name', 'slug']), plural: 'walks', collection: 'walks', display: { title: 'name' } })).toBe('name')
  })

  it('case 8b refusal: a title field that is not translatable throws, naming the collection', () => {
    expect(() => resolveSlugTitleField({ config: config(['slug']), plural: 'walks', collection: 'walks' }))
      .toThrow(/Collection "walks".*"title".*must be translatable/)
    expect(() => resolveSlugTitleField({ config: config(['title', 'slug']), plural: 'walks', collection: 'walks', display: { title: 'name' } }))
      .toThrow(/Collection "walks".*"name"/)
  })
})
