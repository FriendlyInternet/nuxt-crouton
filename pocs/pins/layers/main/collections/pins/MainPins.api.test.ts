// @ts-nocheck
/**
 * @crouton-generated
 * @collection pins
 * @layer main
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
import { describe, it, expect, vi, beforeEach } from 'vitest'

// The generated handlers import their server helpers from `nuxt/server` (mocked
// below) and use our own auto-imports useDB / useServerTiming as globals. Define those
// BEFORE the route modules import (vi.hoisted runs first). `createError` attaches its
// fields to the thrown Error so status codes stay assertable.
// Activité (#4766): hookSpy stands in for useServerHooks().callHook, whereSpy
// resolves the endpoints' plain "before" read (useDB().select().from().where()).
const { hookSpy, whereSpy } = vi.hoisted(() => ({ hookSpy: vi.fn(), whereSpy: vi.fn() }))
vi.hoisted(() => {
  const g = globalThis as any
  g.useDB = () => ({ select: () => ({ from: () => ({ where: (...a: any[]) => whereSpy(...a) }) }) })
  g.useServerTiming = () => ({ start: () => ({ end: () => {} }) })
})

vi.mock('nuxt/server', () => ({
  defineEventHandler: (fn: any) => fn,
  getQuery: (event: any) => event?.__query ?? {},
  getRouterParams: (event: any) => event?.__params ?? {},
  readBody: async (event: any) => event?.__body,
  readValidatedBody: async (event: any, validate: any) => validate(event?.__body),
  createError: (err: any) => Object.assign(new Error(err?.statusText || err?.message || 'error'), err),
  useServerHooks: () => ({ callHook: hookSpy }),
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
  getAllMainPins: vi.fn(),
  getMainPinsByIds: vi.fn(),
  createMainPin: vi.fn(),
  updateMainPin: vi.fn(),
  deleteMainPin: vi.fn(),
}))

import { resolveTeamAndCheckMembership } from '@fyit/crouton-auth/server/utils/team'
import {
  getAllMainPins,
  createMainPin,
  updateMainPin,
  deleteMainPin,
} from './server/database/queries'
import getHandler from './server/api/teams/[id]/main-pins/index.get.ts'
import postHandler from './server/api/teams/[id]/main-pins/index.post.ts'
import patchHandler from './server/api/teams/[id]/main-pins/[pinId].patch.ts'
import deleteHandler from './server/api/teams/[id]/main-pins/[pinId].delete.ts'

const TEAM = { id: 'team_1' }
const USER = { id: 'user_1' }
const MEMBERSHIP = { role: 'member' }
const COLLECTION = 'mainPins'
const VALID_BODY = {
  title: 'sample',
  url: 'sample',
}
const INVALID_BODY = {
  url: 'sample',
}

const authed = () => (resolveTeamAndCheckMembership as any).mockResolvedValue({ team: TEAM, user: USER, membership: MEMBERSHIP })
const unauth = () => (resolveTeamAndCheckMembership as any).mockRejectedValueOnce(Object.assign(new Error('Not a team member'), { status: 403 }))

beforeEach(() => {
  vi.clearAllMocks()
  vi.restoreAllMocks()
  hookSpy.mockReset().mockResolvedValue(undefined)
  whereSpy.mockReset().mockResolvedValue([])
  authed()
})

describe('main/pins API handlers (generated)', () => {

  describe('index.get', () => {
    it('rejects an unauthenticated request', async () => {
      unauth()
      await expect(getHandler({ __query: {} } as any)).rejects.toBeTruthy()
      expect(getAllMainPins).not.toHaveBeenCalled()
    })

    it('lists scoped to the resolved team', async () => {
      ;(getAllMainPins as any).mockResolvedValue([])
      await getHandler({ __query: {} } as any)
      expect(getAllMainPins).toHaveBeenCalled()
      // first positional arg is always the resolved team id (FK filters ride in opts)
      expect((getAllMainPins as any).mock.calls[0][0]).toBe(TEAM.id)
    })
  })

  describe('index.post', () => {
    it('rejects an unauthenticated request and never writes', async () => {
      unauth()
      await expect(postHandler({ __body: VALID_BODY } as any)).rejects.toBeTruthy()
      expect(createMainPin).not.toHaveBeenCalled()
      expect(hookSpy).not.toHaveBeenCalled()
    })

    it('creates scoped to the resolved team', async () => {
      ;(createMainPin as any).mockResolvedValue({ id: 'rec_1' })
      const result = await postHandler({ __body: VALID_BODY } as any)
      expect(createMainPin).toHaveBeenCalledWith(expect.objectContaining({ teamId: TEAM.id, owner: USER.id }))
      expect(result).toMatchObject({ id: 'rec_1' })
    })

    it('records one Activité entry on a successful create', async () => {
      ;(createMainPin as any).mockResolvedValue({ id: 'rec_1' })
      const ev = { __body: VALID_BODY } as any
      await postHandler(ev)
      expect(hookSpy).toHaveBeenCalledTimes(1)
      expect(hookSpy).toHaveBeenCalledWith('crouton:activity', expect.objectContaining({ operation: 'create', teamId: TEAM.id, event: ev, collection: COLLECTION, itemId: 'rec_1' }))
    })

    it('a failing Activité hook never fails the save', async () => {
      vi.spyOn(console, 'error').mockImplementation(() => {})
      hookSpy.mockRejectedValueOnce(new Error('boom'))
      ;(createMainPin as any).mockResolvedValue({ id: 'rec_1' })
      await expect(postHandler({ __body: VALID_BODY } as any)).resolves.toMatchObject({ id: 'rec_1' })
      expect(createMainPin).toHaveBeenCalled()
    })

    it('rejects an invalid body before writing', async () => {
      // required `title` omitted → readValidatedBody throws → no write happens
      await expect(postHandler({ __body: INVALID_BODY } as any)).rejects.toBeTruthy()
      expect(createMainPin).not.toHaveBeenCalled()
    })
  })

  describe('[pinId].patch', () => {
    it('400s when the id param is missing', async () => {
      await expect(patchHandler({ __params: {}, __body: {} } as any)).rejects.toMatchObject({ status: 400 })
    })

    it('rejects an unauthenticated request and never writes', async () => {
      unauth()
      await expect(patchHandler({ __params: { pinId: 'rec_1' }, __body: {} } as any)).rejects.toBeTruthy()
      expect(updateMainPin).not.toHaveBeenCalled()
      expect(hookSpy).not.toHaveBeenCalled()
    })

    it('updates scoped to the resolved team', async () => {
      ;(updateMainPin as any).mockResolvedValue({ id: 'rec_1' })
      await patchHandler({ __params: { pinId: 'rec_1' }, __body: {} } as any)
      expect(updateMainPin).toHaveBeenCalledWith('rec_1', TEAM.id, USER.id, expect.anything(), expect.anything())
    })

    it('propagates a not-found from the query as a 404', async () => {
      ;(updateMainPin as any).mockRejectedValue(Object.assign(new Error('not found'), { status: 404 }))
      await expect(patchHandler({ __params: { pinId: 'missing' }, __body: {} } as any)).rejects.toMatchObject({ status: 404 })
      expect(hookSpy).not.toHaveBeenCalled()
    })

    it('records one Activité entry on a successful update', async () => {
      ;(updateMainPin as any).mockResolvedValue({ id: 'rec_1' })
      const ev = { __params: { pinId: 'rec_1' }, __body: {} } as any
      await patchHandler(ev)
      expect(hookSpy).toHaveBeenCalledTimes(1)
      expect(hookSpy).toHaveBeenCalledWith('crouton:activity', expect.objectContaining({ operation: 'update', teamId: TEAM.id, event: ev, collection: COLLECTION, itemId: 'rec_1' }))
    })

    it('a failing Activité hook never fails the save', async () => {
      vi.spyOn(console, 'error').mockImplementation(() => {})
      hookSpy.mockRejectedValueOnce(new Error('boom'))
      ;(updateMainPin as any).mockResolvedValue({ id: 'rec_1' })
      await expect(patchHandler({ __params: { pinId: 'rec_1' }, __body: {} } as any)).resolves.toMatchObject({ id: 'rec_1' })
      expect(updateMainPin).toHaveBeenCalled()
    })

    it('a failing before-read never fails the save', async () => {
      whereSpy.mockRejectedValueOnce(new Error('db'))
      ;(updateMainPin as any).mockResolvedValue({ id: 'rec_1' })
      await expect(patchHandler({ __params: { pinId: 'rec_1' }, __body: {} } as any)).resolves.toMatchObject({ id: 'rec_1' })
      expect(hookSpy).toHaveBeenCalledTimes(1)
      expect(hookSpy).toHaveBeenCalledWith('crouton:activity', expect.objectContaining({ before: null }))
    })
  })

  describe('[pinId].delete', () => {
    it('400s when the id param is missing', async () => {
      await expect(deleteHandler({ __params: {} } as any)).rejects.toMatchObject({ status: 400 })
    })

    it('rejects an unauthenticated request and never writes', async () => {
      unauth()
      await expect(deleteHandler({ __params: { pinId: 'rec_1' } } as any)).rejects.toBeTruthy()
      expect(deleteMainPin).not.toHaveBeenCalled()
      expect(hookSpy).not.toHaveBeenCalled()
    })

    it('deletes scoped to the resolved team', async () => {
      ;(deleteMainPin as any).mockResolvedValue({ success: true })
      await deleteHandler({ __params: { pinId: 'rec_1' } } as any)
      expect(deleteMainPin).toHaveBeenCalledWith('rec_1', TEAM.id, USER.id, expect.anything())
    })

    it('propagates a not-found from the query as a 404', async () => {
      ;(deleteMainPin as any).mockRejectedValue(Object.assign(new Error('not found'), { status: 404 }))
      await expect(deleteHandler({ __params: { pinId: 'missing' } } as any)).rejects.toMatchObject({ status: 404 })
      expect(hookSpy).not.toHaveBeenCalled()
    })

    it('records one Activité entry on a successful delete', async () => {
      ;(deleteMainPin as any).mockResolvedValue({ success: true })
      const ev = { __params: { pinId: 'rec_1' } } as any
      await deleteHandler(ev)
      expect(hookSpy).toHaveBeenCalledTimes(1)
      expect(hookSpy).toHaveBeenCalledWith('crouton:activity', expect.objectContaining({ operation: 'delete', teamId: TEAM.id, event: ev, collection: COLLECTION, itemId: 'rec_1' }))
    })

    it('a failing Activité hook never fails the save', async () => {
      vi.spyOn(console, 'error').mockImplementation(() => {})
      hookSpy.mockRejectedValueOnce(new Error('boom'))
      ;(deleteMainPin as any).mockResolvedValue({ success: true })
      await expect(deleteHandler({ __params: { pinId: 'rec_1' } } as any)).resolves.toMatchObject({ success: true })
      expect(deleteMainPin).toHaveBeenCalled()
    })

    it('a failing before-read never fails the save', async () => {
      whereSpy.mockRejectedValueOnce(new Error('db'))
      ;(deleteMainPin as any).mockResolvedValue({ success: true })
      await expect(deleteHandler({ __params: { pinId: 'rec_1' } } as any)).resolves.toMatchObject({ success: true })
      expect(hookSpy).toHaveBeenCalledTimes(1)
      expect(hookSpy).toHaveBeenCalledWith('crouton:activity', expect.objectContaining({ before: null }))
    })
  })
})
