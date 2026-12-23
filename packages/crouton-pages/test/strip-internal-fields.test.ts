/**
 * The public collection endpoints must not leak what the admin queries join in: staff user
 * rows (with emails) and audit ids — at the top level AND inside hydrated FK rows.
 * (Red-team finding on PR #2317; #2309.)
 */
import { describe, it, expect } from 'vitest'
import { blocksFieldNames, omitBlocksFields, stripInternalFields } from '../server/utils/strip-internal-fields'

const user = { id: 'u1', name: 'Staff', email: 'staff@example.com', image: null }

describe('stripInternalFields', () => {
  it('drops audit ids and every joined user object at the top level', () => {
    const out = stripInternalFields({
      id: 'p1', title: 'Coffee', price: 2.5,
      owner: 'u1', createdBy: 'u1', updatedBy: 'u1', userId: 'u1',
      ownerUser: user, createdByUser: user, updatedByUser: user,
    })
    expect(out).toEqual({ id: 'p1', title: 'Coffee', price: 2.5 })
  })

  it('strips inside hydrated reference rows and arrays, which carry their own user joins', () => {
    const out = stripInternalFields({
      id: 'p1',
      categoryIdData: { id: 'c1', name: 'Drinks', owner: 'u1', ownerUser: user },
      tags: [{ id: 't1', label: 'hot', createdBy: 'u1', createdByUser: user }],
    })
    expect(out).toEqual({
      id: 'p1',
      categoryIdData: { id: 'c1', name: 'Drinks' },
      tags: [{ id: 't1', label: 'hot' }],
    })
    expect(JSON.stringify(out)).not.toContain('@example.com')
  })

  it('drops secret-shaped columns as a backstop (helperPin, apiKey, accessToken, passwordHash)', () => {
    const out = stripInternalFields({ id: 'e1', name: 'Kermis', helperPin: '1234', apiKey: 'k', accessToken: 't', passwordHash: 'h', pinned: true })
    expect(out).toEqual({ id: 'e1', name: 'Kermis', pinned: true })
  })

  it('leaves dates, nulls and scalars alone and does not mutate the input', () => {
    const createdAt = new Date('2026-01-01')
    const input = { id: 'p1', createdAt, note: null, ownerUser: user }
    const out = stripInternalFields(input)
    expect(out.createdAt).toBe(createdAt)
    expect(out.note).toBeNull()
    expect(input.ownerUser).toBe(user)
  })
})

// Rule (#5645): the public list leaves `blocks` fields out, column and translations.
describe('omitBlocksFields', () => {
  const doc = '{"type":"doc","content":[]}'

  // covers: T4
  it('drops the blocks key at the top level and in every translations locale', () => {
    const out = omitBlocksFields({
      id: 'a1', title: 'Forest walks', body: doc,
      translations: { en: { title: 'Forest walks', body: doc }, fr: { title: 'Promenades', body: doc } }
    }, ['body'])
    expect(out).toEqual({
      id: 'a1', title: 'Forest walks',
      translations: { en: { title: 'Forest walks' }, fr: { title: 'Promenades' } }
    })
  })

  // covers: T4
  it('does not mutate its input', () => {
    const input = { id: 'a1', body: doc, translations: { fr: { title: 'P', body: doc } } }
    omitBlocksFields(input, ['body'])
    expect(input.body).toBe(doc)
    expect(input.translations.fr.body).toBe(doc)
  })

  // covers: T4
  it('returns the item unchanged when there are no blocks fields', () => {
    const input = { id: 'a1', body: doc }
    expect(omitBlocksFields(input, [])).toBe(input)
  })
})

describe('blocksFieldNames', () => {
  const collections = {
    mainArticles: { fields: [{ name: 'title', type: 'string' }, { name: 'body', type: 'blocks' }] },
    bare: {}
  }

  // covers: T4
  it('reads the blocks field names from a croutonCollections-shaped object', () => {
    expect(blocksFieldNames(collections, 'mainArticles')).toEqual(['body'])
  })

  // covers: T4
  it('returns [] for an unknown collection, one with no fields, or no config', () => {
    expect(blocksFieldNames(collections, 'nope')).toEqual([])
    expect(blocksFieldNames(collections, 'bare')).toEqual([])
    expect(blocksFieldNames(undefined, 'mainArticles')).toEqual([])
  })
})
