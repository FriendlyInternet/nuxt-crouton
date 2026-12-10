import { describe, it, expect } from 'vitest'
import { withManifest } from '../../helpers/manifest-fields.ts'
import { generateSeedFixture } from '../../../lib/generators/collection-seed-fixture.ts'

const blogFields = withManifest([
  { name: 'title', type: 'string', meta: { required: true } },
  { name: 'slug', type: 'string', meta: { required: true } },
  { name: 'body', type: 'text', meta: {} },
  { name: 'author', type: 'string', meta: {} },
  { name: 'publishedAt', type: 'date', meta: {} },
  { name: 'status', type: 'string', meta: { options: ['draft', 'published'] } },
  { name: 'tags', type: 'array', meta: {} },
  // injected system + FK fields that must be excluded
  { name: 'id', type: 'string', meta: {} },
  { name: 'teamId', type: 'string', meta: {} },
  { name: 'createdAt', type: 'date', meta: {} },
  { name: 'categoryId', type: 'string', meta: {}, refTarget: 'categories' },
])

describe('generateSeedFixture (#298)', () => {
  const fixture = generateSeedFixture({ layer: 'blog', plural: 'posts', fields: blogFields })!

  it('derives the snake_case table name and picks slug as the key', () => {
    expect(fixture.table).toBe('blog_posts')
    expect(fixture.key).toBe('slug')
    expect(fixture.rows).toHaveLength(3)
  })

  it('excludes auto/system and FK fields from rows', () => {
    const cols = Object.keys(fixture.rows[0])
    expect(cols).toContain('title')
    expect(cols).toContain('status')
    expect(cols).not.toContain('id')
    expect(cols).not.toContain('teamId')
    expect(cols).not.toContain('createdAt')
    expect(cols).not.toContain('categoryId') // FK ref skipped
  })

  it('produces sensible per-type values', () => {
    const r0 = fixture.rows[0] as any
    expect(r0.slug).toBe('sample-1')
    expect(typeof r0.publishedAt).toBe('number') // unix seconds, not an ISO string
    expect(Array.isArray(r0.tags)).toBe(true)
    // select cycles, biased so the newest row leads with the last option
    expect(r0.status).toBe('published')
    expect((fixture.rows[1] as any).status).toBe('draft')
  })

  it('stages dates newest-first', () => {
    const t0 = (fixture.rows[0] as any).publishedAt
    const t1 = (fixture.rows[1] as any).publishedAt
    expect(t0).toBeGreaterThan(t1) // row 0 newer than row 1
  })

  it('returns null for hierarchy collections', () => {
    expect(generateSeedFixture({ layer: 'blog', plural: 'posts', fields: blogFields, hierarchy: { enabled: true } })).toBeNull()
  })

  it('T1 (#4377): a {value,label} option seeds its plain value string; plain options are unchanged', () => {
    const fields = withManifest([
      { name: 'title', type: 'string', meta: {} },
      { name: 'language', type: 'string', meta: { options: [{ value: 'fr', label: 'Français' }, { value: 'en', label: 'English' }] } },
      { name: 'status', type: 'string', meta: { options: ['draft', 'published'] } },
    ])
    const rows = generateSeedFixture({ layer: 'site', plural: 'posts', fields })!.rows as any[]
    expect(rows[0].language).toBe('en')
    expect(rows[1].language).toBe('fr')
    for (const r of rows) expect(typeof r.language).toBe('string')
    expect(rows[0].status).toBe('published')
    expect(rows[1].status).toBe('draft')
  })
})

// #5103 — a required ref column is NOT NULL, but the fixture left it out, so the seed failed.
describe('generateSeedFixture required refs (#5103)', () => {
  // covers: T1
  it('records a required team ref in refFields and still leaves it out of rows', () => {
    const fields = withManifest([
      { name: 'number', type: 'string', meta: { required: true } },
      { name: 'clientId', type: 'string', meta: { required: true }, refTarget: 'clients' },
    ])
    const fixture = generateSeedFixture({ layer: 'crm', plural: 'invoices', fields })!
    expect(fixture.refFields).toEqual({ clientId: 'clients' })
    for (const r of fixture.rows) expect(r).not.toHaveProperty('clientId')
  })

  // covers: T2
  it('records only required single-value team refs; optional-only refs add no key', () => {
    const fields = withManifest([
      { name: 'number', type: 'string', meta: { required: true } },
      { name: 'clientId', type: 'string', meta: { required: true }, refTarget: 'clients' },
      { name: 'projectId', type: 'string', meta: {}, refTarget: 'projects' },
      { name: 'tagIds', type: 'array', meta: { required: true }, refTarget: 'tags' },
      { name: 'ownerId', type: 'string', meta: { required: true }, refTarget: 'users', refScope: 'external' },
    ])
    const fixture = generateSeedFixture({ layer: 'crm', plural: 'invoices', fields })!
    expect(fixture.refFields).toEqual({ clientId: 'clients' })
    expect(fixture.personFields).toEqual(['ownerId'])

    const optionalOnly = withManifest([
      { name: 'number', type: 'string', meta: {} },
      { name: 'projectId', type: 'string', meta: {}, refTarget: 'projects' },
    ])
    const plain = generateSeedFixture({ layer: 'crm', plural: 'invoices', fields: optionalOnly })!
    expect(plain).not.toHaveProperty('refFields')
    expect(Object.keys(plain)).toEqual(['table', 'key', 'rows'])
  })
})
