import { describe, it, expect } from 'vitest'
import { seedFixtureWarnings } from '../../../lib/utils/seed-fixture-drift.ts'

// #6017: a kept seed.json is checked against the schema — warnings only.
const fields = [
  { name: 'title', meta: { required: true } },
  { name: 'price', meta: {} }
]
const label = 'shop/widgets'

describe('seedFixtureWarnings (#6017)', () => {
  it('an unknown row key gives one warning naming the collection and the key', () => {
    const w = seedFixtureWarnings({ label, fields, fixture: { rows: [{ title: 'a', oldField: 1 }] } })
    expect(w).toHaveLength(1)
    expect(w[0]).toContain('shop/widgets')
    expect(w[0]).toContain('"oldField"')
    expect(w[0]).toContain('not in the schema')
  })

  it('schema fields, translations, auto columns and default hierarchy columns give no warning', () => {
    const row = {
      title: 'a', price: 1, translations: { fr: { title: 'b' } },
      id: 'x', teamId: 't', owner: 'o', createdAt: 1, updatedAt: 1, createdBy: 'u', updatedBy: 'u',
      parentId: null, path: '/', depth: 0, order: 0
    }
    expect(seedFixtureWarnings({ label, fields, fixture: { rows: [row] } })).toEqual([])
  })

  it('a custom hierarchy parentField is allowed when hierarchy is enabled', () => {
    const fixture = { rows: [{ title: 'a', parentNode: null }] }
    expect(seedFixtureWarnings({ label, fields, fixture, hierarchy: { enabled: true, parentField: 'parentNode' } })).toEqual([])
    // …and not allowed without the hierarchy config
    expect(seedFixtureWarnings({ label, fields, fixture })).toHaveLength(1)
  })

  it('a required field missing from every row gives a warning', () => {
    const w = seedFixtureWarnings({ label, fields, fixture: { rows: [{ price: 1 }, { price: 2 }] } })
    expect(w).toHaveLength(1)
    expect(w[0]).toContain('shop/widgets')
    expect(w[0]).toContain('required field "title"')
  })

  it('a required field filled by one row only gives no warning', () => {
    expect(seedFixtureWarnings({ label, fields, fixture: { rows: [{ price: 1 }, { title: 'a' }] } })).toEqual([])
  })

  it('a required field that is a refFields key or a personFields entry gives none', () => {
    const f = [
      { name: 'title', meta: { required: true } },
      { name: 'categoryId', meta: { required: true } },
      { name: 'assignee', meta: { required: true } }
    ]
    const fixture = { rows: [{ title: 'a' }], refFields: { categoryId: 'categories' }, personFields: ['assignee'] }
    expect(seedFixtureWarnings({ label, fields: f, fixture })).toEqual([])
  })

  it('a required field that is an auto column gives none', () => {
    const f = [{ name: 'title', meta: { required: true } }, { name: 'owner', meta: { required: true } }]
    expect(seedFixtureWarnings({ label, fields: f, fixture: { rows: [{ title: 'a' }] } })).toEqual([])
  })

  it('a key repeated in 3 rows is reported once', () => {
    const rows = [1, 2, 3].map(i => ({ title: `t${i}`, oldField: i }))
    expect(seedFixtureWarnings({ label, fields, fixture: { rows } })).toHaveLength(1)
  })

  it('an empty rows array gives no missing-required warning (nothing is inserted)', () => {
    expect(seedFixtureWarnings({ label, fields, fixture: { rows: [] } })).toEqual([])
  })

  it('a fixture without a rows array gives no warnings', () => {
    expect(seedFixtureWarnings({ label, fields, fixture: { table: 'x' } })).toEqual([])
    expect(seedFixtureWarnings({ label, fields, fixture: null })).toEqual([])
  })
})
