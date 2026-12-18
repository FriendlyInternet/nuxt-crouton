import { describe, it, expect } from 'vitest'
import { validateField, fieldNameProblem, ALLOWED_FIELD_KEYS } from '../../../lib/utils/load-fields.ts'
import { jsString, htmlAttr, jsLiteral } from '../../../lib/utils/helpers.ts'

const types = new Set(['string', 'number', 'text'])
const check = (name: unknown, def: Record<string, any> = { type: 'string' }) => validateField(name, def, types)

describe('validateField (#2732)', () => {
  it('accepts a plain field', () => {
    expect(() => check('firstName', { type: 'string', meta: { required: true, area: 'main' } })).not.toThrow()
  })

  it.each(['first-name', '1abc', 'a b', '', 'x.y'])('rejects invalid name %j', (name) => {
    expect(() => check(name)).toThrow(/Invalid field name/)
  })

  it.each(['id', 'owner', 'path', 'order', 'depth', 'parentId', 'teamId', 'createdAt', 'translations'])('rejects reserved name %s', (name) => {
    expect(() => check(name)).toThrow(/collides with a system field/)
  })

  // covers: T4
  it('fieldNameProblem gives the reason without the name (#5465)', () => {
    expect(fieldNameProblem('first_name')).toBeNull()
    const reserved = fieldNameProblem('teamId')
    const invalid = fieldNameProblem('1abc')
    expect(reserved).toMatch(/^collides with a system field/)
    expect(invalid).toMatch(/^must match/)
    // The reason lists every reserved name, so check the quoted field name is absent.
    expect(reserved).not.toContain('"teamId"')
    expect(invalid).not.toContain('1abc')
    expect(() => check('teamId')).toThrow(/^Field "teamId" collides with a system field: /)
    expect(() => check('1abc')).toThrow(/^Invalid field name "1abc": must match /)
  })

  it('rejects unknown types, naming the field', () => {
    expect(() => check('status', { type: 'select' })).toThrow(/Field "status" has unknown type "select"/)
  })

  it('rejects unknown meta keys, naming the field and key', () => {
    expect(() => check('title', { type: 'string', meta: { requird: true } })).toThrow(/Field "title" has unknown meta key "requird"/)
  })

  it('rejects an unknown field-level key (#3165)', () => {
    expect(() => check('extras', { type: 'string', children: {} })).toThrow(/Field "extras" has unknown key "children"/)
  })

  it('accepts every field-level key the generator reads (#3165)', () => {
    expect(() => check('bikeId', { type: 'string', meta: {}, refTarget: 'bikes', refScope: 'adapter' })).not.toThrow()
  })

  it('ALLOWED_FIELD_KEYS is exactly type/meta/refTarget/refScope (#3165)', () => {
    expect([...ALLOWED_FIELD_KEYS].sort()).toEqual(['meta', 'refScope', 'refTarget', 'type'])
  })
})

describe('escapers (#2732)', () => {
  it('jsString escapes quotes, backslashes and newlines', () => {
    expect(jsString("O'Brien")).toBe("O\\'Brien")
    expect(jsString('a\\b')).toBe('a\\\\b')
    expect(jsString('a\nb')).toBe('a\\nb')
  })

  it('htmlAttr escapes attribute-breaking characters', () => {
    expect(htmlAttr('say "hi" <b> & co')).toBe('say &quot;hi&quot; &lt;b&gt; &amp; co')
  })

  it('jsLiteral keeps number/boolean types and quotes strings', () => {
    expect(jsLiteral(1)).toBe('1')
    expect(jsLiteral(true)).toBe('true')
    expect(jsLiteral("O'Brien")).toBe("'O\\'Brien'")
  })
})
