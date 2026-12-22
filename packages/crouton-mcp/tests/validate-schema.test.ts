import { describe, it, expect, beforeAll, vi } from 'vitest'
import { handleValidateSchema, type SchemaField } from '../src/tools/validate-schema.js'
import { handleDesignSchema } from '../src/tools/design-schema.js'
import { handleInitSchema } from '../src/tools/init-schema.js'
import { loadFieldTypes } from '../src/utils/field-types.js'
import { fieldNameProblem } from '../../crouton-cli/lib/utils/load-fields.ts'

beforeAll(async () => {
  await loadFieldTypes()
})

describe('field names match the generator (#5501)', () => {
  const names = ['title', 'first_name', '_private', 'id', 'teamId', 'owner', 'createdAt', 'order', 'parentId', 'translations', '1abc', 'my-field']

  // T1
  it.each(names)('"%s" is refused exactly when the CLI fieldNameProblem refuses it', (name) => {
    const result = handleValidateSchema({ schema: { [name]: { type: 'string' } } })
    const cliRefuses = fieldNameProblem(name) !== null
    expect(result.errors.length > 0).toBe(cliRefuses)
  })

  // T2
  it('reports each refused name once, naming the field', () => {
    const result = handleValidateSchema({
      schema: {
        'title': { type: 'string' },
        'teamId': { type: 'string' },
        'my-field': { type: 'string' }
      }
    })
    expect(result.valid).toBe(false)
    expect(result.errors).toHaveLength(2)
    expect(result.errors.some(e => e.startsWith('Field "teamId":'))).toBe(true)
    expect(result.errors.some(e => e.startsWith('Field "my-field":'))).toBe(true)
  })

  // T3
  it('the connector\'s own templates pass validate_schema', async () => {
    const design = await handleDesignSchema({ collectionName: 'products', description: 'test', layer: 'shop' })
    const designResult = handleValidateSchema({ schema: design.schemaTemplate as Record<string, SchemaField> })
    expect(designResult.errors).toEqual([])

    for (const template of ['minimal', 'full', 'ecommerce', 'blog', 'tasks']) {
      const { schema } = handleInitSchema({ template })
      expect(Object.keys(schema).length, template).toBeGreaterThan(0)
      expect(handleValidateSchema({ schema }).errors, template).toEqual([])
    }
  })

  // T4
  it('still answers, with a warning, when the CLI cannot be loaded', async () => {
    vi.resetModules()
    vi.doMock('jiti', () => ({ createJiti: () => ({ import: async () => { throw new Error('no cli') } }) }))
    try {
      const ft = await import('../src/utils/field-types.js')
      const vs = await import('../src/tools/validate-schema.js')
      await expect(ft.loadFieldTypes()).resolves.toBeUndefined()
      const result = vs.handleValidateSchema({ schema: { title: { type: 'string' } } })
      expect(result.valid).toBe(true)
      expect(result.warnings.some(w => w.includes('Field names were not checked'))).toBe(true)
    }
    finally {
      vi.doUnmock('jiti')
      vi.resetModules()
    }
  })
})

describe('handleValidateSchema', () => {
  describe('empty schema validation', () => {
    it('should reject an empty schema', () => {
      const result = handleValidateSchema({ schema: {} })

      expect(result.valid).toBe(false)
      expect(result.errors).toContain('Schema is empty. At least one field is required.')
    })

    it('should reject null schema', () => {
      const result = handleValidateSchema({ schema: null as unknown as Record<string, SchemaField> })

      expect(result.valid).toBe(false)
      expect(result.errors).toContain('Schema is empty. At least one field is required.')
    })
  })

  describe('field type validation', () => {
    it('should accept valid field types', () => {
      const result = handleValidateSchema({
        schema: {
          name: { type: 'string' },
          description: { type: 'text' },
          count: { type: 'number' },
          price: { type: 'decimal' },
          active: { type: 'boolean' },
          createdDate: { type: 'date' },
          metadata: { type: 'json' },
          items: { type: 'repeater' },
          tags: { type: 'array' }
        }
      })

      expect(result.valid).toBe(true)
      expect(result.errors).toHaveLength(0)
    })

    it('should reject invalid field types', () => {
      const result = handleValidateSchema({
        schema: {
          name: { type: 'invalid-type' }
        }
      })

      expect(result.valid).toBe(false)
      expect(result.errors[0]).toContain('invalid type "invalid-type"')
    })

    it('should reject fields without type property', () => {
      const result = handleValidateSchema({
        schema: {
          name: {} as SchemaField
        }
      })

      expect(result.valid).toBe(false)
      expect(result.errors[0]).toContain('missing the "type" property')
    })
  })

  describe('decimal field validation', () => {
    it('should warn if decimal field lacks precision', () => {
      const result = handleValidateSchema({
        schema: {
          price: { type: 'decimal' }
        }
      })

      expect(result.warnings.some(w => w.includes('precision'))).toBe(true)
    })

    it('should warn if decimal field lacks scale', () => {
      const result = handleValidateSchema({
        schema: {
          price: { type: 'decimal', meta: { precision: 10 } }
        }
      })

      expect(result.warnings.some(w => w.includes('scale'))).toBe(true)
    })

    it('should not warn if decimal has both precision and scale', () => {
      const result = handleValidateSchema({
        schema: {
          price: { type: 'decimal', meta: { precision: 10, scale: 2 } }
        }
      })

      const decimalWarnings = result.warnings.filter(w =>
        w.includes('decimal') && (w.includes('precision') || w.includes('scale'))
      )
      expect(decimalWarnings).toHaveLength(0)
    })
  })

  describe('string field validation', () => {
    it('should warn if string field lacks maxLength', () => {
      const result = handleValidateSchema({
        schema: {
          name: { type: 'string' }
        }
      })

      expect(result.warnings.some(w => w.includes('maxLength'))).toBe(true)
    })

    it('should not warn if string has maxLength', () => {
      const result = handleValidateSchema({
        schema: {
          name: { type: 'string', meta: { maxLength: 255 } }
        }
      })

      const maxLengthWarnings = result.warnings.filter(w => w.includes('maxLength'))
      expect(maxLengthWarnings).toHaveLength(0)
    })
  })

  describe('refTarget validation', () => {
    it('should accept valid refTarget', () => {
      const result = handleValidateSchema({
        schema: {
          categoryId: { type: 'string', refTarget: 'categories' }
        }
      })

      expect(result.valid).toBe(true)
    })

    it('should reject non-string refTarget', () => {
      const result = handleValidateSchema({
        schema: {
          categoryId: { type: 'string', refTarget: 123 as unknown as string }
        }
      })

      expect(result.valid).toBe(false)
      expect(result.errors[0]).toContain('refTarget')
    })

    it('should warn if refTarget field is not string type', () => {
      const result = handleValidateSchema({
        schema: {
          categoryId: { type: 'number', refTarget: 'categories' }
        }
      })

      expect(result.warnings.some(w => w.includes('refTarget') && w.includes('string'))).toBe(true)
    })
  })

  describe('meta validation', () => {
    it('should reject non-object meta', () => {
      const result = handleValidateSchema({
        schema: {
          name: { type: 'string', meta: 'invalid' as unknown as SchemaField['meta'] }
        }
      })

      expect(result.valid).toBe(false)
      expect(result.errors[0]).toContain('invalid meta')
    })
  })
})
