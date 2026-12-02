import { runInNewContext } from 'node:vm'
import { describe, it, expect } from 'vitest'
import { buildFieldsDefault } from '../../../lib/generate-collection.ts'
import { schemaDefaultLiteral } from '../../../lib/utils/field-default.ts'

// Contract for #4446 — a schema field's `default` (stored in `meta.default`)
// is what a NEW item starts with in the generated composable's defaultValues.

const cases = { plural: 'articles', pascalCasePlural: 'Articles' }

function build(fields: any[]): string {
  return buildFieldsDefault({ fields, config: null, hierarchy: null as any, cases })
}

function field(name: string, type: string, def: string, meta: Record<string, any> = {}) {
  return { name, type, meta, default: def, zod: 'z.string()', tsType: 'string' }
}

describe('buildFieldsDefault — schema defaults (#4446)', () => {
  it('case 1: emits the schema default for an optionsSelect string', () => {
    const out = build([field('status', 'string', "''", { displayAs: 'optionsSelect', default: 'published' })])
    expect(out).toBe('status: "published"')
  })

  it('case 2: a field without a schema default keeps its type default', () => {
    const out = build([field('title', 'string', "''"), field('count', 'number', '0')])
    expect(out).toBe("title: '',\n    count: 0")
  })

  it('case 2b: a schema default equal to the type default changes nothing', () => {
    const out = build([field('done', 'boolean', 'false', { default: false })])
    expect(out).toBe('done: false')
  })

  it('case 3: falsy schema defaults (0, false) are kept, not dropped', () => {
    const out = build([
      field('rank', 'number', 'null', { default: 0 }),
      field('inStock', 'boolean', 'true', { default: false })
    ])
    expect(out).toBe('rank: 0,\n    inStock: false')
  })

  it('case 4: a string with a quote is emitted as a valid JS string', () => {
    const out = build([field('note', 'string', "''", { default: "it's" })])
    const obj = runInNewContext(`({ ${out} })`)
    expect(obj).toEqual({ note: "it's" })
  })

  it('case 5: a dependent field stays null', () => {
    const out = build([field('slots', 'string', "''", { dependsOn: 'location', dependsOnCollection: 'locations', default: 'x' })])
    expect(out).toBe('slots: null')
  })

  it('schemaDefaultLiteral: null when the field keeps its type default, the literal otherwise', () => {
    expect(schemaDefaultLiteral(field('title', 'string', "''"))).toBeNull()
    expect(schemaDefaultLiteral(field('title', 'string', "''", { default: '' }))).toBeNull()
    expect(schemaDefaultLiteral(field('done', 'boolean', 'false', { default: false }))).toBeNull()
    expect(schemaDefaultLiteral(field('at', 'date', 'null', { default: 'now' }))).toBeNull()
    expect(schemaDefaultLiteral(field('status', 'string', "''", { default: 'draft' }))).toBe('"draft"')
    expect(schemaDefaultLiteral(field('tags', 'json', 'null', { default: ['a'] }))).toBe('["a"]')
  })

  it('case 6: a date field stays null for "now" and for a fixed date', () => {
    expect(build([field('publishedAt', 'date', 'null', { default: 'now' })])).toBe('publishedAt: null')
    expect(build([field('publishedAt', 'date', 'null', { default: '2024-01-01' })])).toBe('publishedAt: null')
  })
})
