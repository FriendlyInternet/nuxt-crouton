// @ts-nocheck
/**
 * @crouton-generated
 * @collection products
 * @layer sales
 *
 * API route handler test (#791): drives the generated endpoint handlers with a
 * mocked team-auth util + queries module and a fake H3 event. Covers what the
 * schema-smoke can't — team-scoping (unauthenticated → rejected; queries called
 * with the resolved team id) and error paths (invalid body → rejected, missing
 * id → 400, not-found → 404). Runtime-free: no Nuxt/DB, no network.
 * Regenerate with --force; suppress with --no-tests.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'

// The generated handlers reference Nitro/H3 auto-imports as globals. Define them
// BEFORE the route modules import (vi.hoisted runs first) so that the route's
// `export default defineEventHandler(...)` evaluates. `createError` attaches its
// fields to the thrown Error so status codes stay assertable.
vi.hoisted(() => {
  const g = globalThis as any
  g.defineEventHandler = (fn: any) => fn
  g.useServerTiming = () => ({ start: () => ({ end: () => {} }) })
  g.getQuery = (event: any) => event?.__query ?? {}
  g.getRouterParams = (event: any) => event?.__params ?? {}
  g.readBody = async (event: any) => event?.__body
  g.readValidatedBody = async (event: any, validate: any) => validate(event?.__body)
  g.createError = (err: any) => Object.assign(new Error(err?.statusText || err?.message || 'error'), err)
  // Hand edits (#4146): delete/reorder pass useDB() to captureConfigWrite (mocked below)
  g.useDB = () => ({})
})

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
  getAllSalesProducts: vi.fn(),
  getSalesProductsByIds: vi.fn(),
  createSalesProduct: vi.fn(),
  updateSalesProduct: vi.fn(),
  deleteSalesProduct: vi.fn(),
  reorderSiblingsSalesProducts: vi.fn(),
  // Hand edit (#3378): create/update check every reference belongs to the team
  assertSalesProductReferences: vi.fn(),
}))
// Hand edit: every write is captured for config sync; not under test here
vi.mock('../../server/utils/config-capture', () => ({
  captureConfigWrite: vi.fn(),
}))
// Hand edit (#4813): writes ask for an Activité entry through the Nitro hook; not under test here
vi.mock('nitropack/runtime', () => ({ useNitroApp: () => ({ hooks: { callHook: async () => {} } }) }))

import { resolveTeamAndCheckMembership } from '@fyit/crouton-auth/server/utils/team'
import {
  getAllSalesProducts,
  createSalesProduct,
  updateSalesProduct,
  deleteSalesProduct,
  reorderSiblingsSalesProducts,
  assertSalesProductReferences,
} from './server/database/queries'
import getHandler from './server/api/teams/[id]/sales-products/index.get.ts'
import postHandler from './server/api/teams/[id]/sales-products/index.post.ts'
import patchHandler from './server/api/teams/[id]/sales-products/[productId].patch.ts'
import deleteHandler from './server/api/teams/[id]/sales-products/[productId].delete.ts'
import reorderHandler from './server/api/teams/[id]/sales-products/reorder.patch.ts'

const TEAM = { id: 'team_1' }
const USER = { id: 'user_1' }
const MEMBERSHIP = { role: 'member' }
const VALID_BODY = {
  eventId: 'sample',
  categoryId: 'sample',
  locationId: 'sample',
  title: 'sample',
  price: 1,
}
const INVALID_BODY = {
  categoryId: 'sample',
  locationId: 'sample',
  title: 'sample',
  price: 1,
}

const authed = () => (resolveTeamAndCheckMembership as any).mockResolvedValue({ team: TEAM, user: USER, membership: MEMBERSHIP })
const unauth = () => (resolveTeamAndCheckMembership as any).mockRejectedValueOnce(Object.assign(new Error('Not a team member'), { status: 403 }))

beforeEach(() => {
  vi.clearAllMocks()
  authed()
})

describe('sales/products API handlers (generated)', () => {

  describe('index.get', () => {
    it('rejects an unauthenticated request', async () => {
      unauth()
      await expect(getHandler({ __query: {} } as any)).rejects.toBeTruthy()
      expect(getAllSalesProducts).not.toHaveBeenCalled()
    })

    it('lists scoped to the resolved team', async () => {
      ;(getAllSalesProducts as any).mockResolvedValue([])
      await getHandler({ __query: {} } as any)
      expect(getAllSalesProducts).toHaveBeenCalled()
      // first positional arg is always the resolved team id (FK filters ride in opts)
      expect((getAllSalesProducts as any).mock.calls[0][0]).toBe(TEAM.id)
    })
  })

  describe('index.post', () => {
    it('rejects an unauthenticated request and never writes', async () => {
      unauth()
      await expect(postHandler({ __body: VALID_BODY } as any)).rejects.toBeTruthy()
      expect(createSalesProduct).not.toHaveBeenCalled()
    })

    it('creates scoped to the resolved team', async () => {
      ;(createSalesProduct as any).mockResolvedValue({ id: 'rec_1' })
      const result = await postHandler({ __body: VALID_BODY } as any)
      expect(createSalesProduct).toHaveBeenCalledWith(expect.objectContaining({ teamId: TEAM.id, owner: USER.id }))
      expect(assertSalesProductReferences).toHaveBeenCalledWith(TEAM.id, expect.anything())
      expect(result).toMatchObject({ id: 'rec_1' })
    })

    it('refuses a reference to another team\'s record before writing (#3378)', async () => {
      ;(assertSalesProductReferences as any).mockRejectedValueOnce(Object.assign(new Error('bad reference'), { status: 400 }))
      await expect(postHandler({ __body: VALID_BODY } as any)).rejects.toMatchObject({ status: 400 })
      expect(createSalesProduct).not.toHaveBeenCalled()
    })

    it('rejects an invalid body before writing', async () => {
      // required `eventId` omitted → readValidatedBody throws → no write happens
      await expect(postHandler({ __body: INVALID_BODY } as any)).rejects.toBeTruthy()
      expect(createSalesProduct).not.toHaveBeenCalled()
    })
  })

  describe('[productId].patch', () => {
    it('400s when the id param is missing', async () => {
      await expect(patchHandler({ __params: {}, __body: {} } as any)).rejects.toMatchObject({ status: 400 })
    })

    it('rejects an unauthenticated request and never writes', async () => {
      unauth()
      await expect(patchHandler({ __params: { productId: 'rec_1' }, __body: {} } as any)).rejects.toBeTruthy()
      expect(updateSalesProduct).not.toHaveBeenCalled()
    })

    it('updates scoped to the resolved team', async () => {
      ;(updateSalesProduct as any).mockResolvedValue({ id: 'rec_1' })
      await patchHandler({ __params: { productId: 'rec_1' }, __body: {} } as any)
      expect(updateSalesProduct).toHaveBeenCalledWith('rec_1', TEAM.id, USER.id, expect.anything(), expect.anything())
      expect(assertSalesProductReferences).toHaveBeenCalledWith(TEAM.id, expect.anything())
    })

    it('refuses a reference to another team\'s record before writing (#3378)', async () => {
      ;(assertSalesProductReferences as any).mockRejectedValueOnce(Object.assign(new Error('bad reference'), { status: 400 }))
      await expect(patchHandler({ __params: { productId: 'rec_1' }, __body: {} } as any)).rejects.toMatchObject({ status: 400 })
      expect(updateSalesProduct).not.toHaveBeenCalled()
    })

    it('propagates a not-found from the query as a 404', async () => {
      ;(updateSalesProduct as any).mockRejectedValue(Object.assign(new Error('not found'), { status: 404 }))
      await expect(patchHandler({ __params: { productId: 'missing' }, __body: {} } as any)).rejects.toMatchObject({ status: 404 })
    })
  })

  describe('[productId].delete', () => {
    it('400s when the id param is missing', async () => {
      await expect(deleteHandler({ __params: {} } as any)).rejects.toMatchObject({ status: 400 })
    })

    it('rejects an unauthenticated request and never writes', async () => {
      unauth()
      await expect(deleteHandler({ __params: { productId: 'rec_1' } } as any)).rejects.toBeTruthy()
      expect(deleteSalesProduct).not.toHaveBeenCalled()
    })

    it('deletes scoped to the resolved team', async () => {
      ;(deleteSalesProduct as any).mockResolvedValue({ success: true })
      await deleteHandler({ __params: { productId: 'rec_1' } } as any)
      expect(deleteSalesProduct).toHaveBeenCalledWith('rec_1', TEAM.id, USER.id, expect.anything())
    })

    it('propagates a not-found from the query as a 404', async () => {
      ;(deleteSalesProduct as any).mockRejectedValue(Object.assign(new Error('not found'), { status: 404 }))
      await expect(deleteHandler({ __params: { productId: 'missing' } } as any)).rejects.toMatchObject({ status: 404 })
    })
  })

  describe('reorder.patch', () => {
    it('rejects an unauthenticated request', async () => {
      unauth()
      await expect(reorderHandler({ __body: { updates: [] } } as any)).rejects.toBeTruthy()
      expect(reorderSiblingsSalesProducts).not.toHaveBeenCalled()
    })

    it('400s when updates is not an array', async () => {
      await expect(reorderHandler({ __body: {} } as any)).rejects.toMatchObject({ status: 400 })
    })

    it('reorders scoped to the resolved team', async () => {
      ;(reorderSiblingsSalesProducts as any).mockResolvedValue([])
      await reorderHandler({ __body: { updates: [{ id: 'a', order: 0 }] } } as any)
      expect((reorderSiblingsSalesProducts as any).mock.calls[0][0]).toBe(TEAM.id)
    })
  })
})
