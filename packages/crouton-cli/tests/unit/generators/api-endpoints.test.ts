import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest'
import {
  generateGetEndpoint,
  generatePostEndpoint,
  generatePatchEndpoint,
  generateDeleteEndpoint,
  generateMoveEndpoint,
  generateReorderEndpoint
} from '../../../lib/generators/api-endpoints.ts'
import {
  apiEndpointData,
  apiWithHierarchyData,
  apiWithSortableData,
  apiWithDateData,
  minimalConfig,
  translationsConfig
} from '../../fixtures/sample-data.mjs'

// Type helper to work around .mjs module inference (config = null default)
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyConfig = any

// Mock date to prevent snapshot failures due to timestamps
beforeAll(() => {
  vi.useFakeTimers()
  vi.setSystemTime(new Date('2025-01-01'))
})

afterAll(() => {
  vi.useRealTimers()
})

describe('API Endpoint Generators', () => {
  describe('generateGetEndpoint', () => {
    it('generates correct output for basic collection', () => {
      const result = generateGetEndpoint(apiEndpointData, minimalConfig as AnyConfig)
      expect(result).toMatchSnapshot()
    })

    it('includes team auth import', () => {
      const result = generateGetEndpoint(apiEndpointData, minimalConfig as AnyConfig)
      expect(result).toContain("import { resolveTeamAndCheckMembership } from '@fyit/crouton-auth/server/utils/team'")
    })

    it('includes queries import with correct naming', () => {
      const result = generateGetEndpoint(apiEndpointData, minimalConfig as AnyConfig)
      expect(result).toContain('import { getAllShopProducts, getShopProductsByIds }')
    })

    it('uses team-based queries', () => {
      const result = generateGetEndpoint(apiEndpointData, minimalConfig as AnyConfig)
      expect(result).toContain('resolveTeamAndCheckMembership(event)')
      expect(result).toContain('getAllShopProducts(team.id')
      expect(result).toContain('getShopProductsByIds(team.id, ids)')
    })

    it('scopes the list by the auto user refs even with no declared FK', () => {
      // Every collection has owner/createdBy/updatedBy columns, so every list can answer
      // "everything I own" / "what did I change". These used to be stripped as "not real FK
      // columns", which also cost any author-declared person ref its filter.
      const result = generateGetEndpoint(apiEndpointData, minimalConfig as AnyConfig)
      for (const f of ['owner', 'createdBy', 'updatedBy']) {
        expect(result).toContain(`${f}: query.${f} ? String(query.${f}) : undefined`)
      }
    })

    it('does not emit an unused locale variable when translations are configured', () => {
      const result = generateGetEndpoint(apiEndpointData, translationsConfig as AnyConfig)
      expect(result).not.toContain('const locale')
    })
  })

  describe('generatePostEndpoint', () => {
    it('generates correct output for basic collection', () => {
      const result = generatePostEndpoint(apiEndpointData, minimalConfig as AnyConfig)
      expect(result).toMatchSnapshot()
    })

    it('includes team auth import', () => {
      const result = generatePostEndpoint(apiEndpointData, minimalConfig as AnyConfig)
      expect(result).toContain("import { resolveTeamAndCheckMembership } from '@fyit/crouton-auth/server/utils/team'")
    })

    it('includes create query import', () => {
      const result = generatePostEndpoint(apiEndpointData, minimalConfig as AnyConfig)
      expect(result).toContain('import { createShopProduct }')
    })

    it('sets teamId and user fields', () => {
      const result = generatePostEndpoint(apiEndpointData, minimalConfig as AnyConfig)
      expect(result).toContain('teamId: team.id')
      expect(result).toContain('owner: user.id')
      expect(result).toContain('createdBy: user.id')
      expect(result).toContain('updatedBy: user.id')
    })

    it('handles date field conversion', () => {
      const result = generatePostEndpoint(apiWithDateData, minimalConfig as AnyConfig)
      expect(result).toContain('new Date(dataWithoutId.publishedAt)')
      expect(result).toContain('new Date(dataWithoutId.expiresAt)')
    })
  })

  describe('generatePatchEndpoint', () => {
    it('generates correct output for basic collection', () => {
      const result = generatePatchEndpoint(apiEndpointData, minimalConfig as AnyConfig)
      expect(result).toMatchSnapshot()
    })

    it('includes team auth import', () => {
      const result = generatePatchEndpoint(apiEndpointData, minimalConfig as AnyConfig)
      expect(result).toContain("import { resolveTeamAndCheckMembership } from '@fyit/crouton-auth/server/utils/team'")
    })

    it('includes update query import', () => {
      const result = generatePatchEndpoint(apiEndpointData, minimalConfig as AnyConfig)
      expect(result).toContain('import { updateShopProduct }')
    })

    it('validates required ID parameter', () => {
      const result = generatePatchEndpoint(apiEndpointData, minimalConfig as AnyConfig)
      expect(result).toContain("if (!productId)")
      expect(result).toContain("throw createError({ status: 400, statusText: 'Missing product ID' })")
    })

    it('only includes defined fields in updates', () => {
      const result = generatePatchEndpoint(apiWithDateData, minimalConfig as AnyConfig)
      expect(result).toContain('if (value !== undefined)')
      expect(result).toContain('updates[key] = value')
    })

    it('includes translation merge logic when configured (#1414: unconditional, per-locale)', () => {
      const result = generatePatchEndpoint(apiEndpointData, translationsConfig as AnyConfig)
      expect(result).toContain('if (body.translations) {')
      expect(result).toContain('...(existing?.translations ?? {})')
      expect(result).toContain('getShopProductsByIds')
      // null locale entry = delete that locale
      expect(result).toContain('if (patch === null)')
      expect(result).toContain('delete merged[loc]')
      // per-field merge for sent locales
      expect(result).toContain('merged[loc] = { ...merged[loc], ...patch }')
    })

    it('enforces the default-locale invariant post-merge, not on the wire (#1414)', () => {
      const result = generatePatchEndpoint(apiEndpointData, translationsConfig as AnyConfig)
      // the invariant guards the merged result
      expect(result).toContain('merged.en && merged.en.name')
      expect(result).toContain("'Translations for name (en) are required'")
      // and the PATCH wire schema carries no refine
      const schemaSection = result.slice(0, result.indexOf('defineEventHandler'))
      expect(schemaSection).not.toContain('.refine(')
    })
  })

  describe('generateDeleteEndpoint', () => {
    it('generates correct output for basic collection', () => {
      const result = generateDeleteEndpoint(apiEndpointData, minimalConfig as AnyConfig)
      expect(result).toMatchSnapshot()
    })

    it('includes team auth import', () => {
      const result = generateDeleteEndpoint(apiEndpointData, minimalConfig as AnyConfig)
      expect(result).toContain("import { resolveTeamAndCheckMembership } from '@fyit/crouton-auth/server/utils/team'")
    })

    it('includes delete query import', () => {
      const result = generateDeleteEndpoint(apiEndpointData, minimalConfig as AnyConfig)
      expect(result).toContain('import { deleteShopProduct }')
    })

    it('validates required ID parameter', () => {
      const result = generateDeleteEndpoint(apiEndpointData, minimalConfig as AnyConfig)
      expect(result).toContain("if (!productId)")
      expect(result).toContain("throw createError({ status: 400, statusText: 'Missing product ID' })")
    })
  })

  describe('generateMoveEndpoint', () => {
    it('generates correct output for hierarchy collection', () => {
      const result = generateMoveEndpoint(apiWithHierarchyData, minimalConfig as AnyConfig)
      expect(result).toMatchSnapshot()
    })

    it('includes team auth import', () => {
      const result = generateMoveEndpoint(apiWithHierarchyData, minimalConfig as AnyConfig)
      expect(result).toContain("import { resolveTeamAndCheckMembership } from '@fyit/crouton-auth/server/utils/team'")
    })

    it('includes updatePosition query import', () => {
      const result = generateMoveEndpoint(apiWithHierarchyData, minimalConfig as AnyConfig)
      expect(result).toContain('import { updatePositionShopCategory }')
    })

    it('validates order parameter', () => {
      const result = generateMoveEndpoint(apiWithHierarchyData, minimalConfig as AnyConfig)
      // a request without a body answers 400, not a crash (#5578)
      expect(result).toContain('readBody<{ order?: number, parentId?: string | null }>(event)')
      expect(result).toContain("if (typeof body?.order !== 'number')")
      expect(result).toContain("'order is required and must be a number'")
    })

    it('handles parentId being null for root items', () => {
      const result = generateMoveEndpoint(apiWithHierarchyData, minimalConfig as AnyConfig)
      expect(result).toContain('const parentId = body.parentId ?? null')
    })
  })

  describe('generateReorderEndpoint', () => {
    it('generates correct output for hierarchy collection', () => {
      const result = generateReorderEndpoint(apiWithHierarchyData, minimalConfig as AnyConfig)
      expect(result).toMatchSnapshot()
    })

    it('generates correct output for sortable collection', () => {
      const result = generateReorderEndpoint(apiWithSortableData, minimalConfig as AnyConfig)
      expect(result).toMatchSnapshot()
    })

    it('includes team auth import', () => {
      const result = generateReorderEndpoint(apiWithHierarchyData, minimalConfig as AnyConfig)
      expect(result).toContain("import { resolveTeamAndCheckMembership } from '@fyit/crouton-auth/server/utils/team'")
    })

    it('includes reorderSiblings query import', () => {
      const result = generateReorderEndpoint(apiWithHierarchyData, minimalConfig as AnyConfig)
      expect(result).toContain('import { reorderSiblingsShopCategories }')
    })

    it('validates updates array parameter', () => {
      const result = generateReorderEndpoint(apiWithHierarchyData, minimalConfig as AnyConfig)
      expect(result).toContain('readBody<{ updates?: { id: string, order: number }[] }>(event)')
      expect(result).toContain("if (!Array.isArray(body?.updates))")
      expect(result).toContain("'updates must be an array'")
    })

    it('validates each update has id and order', () => {
      const result = generateReorderEndpoint(apiWithHierarchyData, minimalConfig as AnyConfig)
      expect(result).toContain('!update.id')
      expect(result).toContain("typeof update.order !== 'number'")
    })
  })
})

describe('team reference checks (#3378)', () => {
  const withRefs: AnyConfig = {
    ...apiEndpointData,
    fields: [
      ...apiEndpointData.fields,
      { name: 'categoryId', type: 'string', refTarget: 'categories', zod: 'z.string()', meta: {} },
      { name: 'ownerRef', type: 'string', refTarget: 'users', refScope: 'external', zod: 'z.string()', meta: {} },
    ],
  }

  it('POST asserts references before create', () => {
    const code = generatePostEndpoint(withRefs, minimalConfig as AnyConfig)
    const a = code.indexOf('await assert')
    expect(a).toBeGreaterThan(-1)
    expect(code).toContain('(team.id, body)')
    expect(code.indexOf('await create')).toBeGreaterThan(a)
    expect(code).toMatch(/import \{ create\w+, assert\w+References, assert\w+TeamMembers \}/)
  })

  it('PATCH asserts references before update', () => {
    const code = generatePatchEndpoint(withRefs, minimalConfig as AnyConfig)
    const a = code.indexOf('await assert')
    expect(a).toBeGreaterThan(-1)
    expect(code.indexOf('await update')).toBeGreaterThan(a)
  })

  it('emits nothing without team-scoped references', () => {
    expect(generatePostEndpoint(apiEndpointData, minimalConfig as AnyConfig)).not.toContain('References')
    expect(generatePatchEndpoint(apiEndpointData, minimalConfig as AnyConfig)).not.toContain('References')
  })
})

describe('Activité recording in generated endpoints (#4766)', () => {
  const KEY = "collection: 'shopProducts'"

  it('POST calls crouton:activity with operation create after the create', () => {
    const code = generatePostEndpoint(apiEndpointData, minimalConfig as AnyConfig)
    expect(code).toMatch(/^import \{[^}]*\buseServerHooks\b[^}]*\} from 'nuxt\/server'$/m)
    expect(code).not.toContain('nitropack')
    const create = code.indexOf('await createShopProduct(')
    const hook = code.indexOf("callHook('crouton:activity'")
    expect(create).toBeGreaterThan(-1)
    expect(hook).toBeGreaterThan(create)
    expect(code).toContain("operation: 'create'")
    expect(code).toContain(KEY)
    expect(code).toContain('itemId: result.id, after: result')
    expect(code).not.toContain('source:')
    // the hook is guarded so a failure never fails the save
    expect(code.slice(code.lastIndexOf('try {', hook), hook)).toContain('try {')
    expect(code.slice(hook)).toContain('catch (err)')
  })

  for (const [verb, gen, op, call] of [
    ['PATCH', generatePatchEndpoint, 'update', 'await updateShopProduct('],
    ['DELETE', generateDeleteEndpoint, 'delete', 'await deleteShopProduct('],
  ] as const) {
    it(`${verb} reads the plain row inside try/catch before the save and passes before`, () => {
      const code = gen(apiEndpointData, minimalConfig as AnyConfig)
      expect(code).toContain("import { eq, and } from 'drizzle-orm'")
      expect(code).toContain("import { shopProducts } from '../../../../database/schema'")
      const read = code.indexOf('(useDB() as any).select().from(shopProducts)')
      const save = code.indexOf(call)
      const hook = code.indexOf("callHook('crouton:activity'")
      expect(read).toBeGreaterThan(-1)
      expect(save).toBeGreaterThan(read)
      expect(hook).toBeGreaterThan(save)
      expect(code.slice(code.indexOf('let before'), read)).toContain('try {')
      expect(code.slice(read, save)).toContain('catch { before = null }')
      expect(code).toContain('eq(shopProducts.teamId, team.id)')
      expect(code).toContain(`operation: '${op}'`)
      expect(code).toContain(KEY)
      expect(code).toMatch(/itemId: productId, before/)
      // the before read never uses get…ByIds
      expect(code).not.toContain('getShopProductsByIds')
    })
  }

  it('PATCH with translations keeps get…ByIds only in the translations merge, before the before-read', () => {
    const code = generatePatchEndpoint(apiEndpointData, translationsConfig as AnyConfig)
    const byIds = code.lastIndexOf('getShopProductsByIds(')
    expect(byIds).toBeGreaterThan(-1)
    expect(byIds).toBeLessThan(code.indexOf('let before'))
  })

  it('move / reorder output does not record activity', () => {
    expect(generateMoveEndpoint(apiWithHierarchyData, minimalConfig as AnyConfig)).not.toContain('crouton:activity')
    expect(generateReorderEndpoint(apiWithHierarchyData, minimalConfig as AnyConfig)).not.toContain('crouton:activity')
    expect(generateReorderEndpoint(apiWithSortableData, minimalConfig as AnyConfig)).not.toContain('crouton:activity')
  })
})
