import { describe, it, expect } from 'vitest'
import { z } from 'zod'
import { dryRunInputSchema, handleDryRun } from '../src/tools/dry-run.js'
import { generateCollectionInputSchema } from '../src/tools/generate.js'

// No mocks: T1 runs the real crouton generator (linked as crouton-generate).
describe('dry_run', () => {
  // covers: T1
  it('succeeds with no dialect against the real generator and previews the files', async () => {
    const result = await handleDryRun({
      layer: 'shop',
      collection: 'products',
      schema: '{"name":{"type":"string"}}'
    })
    expect(result.error).toBeUndefined()
    expect(result.success).toBe(true)
    expect(result.preview).toContain('shop/collections/products/types.ts')
  }, 60_000)
})

describe('dialect input', () => {
  const base = { layer: 'shop', collection: 'products', schema: '{}' }

  // covers: T2
  it('dry_run accepts sqlite and refuses pg', () => {
    const schema = z.object(dryRunInputSchema)
    expect(schema.safeParse({ ...base, dialect: 'sqlite' }).success).toBe(true)
    expect(schema.safeParse({ ...base, dialect: 'pg' }).success).toBe(false)
  })

  // covers: T2
  it('generate_collection accepts sqlite and refuses pg', () => {
    const schema = z.object(generateCollectionInputSchema)
    const input = { layer: 'shop', collection: 'products', schema: {} }
    expect(schema.safeParse({ ...input, options: { dialect: 'sqlite' } }).success).toBe(true)
    expect(schema.safeParse({ ...input, options: { dialect: 'pg' } }).success).toBe(false)
  })
})
