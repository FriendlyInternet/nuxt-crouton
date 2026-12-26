/**
 * #5798 — the page editor's History lines name what each save changed, from the stored
 * `metadata.fields`. Malformed or missing → undefined, so the timeline keeps today's line.
 */
import { describe, expect, it } from 'vitest'
import { historyFields, historyLineChanges } from '../app/utils/page-history'

const t = (key: string) => `t(${key})`

describe('historyFields (#5798)', () => {
  // covers: T11
  it('puts content first and keeps the rest in stored order', () => {
    const fields = [
      { field: 'status' },
      { field: 'title', locale: 'fr', from: 'a', to: 'b' },
      { field: 'content', locale: 'fr' },
      { field: 'content', locale: 'nl' },
    ]
    expect(historyFields({ fields })).toEqual([
      { field: 'content', locale: 'fr' },
      { field: 'content', locale: 'nl' },
      { field: 'status' },
      { field: 'title', locale: 'fr', from: 'a', to: 'b' },
    ])
    // The stored list is not reordered in place
    expect(fields[0]).toEqual({ field: 'status' })
  })

  // covers: T11
  it.each([
    ['no metadata', undefined],
    ['no fields', { itemTitle: 'Home' }],
    ['an empty list', { fields: [] }],
    ['not a list', { fields: { field: 'title' } }],
    ['an entry without field', { fields: [{ field: 'status' }, { locale: 'fr' }] }],
    ['an empty field', { fields: [{ field: '' }] }],
    ['a non-string locale', { fields: [{ field: 'title', locale: 3 }] }],
    ['a non-string to', { fields: [{ field: 'title', to: { a: 1 } }] }],
    ['a null entry', { fields: [null] }],
  ])('%s → undefined', (_name, metadata) => {
    expect(historyFields(metadata)).toBeUndefined()
  })
})

describe('historyLineChanges (#5798)', () => {
  // covers: T11
  it('labels via pageUnsavedFieldLabelKey, a detail only for entries with `to`', () => {
    const event = { metadata: { fields: [
      { field: 'parentId' },
      { field: 'title', locale: 'fr', from: 'Old', to: 'New' },
      { field: 'slug', locale: 'fr', to: 'new' },
      { field: 'content', locale: 'fr' },
    ] } }
    expect(historyLineChanges(event, t)).toEqual([
      { label: 't(pages.fields.content)', locale: 'fr', detail: undefined },
      { label: 't(pages.fields.parent)', locale: undefined, detail: undefined },
      { label: 't(pages.fields.title)', locale: 'fr', detail: '« Old » → « New »' },
      { label: 't(pages.fields.slug)', locale: 'fr', detail: '«  » → « new »' },
    ])
  })

  // covers: T11
  it('an entry saved before this change (no fields) gives undefined', () => {
    expect(historyLineChanges({ metadata: { itemTitle: 'Home', locales: ['fr'] } }, t)).toBeUndefined()
    expect(historyLineChanges({ metadata: null }, t)).toBeUndefined()
  })
})
