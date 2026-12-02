// Generator for a per-collection API route handler test (<Collection>.api.test.ts).
//
// Emitted next to each generated collection (#785/#791) alongside the schema-smoke
// test (#788). Where the schema-smoke proves the Zod schema, this proves the
// generated endpoint *handlers* — the runtime logic most likely to regress:
//
//   • team-scoping — an unauthenticated request is rejected and never writes;
//     the happy path calls the query with the resolved team's id (flip the
//     `teamId: team.id` in a handler and this turns red).
//   • error paths — an invalid body is rejected before any write, a missing id
//     param 400s, and a not-found surfaced by the query becomes a 404.
//   • Activité (#4766) — a successful create/update/delete asks for exactly one
//     `crouton:activity` entry, a failed save none, and a failing hook or
//     before-read never fails the save.
//
// It is runtime-free-ish: no Nuxt server, no DB, no network. The team-auth util,
// the generated queries module and `nitropack/runtime` (useNitroApp → hookSpy) are
// `vi.mock`ed, `useDB` is a chainable select().from().where() global, the H3/Nitro auto-imports the
// handlers rely on are provided as globals via `vi.hoisted` (so the route's
// `export default defineEventHandler(...)` evaluates at import), and each handler
// is driven with a plain fake H3 event. The e2e fixture smoke still owns the real
// boot + CRUD; this is the unit-level complement.
//
// Opt-in via `--tests` (same gate as the schema-smoke; off by default, #2286). The
// assertions are engineered to be schema-shape-independent (mock/control-flow
// driven); the only body-shape-dependent case (invalid-body → rejected) is
// emitted only when an invalid sample is derivable, degrading gracefully.

import { toSnakeCase } from '../utils/helpers.ts'
import { buildCollectionSample, objectLiteral } from './collection-test.ts'

/** Mirror the API directory naming from generate-collection.ts (`${layer}-${plural}`,
 *  or the `crouton-<collection>` form for system layers). */
function apiPathFor(layer: string, plural: string, collection: string): string {
  if (layer.startsWith('crouton-')) {
    return toSnakeCase(`crouton_${collection}`).replace(/_/g, '-')
  }
  return `${layer}-${plural}`
}

/**
 * Generate the source of a `<Collection>.api.test.ts` handler test.
 * Returns the file content as a string (the orchestrator decides whether to
 * write it, honouring `--tests`).
 */
import { resolveAccess } from './api-endpoints.ts'
import { isListField } from '../utils/list-fields.ts'
import { collectTeamRefFields, collectPersonRefFields } from '../utils/team-ref-fields.ts'

/**
 * Query mocks that only exist for some collections (reference checks, tree/sort helpers).
 * Split out of generateApiTest to keep it small.
 */
function optionalQueryExports(data: Record<string, any>, S: string, P: string, hierarchy: boolean, hasReorder: boolean): string[] {
  const out: string[] = []
  if (collectTeamRefFields(data).length > 0) out.push(`assert${S}References: vi.fn()`)
  if (collectPersonRefFields(data).length > 0) out.push(`assert${S}TeamMembers: vi.fn()`)
  if (hierarchy) out.push(`updatePosition${S}: vi.fn()`)
  if (hasReorder) out.push(`reorderSiblings${P}: vi.fn()`)
  return out
}

/**
 * Same-team reference test cases for POST/PATCH (#3378/#3424), split out of generateApiTest to keep it small.
 */
function buildRefCases(ctx: { S: string, idParam: string, assertFn: string, hasTeamRefs: boolean, optionalRef: any, teamRefs: any[] }): { postRefCases: string, patchRefCases: string } {
  const { S, idParam, assertFn, hasTeamRefs, optionalRef, teamRefs } = ctx
  // Same-team reference check (#3378/#3424). The queries module is mocked here, so these prove the
  // ROUTE wiring (check runs before the write, its rejection stops the write, a null optional
  // reference passes); the check itself is tested against a real database in its own package.
    // Body fragment carrying every reference field with the given id (list refs take an array).
  const refBody = (id: string) => teamRefs.map(f => `${f.name}: ${isListField(f) ? `['${id}']` : `'${id}'`}`).join(', ')
  const refMatch = (id: string) => `expect.objectContaining({ ${refBody(id)} })`
  const refRejection = (bodyFor: (id: string) => string, call: (b: string) => string, writeFn: string) => `
    it('rejects a reference to another team\\'s record (400) and never writes', async () => {
      ;(${assertFn} as any).mockRejectedValueOnce(Object.assign(new Error('Invalid reference'), { status: 400 }))
      await expect(${call(bodyFor('other_team_ref'))}).rejects.toMatchObject({ status: 400 })
      expect(${assertFn}).toHaveBeenCalledWith(TEAM.id, ${refMatch('other_team_ref')})
      expect(${writeFn}).not.toHaveBeenCalled()
    })

    it('rejects a reference id that does not exist (400) and never writes', async () => {
      ;(${assertFn} as any).mockRejectedValueOnce(Object.assign(new Error('Invalid reference'), { status: 400 }))
      await expect(${call(bodyFor('missing_ref'))}).rejects.toMatchObject({ status: 400 })
      expect(${assertFn}).toHaveBeenCalledWith(TEAM.id, ${refMatch('missing_ref')})
      expect(${writeFn}).not.toHaveBeenCalled()
    })`
  const postBody = (id: string) => `{ ...VALID_BODY, ${refBody(id)} }`
  const patchBody = (id: string) => `{ ${refBody(id)} }`
  const postCall = (b: string) => `postHandler({ __body: ${b} } as any)`
  const patchCall = (b: string) => `patchHandler({ __params: { ${idParam}: 'rec_1' }, __body: ${b} } as any)`
  const postRefCases = hasTeamRefs ? `
${refRejection(postBody, postCall, `create${S}`)}

    it('accepts references that belong to the team', async () => {
      ;(${assertFn} as any).mockResolvedValue(undefined)
      ;(create${S} as any).mockResolvedValue({ id: 'rec_1' })
      await ${postCall(postBody('ref_1'))}
      expect(${assertFn}).toHaveBeenCalledWith(TEAM.id, ${refMatch('ref_1')})
      expect(create${S}).toHaveBeenCalledWith(expect.objectContaining({ ${refBody('ref_1')} }))
    })${optionalRef ? `

    it('accepts null for the optional reference \`${optionalRef.name}\`', async () => {
      ;(${assertFn} as any).mockResolvedValue(undefined)
      ;(create${S} as any).mockResolvedValue({ id: 'rec_1' })
      await postHandler({ __body: { ...VALID_BODY, ${optionalRef.name}: null } } as any)
      expect(create${S}).toHaveBeenCalled()
    })` : ''}` : ''
  const patchRefCases = hasTeamRefs ? `
${refRejection(patchBody, patchCall, `update${S}`)}

    it('accepts references that belong to the team', async () => {
      ;(${assertFn} as any).mockResolvedValue(undefined)
      ;(update${S} as any).mockResolvedValue({ id: 'rec_1' })
      await ${patchCall(patchBody('ref_1'))}
      expect(${assertFn}).toHaveBeenCalledWith(TEAM.id, ${refMatch('ref_1')})
      expect(update${S}).toHaveBeenCalled()
    })${optionalRef ? `

    it('accepts null for the optional reference \`${optionalRef.name}\`', async () => {
      ;(${assertFn} as any).mockResolvedValue(undefined)
      ;(update${S} as any).mockResolvedValue({ id: 'rec_1' })
      await patchHandler({ __params: { ${idParam}: 'rec_1' }, __body: { ${optionalRef.name}: null } } as any)
      expect(update${S}).toHaveBeenCalled()
    })` : ''}` : ''
  return { postRefCases, patchRefCases }
}

export function generateApiTest(data: Record<string, any>, config: Record<string, any> | null = null): string {
  const { layer, plural, singular, camelCase, pascalCase, pascalCasePlural, layerPascalCase, originalCollectionName } = data

  const S = `${layerPascalCase}${pascalCase}`        // ShopProduct      — singular query suffix
  const P = `${layerPascalCase}${pascalCasePlural}`  // ShopProducts     — plural query suffix
  const apiPath = apiPathFor(layer, plural, originalCollectionName || singular || plural)
  const idParam = `${camelCase}Id`                   // productId        — router param + filename
  const routeBase = `./server/api/teams/[id]/${apiPath}`

  // Declared access (#3148): guarded handlers call requireCan (#4108), so the
  // mocked team-auth module must expose it too. No access → output unchanged.
  const access = resolveAccess(data)
  const usesRoleGuard = access.create === 'admin' || access.reorder === 'admin'
  const listOwn = access.list === 'own'

  const hierarchy = data.hierarchy?.enabled === true
  const sortable = !hierarchy && data.sortable?.enabled === true
  const hasReorder = hierarchy || sortable
  const orderField = hierarchy
    ? (data.hierarchy.orderField || 'order')
    : (sortable ? (data.sortable.orderField || 'order') : 'order')

  // --- mock factory: every query name the routes import must be present, else the
  // route gets `undefined` for it and throws on call. Extra exports are harmless.
  const queryExports = [
    `getAll${P}: vi.fn()`,
    `get${P}ByIds: vi.fn()`,
    `create${S}: vi.fn()`,
    `update${S}: vi.fn()`,
    `delete${S}: vi.fn()`,
  ]
  queryExports.push(...optionalQueryExports(data, S, P, hierarchy, hasReorder))

  // Named imports we assert against.
  const queryImports = [`getAll${P}`, `create${S}`, `update${S}`, `delete${S}`]
  const teamRefs = collectTeamRefFields(data)
  const hasTeamRefs = teamRefs.length > 0
  const assertFn = `assert${S}References`
  if (hasTeamRefs) queryImports.push(assertFn)
  // An optional reference for the "null is fine" case — single preferred, list refs too: optional
  // fields are `.nullish()` on the wire either way (#3424, #3600)
  const optionalRef = teamRefs.find(f => !f.meta?.required && !isListField(f)) ?? teamRefs.find(f => !f.meta?.required)
  if (hierarchy) queryImports.push(`updatePosition${S}`)
  if (hasReorder) queryImports.push(`reorderSiblings${P}`)

  // Handler imports.
  const handlerImports = [
    `import getHandler from '${routeBase}/index.get.ts'`,
    `import postHandler from '${routeBase}/index.post.ts'`,
    `import patchHandler from '${routeBase}/[${idParam}].patch.ts'`,
    `import deleteHandler from '${routeBase}/[${idParam}].delete.ts'`,
  ]
  if (hierarchy) handlerImports.push(`import moveHandler from '${routeBase}/[${idParam}]/move.patch.ts'`)
  if (hasReorder) handlerImports.push(`import reorderHandler from '${routeBase}/reorder.patch.ts'`)

  // --- POST happy/invalid bodies, reusing the single-sourced sample derivation (#788).
  const { validEntries, requiredPlain } = buildCollectionSample(data, config)
  const validBodyLiteral = objectLiteral(validEntries, '  ')
  let invalidConst = ''
  let invalidPostCase = ''
  if (requiredPlain.length > 0) {
    const omit = requiredPlain[0].name
    const invalidEntries = validEntries.filter((e: string) => !e.startsWith(`${omit}:`))
    invalidConst = `\nconst INVALID_BODY = ${objectLiteral(invalidEntries, '  ')}`
    invalidPostCase = `

    it('rejects an invalid body before writing', async () => {
      // required \`${omit}\` omitted → readValidatedBody throws → no write happens
      await expect(postHandler({ __body: INVALID_BODY } as any)).rejects.toBeTruthy()
      expect(create${S}).not.toHaveBeenCalled()
    })`
  }

  const { postRefCases, patchRefCases } = buildRefCases({ S, idParam, assertFn, hasTeamRefs, optionalRef, teamRefs })

  // --- describe blocks
  const getBlock = `
  describe('index.get', () => {
    it('rejects an unauthenticated request', async () => {
      unauth()
      await expect(getHandler({ __query: {} } as any)).rejects.toBeTruthy()
      expect(getAll${P}).not.toHaveBeenCalled()
    })

    it('lists scoped to the resolved team', async () => {
      ;(getAll${P} as any).mockResolvedValue([])
      await getHandler({ __query: {} } as any)
      expect(getAll${P}).toHaveBeenCalled()
      // first positional arg is always the resolved team id (FK filters ride in opts)
      expect((getAll${P} as any).mock.calls[0][0]).toBe(TEAM.id)
    })${listOwn ? `

    it('scopes a member to their own rows (list: own)', async () => {
      ;(getAll${P} as any).mockResolvedValue([])
      await getHandler({ __query: {} } as any)
      expect((getAll${P} as any).mock.calls[0][1]).toMatchObject({ ownerId: USER.id })
    })

    it('scopes ?ids= lookups to their own rows (list: own)', async () => {
      ;(get${P}ByIds as any).mockResolvedValue([])
      await getHandler({ __query: { ids: 'a,b' } } as any)
      expect((get${P}ByIds as any).mock.calls[0][2]).toBe(USER.id)
    })` : ''}
  })`

  const postBlock = `
  describe('index.post', () => {
    it('rejects an unauthenticated request and never writes', async () => {
      unauth()
      await expect(postHandler({ __body: VALID_BODY } as any)).rejects.toBeTruthy()
      expect(create${S}).not.toHaveBeenCalled()
      expect(hookSpy).not.toHaveBeenCalled()
    })

    it('creates scoped to the resolved team', async () => {
      ;(create${S} as any).mockResolvedValue({ id: 'rec_1' })
      const result = await postHandler({ __body: VALID_BODY } as any)
      expect(create${S}).toHaveBeenCalledWith(expect.objectContaining({ teamId: TEAM.id, owner: USER.id }))
      expect(result).toMatchObject({ id: 'rec_1' })
    })

    it('records one Activité entry on a successful create', async () => {
      ;(create${S} as any).mockResolvedValue({ id: 'rec_1' })
      const ev = { __body: VALID_BODY } as any
      await postHandler(ev)
      expect(hookSpy).toHaveBeenCalledTimes(1)
      expect(hookSpy).toHaveBeenCalledWith('crouton:activity', expect.objectContaining({ operation: 'create', teamId: TEAM.id, event: ev, collection: COLLECTION, itemId: 'rec_1' }))
    })

    it('a failing Activité hook never fails the save', async () => {
      vi.spyOn(console, 'error').mockImplementation(() => {})
      hookSpy.mockRejectedValueOnce(new Error('boom'))
      ;(create${S} as any).mockResolvedValue({ id: 'rec_1' })
      await expect(postHandler({ __body: VALID_BODY } as any)).resolves.toMatchObject({ id: 'rec_1' })
      expect(create${S}).toHaveBeenCalled()
    })${invalidPostCase}${postRefCases}
  })`

  const patchBlock = `
  describe('[${idParam}].patch', () => {
    it('400s when the id param is missing', async () => {
      await expect(patchHandler({ __params: {}, __body: {} } as any)).rejects.toMatchObject({ status: 400 })
    })

    it('rejects an unauthenticated request and never writes', async () => {
      unauth()
      await expect(patchHandler({ __params: { ${idParam}: 'rec_1' }, __body: {} } as any)).rejects.toBeTruthy()
      expect(update${S}).not.toHaveBeenCalled()
      expect(hookSpy).not.toHaveBeenCalled()
    })

    it('updates scoped to the resolved team', async () => {
      ;(update${S} as any).mockResolvedValue({ id: 'rec_1' })
      await patchHandler({ __params: { ${idParam}: 'rec_1' }, __body: {} } as any)
      expect(update${S}).toHaveBeenCalledWith('rec_1', TEAM.id, USER.id, expect.anything(), expect.anything())
    })

    it('propagates a not-found from the query as a 404', async () => {
      ;(update${S} as any).mockRejectedValue(Object.assign(new Error('not found'), { status: 404 }))
      await expect(patchHandler({ __params: { ${idParam}: 'missing' }, __body: {} } as any)).rejects.toMatchObject({ status: 404 })
      expect(hookSpy).not.toHaveBeenCalled()
    })

    it('records one Activité entry on a successful update', async () => {
      ;(update${S} as any).mockResolvedValue({ id: 'rec_1' })
      const ev = { __params: { ${idParam}: 'rec_1' }, __body: {} } as any
      await patchHandler(ev)
      expect(hookSpy).toHaveBeenCalledTimes(1)
      expect(hookSpy).toHaveBeenCalledWith('crouton:activity', expect.objectContaining({ operation: 'update', teamId: TEAM.id, event: ev, collection: COLLECTION, itemId: 'rec_1' }))
    })

    it('a failing Activité hook never fails the save', async () => {
      vi.spyOn(console, 'error').mockImplementation(() => {})
      hookSpy.mockRejectedValueOnce(new Error('boom'))
      ;(update${S} as any).mockResolvedValue({ id: 'rec_1' })
      await expect(patchHandler({ __params: { ${idParam}: 'rec_1' }, __body: {} } as any)).resolves.toMatchObject({ id: 'rec_1' })
      expect(update${S}).toHaveBeenCalled()
    })

    it('a failing before-read never fails the save', async () => {
      whereSpy.mockRejectedValueOnce(new Error('db'))
      ;(update${S} as any).mockResolvedValue({ id: 'rec_1' })
      await expect(patchHandler({ __params: { ${idParam}: 'rec_1' }, __body: {} } as any)).resolves.toMatchObject({ id: 'rec_1' })
      expect(hookSpy).toHaveBeenCalledTimes(1)
      expect(hookSpy).toHaveBeenCalledWith('crouton:activity', expect.objectContaining({ before: null }))
    })${patchRefCases}
  })`

  const deleteBlock = `
  describe('[${idParam}].delete', () => {
    it('400s when the id param is missing', async () => {
      await expect(deleteHandler({ __params: {} } as any)).rejects.toMatchObject({ status: 400 })
    })

    it('rejects an unauthenticated request and never writes', async () => {
      unauth()
      await expect(deleteHandler({ __params: { ${idParam}: 'rec_1' } } as any)).rejects.toBeTruthy()
      expect(delete${S}).not.toHaveBeenCalled()
      expect(hookSpy).not.toHaveBeenCalled()
    })

    it('deletes scoped to the resolved team', async () => {
      ;(delete${S} as any).mockResolvedValue({ success: true })
      await deleteHandler({ __params: { ${idParam}: 'rec_1' } } as any)
      expect(delete${S}).toHaveBeenCalledWith('rec_1', TEAM.id, USER.id, expect.anything())
    })

    it('propagates a not-found from the query as a 404', async () => {
      ;(delete${S} as any).mockRejectedValue(Object.assign(new Error('not found'), { status: 404 }))
      await expect(deleteHandler({ __params: { ${idParam}: 'missing' } } as any)).rejects.toMatchObject({ status: 404 })
      expect(hookSpy).not.toHaveBeenCalled()
    })

    it('records one Activité entry on a successful delete', async () => {
      ;(delete${S} as any).mockResolvedValue({ success: true })
      const ev = { __params: { ${idParam}: 'rec_1' } } as any
      await deleteHandler(ev)
      expect(hookSpy).toHaveBeenCalledTimes(1)
      expect(hookSpy).toHaveBeenCalledWith('crouton:activity', expect.objectContaining({ operation: 'delete', teamId: TEAM.id, event: ev, collection: COLLECTION, itemId: 'rec_1' }))
    })

    it('a failing Activité hook never fails the save', async () => {
      vi.spyOn(console, 'error').mockImplementation(() => {})
      hookSpy.mockRejectedValueOnce(new Error('boom'))
      ;(delete${S} as any).mockResolvedValue({ success: true })
      await expect(deleteHandler({ __params: { ${idParam}: 'rec_1' } } as any)).resolves.toMatchObject({ success: true })
      expect(delete${S}).toHaveBeenCalled()
    })

    it('a failing before-read never fails the save', async () => {
      whereSpy.mockRejectedValueOnce(new Error('db'))
      ;(delete${S} as any).mockResolvedValue({ success: true })
      await expect(deleteHandler({ __params: { ${idParam}: 'rec_1' } } as any)).resolves.toMatchObject({ success: true })
      expect(hookSpy).toHaveBeenCalledTimes(1)
      expect(hookSpy).toHaveBeenCalledWith('crouton:activity', expect.objectContaining({ before: null }))
    })
  })`

  const moveBlock = hierarchy ? `
  describe('[${idParam}]/move.patch', () => {
    it('400s when the id param is missing', async () => {
      await expect(moveHandler({ __params: {}, __body: { order: 0 } } as any)).rejects.toMatchObject({ status: 400 })
    })

    it('rejects an unauthenticated request', async () => {
      unauth()
      await expect(moveHandler({ __params: { ${idParam}: 'rec_1' }, __body: { order: 0 } } as any)).rejects.toBeTruthy()
      expect(updatePosition${S}).not.toHaveBeenCalled()
    })

    it('400s on an invalid order', async () => {
      await expect(moveHandler({ __params: { ${idParam}: 'rec_1' }, __body: {} } as any)).rejects.toMatchObject({ status: 400 })
    })

    it('moves scoped to the resolved team', async () => {
      ;(updatePosition${S} as any).mockResolvedValue({ id: 'rec_1' })
      await moveHandler({ __params: { ${idParam}: 'rec_1' }, __body: { order: 0 } } as any)
      expect(updatePosition${S}).toHaveBeenCalledWith(TEAM.id, 'rec_1', null, 0)
    })
  })` : ''

  const reorderBlock = hasReorder ? `
  describe('reorder.patch', () => {
    it('rejects an unauthenticated request', async () => {
      unauth()
      await expect(reorderHandler({ __body: { updates: [] } } as any)).rejects.toBeTruthy()
      expect(reorderSiblings${P}).not.toHaveBeenCalled()
    })

    it('400s when updates is not an array', async () => {
      await expect(reorderHandler({ __body: {} } as any)).rejects.toMatchObject({ status: 400 })
    })

    it('reorders scoped to the resolved team', async () => {
      ;(reorderSiblings${P} as any).mockResolvedValue([])
      await reorderHandler({ __body: { updates: [{ id: 'a', ${orderField}: 0 }] } } as any)
      expect((reorderSiblings${P} as any).mock.calls[0][0]).toBe(TEAM.id)
    })
  })` : ''

  const blocks = [getBlock, postBlock, patchBlock, deleteBlock, moveBlock, reorderBlock].filter(Boolean).join('\n')

  const header = `// @ts-nocheck
/**
 * @crouton-generated
 * @collection ${plural}
 * @layer ${layer}
 *
 * API route handler test (#791): drives the generated endpoint handlers with a
 * mocked team-auth util + queries module and a fake H3 event. Covers what the
 * schema-smoke can't — team-scoping (unauthenticated → rejected; queries called
 * with the resolved team id) and error paths (invalid body → rejected, missing
 * id → 400, not-found → 404) and Activité (#4766: a successful save asks for
 * one crouton:activity entry, a failed save none, a failing hook or before-read
 * never fails the save). Runtime-free: no Nuxt/DB, no network.
 * Regenerate with --force --tests.
 */
`

  return `${header}import { describe, it, expect, vi, beforeEach } from 'vitest'

// The generated handlers reference Nitro/H3 auto-imports as globals. Define them
// BEFORE the route modules import (vi.hoisted runs first) so that the route's
// \`export default defineEventHandler(...)\` evaluates. \`createError\` attaches its
// fields to the thrown Error so status codes stay assertable.
// Activité (#4766): hookSpy stands in for useNitroApp().hooks.callHook, whereSpy
// resolves the endpoints' plain "before" read (useDB().select().from().where()).
const { hookSpy, whereSpy } = vi.hoisted(() => ({ hookSpy: vi.fn(), whereSpy: vi.fn() }))
vi.hoisted(() => {
  const g = globalThis as any
  g.useDB = () => ({ select: () => ({ from: () => ({ where: (...a: any[]) => whereSpy(...a) }) }) })
  g.defineEventHandler = (fn: any) => fn
  g.useServerTiming = () => ({ start: () => ({ end: () => {} }) })
  g.getQuery = (event: any) => event?.__query ?? {}
  g.getRouterParams = (event: any) => event?.__params ?? {}
  g.readBody = async (event: any) => event?.__body
  g.readValidatedBody = async (event: any, validate: any) => validate(event?.__body)
  g.createError = (err: any) => Object.assign(new Error(err?.statusText || err?.message || 'error'), err)
})

vi.mock('nitropack/runtime', () => ({
  useNitroApp: () => ({ hooks: { callHook: hookSpy } }),
}))
vi.mock('@fyit/crouton-auth/server/utils/team', () => ({
  resolveTeamAndCheckMembership: vi.fn(),
}))
// Action checks (#4108): the test caller has no action, so update/delete and
// list: 'own' stay scoped to the caller's own rows.
vi.mock('@fyit/crouton-auth/server/utils/team-auth', () => ({
  can: vi.fn().mockResolvedValue(false),
  requireCan: vi.fn(),
}))
vi.mock('./server/database/queries', () => ({
  ${queryExports.join(',\n  ')},
}))

import { resolveTeamAndCheckMembership } from '@fyit/crouton-auth/server/utils/team'${usesRoleGuard ? `\nimport { requireCan } from '@fyit/crouton-auth/server/utils/team-auth'` : ''}
import {
  ${queryImports.join(',\n  ')},
} from './server/database/queries'
${handlerImports.join('\n')}

const TEAM = { id: 'team_1' }
const USER = { id: 'user_1' }
const MEMBERSHIP = { role: 'member' }
const COLLECTION = '${data.layerCamelCase}${pascalCasePlural}'
const VALID_BODY = ${validBodyLiteral}${invalidConst}

${usesRoleGuard
    ? `const authed = () => {
  ;(resolveTeamAndCheckMembership as any).mockResolvedValue({ team: TEAM, user: USER, membership: MEMBERSHIP })
  // guarded handlers: the test caller has the action
  ;(requireCan as any).mockResolvedValue({ team: TEAM, user: USER, membership: { role: 'admin' } })
}
const unauth = () => {
  ;(resolveTeamAndCheckMembership as any).mockRejectedValueOnce(Object.assign(new Error('Not a team member'), { status: 403 }))
  ;(requireCan as any).mockRejectedValueOnce(Object.assign(new Error('Not a team member'), { status: 403 }))
}`
    : `const authed = () => (resolveTeamAndCheckMembership as any).mockResolvedValue({ team: TEAM, user: USER, membership: MEMBERSHIP })
const unauth = () => (resolveTeamAndCheckMembership as any).mockRejectedValueOnce(Object.assign(new Error('Not a team member'), { status: 403 }))`}

beforeEach(() => {
  vi.clearAllMocks()
  vi.restoreAllMocks()
  hookSpy.mockReset().mockResolvedValue(undefined)
  whereSpy.mockReset().mockResolvedValue([])
  authed()
})

describe('${layer}/${plural} API handlers (generated)', () => {
${blocks}
})
`
}
