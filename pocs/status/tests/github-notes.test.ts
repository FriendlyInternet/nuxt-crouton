import { afterEach, describe, expect, it, vi } from 'vitest'
import { resolve } from 'node:path'
import { computed, createSSRApp, defineComponent, h, nextTick, ref } from 'vue'
import { renderToString } from 'vue/server-renderer'
import { appDir, cleanupPageSsr, compile } from './helpers/page-ssr'
import { readGithubNotes, type GithubNotesPatch } from '../app/utils/github-notes'

// The GitHub notes on top of the map and the inbox (#6028, components/GithubNotes.vue): the read-time line and the
// GitHub-limit banner. Pure reads in utils/github-notes.ts; the wiring (read on mount and on every `tick`) through
// the REAL component, compiled from source.

afterEach(cleanupPageSsr)

const WAITS = { until: '2026-12-30T14:20:00Z', jobs: [{ workflow: 'w', job: 'j', counter: null, until: '2026-12-30T14:20:00Z', runUrl: 'u' }] }
const READ_AT = { at: '2026-12-30T09:00:00Z', ok: true, problems: null, lastOkAt: '2026-12-30T09:00:00Z' }

describe('readGithubNotes', () => {
  it('calls both reads and passes each answer to update', async () => {
    const patches: GithubNotesPatch[] = []
    const getWaits = vi.fn(async () => ({ data: WAITS }))
    const getReadAt = vi.fn(async () => ({ data: READ_AT }))
    await readGithubNotes({ getWaits, getReadAt, update: p => patches.push(p) })
    expect(getWaits).toHaveBeenCalledOnce()
    expect(getReadAt).toHaveBeenCalledOnce()
    expect(patches).toContainEqual({ waits: WAITS })
    expect(patches).toContainEqual({ readAt: READ_AT })
  })

  it('a failing waits read makes no update for waits and does not stop the read time', async () => {
    const patches: GithubNotesPatch[] = []
    await readGithubNotes({ getWaits: async () => { throw new Error('x') }, getReadAt: async () => ({ data: READ_AT }), update: p => patches.push(p) })
    expect(patches).toEqual([{ readAt: READ_AT }])
  })

  it('a failing read-time read makes no update for it and does not stop the waits', async () => {
    const patches: GithubNotesPatch[] = []
    await readGithubNotes({ getWaits: async () => ({ data: WAITS }), getReadAt: async () => { throw new Error('x') }, update: p => patches.push(p) })
    expect(patches).toEqual([{ waits: WAITS }])
  })
})

describe('GithubNotes.vue wiring', () => {
  it('reads gh-wait and read-at on mount, and again when tick changes', async () => {
    const calls: string[] = []
    const mounted: Array<() => unknown> = []
    const watchers: Array<() => unknown> = []
    vi.stubGlobal('ref', ref)
    vi.stubGlobal('computed', computed)
    vi.stubGlobal('onMounted', (cb: () => unknown) => { mounted.push(cb) })
    vi.stubGlobal('watch', (_src: unknown, cb: () => unknown) => { watchers.push(cb) })
    vi.stubGlobal('$fetch', async (url: string) => { calls.push(url); return { data: null } })
    const Notes = await compile(resolve(appDir, 'components/GithubNotes.vue'))
    const app = createSSRApp(defineComponent({ setup: () => () => h(Notes, { tick: 0 }) }))
    app.component('ReadAt', defineComponent({ setup: () => () => null }))
    app.component('UAlert', defineComponent({ setup: () => () => null }))
    await renderToString(app)
    expect(calls).toEqual([]) // nothing during the server render

    expect(mounted).toHaveLength(1)
    await mounted[0]!()
    expect(calls.sort()).toEqual(['/api/cards/read-at', '/api/status/gh-wait'])

    calls.length = 0
    expect(watchers).toHaveLength(1)
    await watchers[0]!()
    await nextTick()
    expect(calls.sort()).toEqual(['/api/cards/read-at', '/api/status/gh-wait'])
  })
})
