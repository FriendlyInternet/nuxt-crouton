import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { installTeamFixture, fakeEvent } from './helpers/teamFixture'

let currentSession: any = null
vi.mock('#imports', () => ({ useRuntimeConfig: () => ({}) }))
vi.mock('@fyit/crouton-auth/server/utils/useServerAuth', () => ({
  getServerSession: async () => currentSession,
  requireServerSession: async () => currentSession,
  useServerAuth: () => ({})
}))

const inserted: any[] = []
let failInsert = false
let enabled = true
const db = installTeamFixture()
;(db as any).insert = () => ({
  values: async (v: any) => {
    if (failInsert) throw new Error('db down')
    inserted.push(v)
  }
})
// The real `nuxt/server` module (#6123); only the runtime config is steered. The factory runs
// at the dynamic import below, after `enabled` exists.
vi.mock('nuxt/server', async orig => ({
  ...(await orig<typeof import('nuxt/server')>()),
  useRuntimeConfig: () => ({ public: { croutonEvents: { enabled, snapshotUserName: true } } })
}))

const { recordActivity } = await import('../utils/record-activity')
const { buildActivityChanges, toEventValue, LONG_VALUE_MARKER } = await import('../utils/activity-changes')

const base = { teamId: 'team-a', collection: 'bookings', itemId: 'b1' }

beforeEach(() => {
  inserted.length = 0
  failInsert = false
  enabled = true
  currentSession = null
})
afterEach(() => {
  vi.restoreAllMocks()
})

describe('buildActivityChanges', () => {
  // covers: T1
  it('create logs every non-internal field with oldValue null', () => {
    const changes = buildActivityChanges('create', undefined, { id: 'x', teamId: 't', createdAt: 1, owner: 'o', title: 'Hi', count: 2 })
    expect(changes).toEqual([
      { fieldName: 'title', oldValue: null, newValue: '"Hi"' },
      { fieldName: 'count', oldValue: null, newValue: '2' }
    ])
  })

  // covers: T1
  it('update logs only changed fields', () => {
    const changes = buildActivityChanges('update', { title: 'a', count: 1, tags: ['x'], updatedAt: 1 }, { title: 'b', count: 1, tags: ['x'], updatedAt: 2 })
    expect(changes).toEqual([{ fieldName: 'title', oldValue: '"a"', newValue: '"b"' }])
  })

  // covers: T1
  it('delete logs before values with newValue null', () => {
    const changes = buildActivityChanges('delete', { id: 'x', title: 'Gone', done: true })
    expect(changes).toEqual([
      { fieldName: 'title', oldValue: '"Gone"', newValue: null },
      { fieldName: 'done', oldValue: 'true', newValue: null }
    ])
  })

  // covers: T1
  it('undefined becomes null', () => {
    expect(toEventValue(undefined)).toBeNull()
    expect(buildActivityChanges('create', undefined, { note: undefined })).toEqual([{ fieldName: 'note', oldValue: null, newValue: null }])
  })

  // covers: T1
  it('JSON over 1000 characters becomes LONG_VALUE_MARKER', () => {
    const long = 'x'.repeat(1200)
    expect(toEventValue(long)).toBe(LONG_VALUE_MARKER)
    expect(buildActivityChanges('create', undefined, { body: long })[0]?.newValue).toBe(LONG_VALUE_MARKER)
  })
})

describe('recordActivity', () => {
  // covers: T4
  it('metadata is stored next to mutationSource, which always wins (#4933)', async () => {
    await recordActivity(null, { ...base, operation: 'update', before: { t: 'a' }, after: { t: 'b' }, metadata: { locales: ['nl'] } })
    expect(inserted[0].metadata).toEqual({ mutationSource: 'server', locales: ['nl'] })

    await recordActivity(null, { ...base, operation: 'update', before: { t: 'a' }, after: { t: 'b' }, source: 'kassa', metadata: { mutationSource: 'evil' } })
    expect(inserted[1].metadata).toEqual({ mutationSource: 'kassa' })
  })

  // covers: T1
  it('no session + actor name → userId empty, userName from actor', async () => {
    await recordActivity(null, { ...base, operation: 'create', after: { title: 'x' }, actor: { name: 'Ann' } })
    expect(inserted).toHaveLength(1)
    expect(inserted[0]).toMatchObject({ userId: '', userName: 'Ann', teamId: 'team-a', collectionName: 'bookings', itemId: 'b1', operation: 'create' })
    expect(inserted[0].metadata).toEqual({ mutationSource: 'server' })
  })

  // covers: T1
  it('session user is used when no actor is given', async () => {
    currentSession = { user: { id: 'u1', name: 'Una' }, session: {} }
    await recordActivity(fakeEvent(), { ...base, operation: 'update', before: { title: 'a' }, after: { title: 'b' } })
    expect(inserted[0]).toMatchObject({ userId: 'u1', userName: 'Una' })
  })

  // covers: T1
  it('session user beats a given actor', async () => {
    currentSession = { user: { id: 'u1', name: 'Una' }, session: {} }
    await recordActivity(fakeEvent(), { ...base, operation: 'create', after: { title: 'x' }, actor: { userId: 'other', name: 'Ann' } })
    expect(inserted[0]).toMatchObject({ userId: 'u1', userName: 'Una' })
  })

  // covers: T1
  it('no session and no actor → userId empty, userName from source', async () => {
    await recordActivity(null, { ...base, operation: 'delete', before: { title: 'x' }, source: 'nightly-task' })
    expect(inserted[0]).toMatchObject({ userId: '', userName: 'nightly-task' })
    expect(inserted[0].metadata).toEqual({ mutationSource: 'nightly-task' })
  })

  // covers: T1
  it('a failing db.insert does not throw and is logged', async () => {
    failInsert = true
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {})
    await expect(recordActivity(null, { ...base, operation: 'create', after: { title: 'x' } })).resolves.toBeUndefined()
    expect(spy).toHaveBeenCalledWith('[CroutonEvents] recordActivity failed', expect.any(Error))
  })

  // covers: T1
  it('enabled: false writes nothing', async () => {
    enabled = false
    await recordActivity(null, { ...base, operation: 'create', after: { title: 'x' } })
    expect(inserted).toHaveLength(0)
  })
})
