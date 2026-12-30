import { describe, expect, it } from 'vitest'
import { openFirstScreen, relistInbox } from '../app/utils/inbox-core'

// The first screen's GitHub read (#6028): the map at `/` reads GitHub once when it opens (sync, then the stored
// list again), then runs `after` so the map and the read-time line show this read, not the one before it.

const card = { id: 'c1', kind: 'review', state: 'waiting', askedAt: '2026-12-01T00:00:00Z', title: 'Q', ask: 'ok?', link: 'l', sourceType: 'issue', sourceNumber: 1 }

function recorder(sync: () => Promise<unknown>) {
  const log: string[] = []
  return {
    log,
    sources: {
      list: async () => { log.push('list'); return [card] },
      sync: async () => { log.push('sync'); return sync() },
      update: () => {},
      after: () => { log.push('after') }
    }
  }
}

describe('openFirstScreen', () => {
  it('calls sync once, then lists, then runs after once', async () => {
    const r = recorder(async () => ({ ok: true }))
    await openFirstScreen(r.sources)
    expect(r.log).toEqual(['sync', 'list', 'after'])
  })

  it('runs after once also when sync throws', async () => {
    const r = recorder(async () => { throw new Error('502') })
    await openFirstScreen(r.sources)
    expect(r.log).toEqual(['sync', 'after'])
  })

  it('reports a failed sync as syncError and ends refreshing', async () => {
    const patches: Array<Record<string, unknown>> = []
    await openFirstScreen({ list: async () => [], sync: async () => { throw new Error('502') }, update: p => patches.push(p), after: () => {} })
    expect(patches.at(-1)).toEqual({ syncError: 'Could not refresh from GitHub: 502', refreshing: false })
  })
})

describe('relistInbox', () => {
  it('never calls sync', async () => {
    const r = recorder(async () => null)
    await relistInbox(r.sources)
    expect(r.log).toEqual(['list'])
  })
})
