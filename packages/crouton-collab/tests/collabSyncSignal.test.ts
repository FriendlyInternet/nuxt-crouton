// @vitest-environment node
/**
 * #4746 T1–T3 — signalCollectionChange: the server-side twin of a browser save.
 * It bumps `versions[collection]` in the team's sync room (the room every open
 * list joins) in worker mode and local mode, and does nothing when collab is off.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import * as Y from 'yjs'
import { signalCollectionChange, collectionSyncRoom, collabRoomKey } from '../server/utils/collabServerDoc'
import { getOrCreateRoom, getRoom, clearRoom } from '../server/utils/collabRoomStore'
import { verifyCollabToken } from '../server/utils/collabToken'

const SECRET = 'test-secret'

/** A fake collab worker holding one sync-room doc. */
function fakeWorker(seed: Record<string, number> = {}) {
  const roomDoc = new Y.Doc()
  const versions = roomDoc.getMap<number>('versions')
  for (const [k, v] of Object.entries(seed)) versions.set(k, v)
  const routes: Record<string, (init?: RequestInit) => Response> = {
    'GET /state': () => new Response(Y.encodeStateAsUpdate(roomDoc)),
    'POST /update': (init) => {
      Y.applyUpdate(roomDoc, init!.body as Uint8Array)
      return new Response('ok')
    }
  }
  const fetchMock = vi.fn(async (input: string, init?: RequestInit) => {
    const action = new URL(input).pathname.split('/').pop()
    const route = routes[`${init?.method ?? 'GET'} /${action}`]
    return route ? route(init) : new Response('Not found', { status: 404 })
  })
  return { roomDoc, fetchMock }
}

describe('collectionSyncRoom', () => {
  it('is the team sync room the browser joins (roomType sync, roomId team:<id>:sync)', () => {
    expect(collectionSyncRoom('team_A')).toEqual({ teamId: 'team_A', roomType: 'sync', roomId: 'team:team_A:sync' })
    expect(collabRoomKey(collectionSyncRoom('team_A'))).toBe('team_A:sync:team:team_A:sync')
  })
})

// covers: T1
describe('signalCollectionChange — worker mode', () => {
  it('GETs /state then POSTs /update for the team sync room, signed, raising versions[collection] by 1', async () => {
    const { roomDoc, fetchMock } = fakeWorker({ pagesPages: 4, posts: 9 })

    const out = await signalCollectionChange('team_A', 'pagesPages', { workerUrl: 'https://collab.test', secret: SECRET, fetch: fetchMock as never })

    expect(out).toEqual({ signalled: true, error: null })
    const urls = fetchMock.mock.calls.map(c => c[0] as string)
    expect(urls).toHaveLength(2)
    const roomPath = `/${encodeURIComponent('team_A:sync:team:team_A:sync')}`
    expect(new URL(urls[0]!).pathname).toBe(`${roomPath}/state`)
    expect(new URL(urls[1]!).pathname).toBe(`${roomPath}/update`)
    expect(fetchMock.mock.calls[1]![1]).toMatchObject({ method: 'POST' })

    const claims = await verifyCollabToken(new URL(urls[1]!).searchParams.get('token')!, SECRET)
    expect(claims).toEqual({ userId: 'server', teamId: 'team_A', room: 'team_A:sync:team:team_A:sync' })

    const versions = roomDoc.getMap<number>('versions')
    expect(versions.get('pagesPages')).toBe(5)
    expect(versions.get('posts')).toBe(9)
  })

  it('a worker error comes back as an error, never a throw', async () => {
    const fetchMock = vi.fn(async () => new Response('nope', { status: 500 }))
    const out = await signalCollectionChange('team_A', 'pagesPages', { workerUrl: 'https://collab.test', secret: SECRET, fetch: fetchMock as never })
    expect(out.signalled).toBe(false)
    expect(out.error).toMatch(/500/)
  })
})

// covers: T2
describe('signalCollectionChange — local mode', () => {
  beforeEach(() => clearRoom('sync', 'team_A:team:team_A:sync'))

  it('bumps the in-process sync room and pushes the update to its peers', async () => {
    const fetchMock = vi.fn()
    const room = getOrCreateRoom('sync', 'team_A:team:team_A:sync')
    const send = vi.fn()
    room.peers.add({ send })
    expect(room.doc.getMap<number>('versions').get('pagesPages')).toBeUndefined()

    const out = await signalCollectionChange('team_A', 'pagesPages', { workerUrl: null, allowLocal: true, fetch: fetchMock as never })

    expect(out).toEqual({ signalled: true, error: null })
    expect(fetchMock).not.toHaveBeenCalled()
    expect(room.doc.getMap<number>('versions').get('pagesPages')).toBe(1)
    expect(send).toHaveBeenCalled()
    const peerDoc = new Y.Doc()
    for (const [update] of send.mock.calls) Y.applyUpdate(peerDoc, update as Uint8Array)
    expect(peerDoc.getMap<number>('versions').get('pagesPages')).toBe(1)
  })
})

// covers: T3
describe('signalCollectionChange — production without collabWorkerUrl', () => {
  it('sends nothing, throws nothing, creates no room', async () => {
    clearRoom('sync', 'team_Q:team:team_Q:sync')
    const fetchMock = vi.fn()
    const out = await signalCollectionChange('team_Q', 'pagesPages', { workerUrl: null, allowLocal: false, fetch: fetchMock as never })
    expect(out).toEqual({ signalled: false, error: null })
    expect(fetchMock).not.toHaveBeenCalled()
    expect(getRoom('sync', 'team_Q:team:team_Q:sync')).toBeUndefined()
  })
})
