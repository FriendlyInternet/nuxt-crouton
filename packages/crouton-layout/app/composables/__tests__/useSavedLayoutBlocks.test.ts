/**
 * #6081 T6 — `useSavedLayoutBlocks`: the one shared client read of a team's saved blocks.
 * URL + key per team, client-only, `dedupe: 'defer'`, `immediate` only when asked AND a
 * team is known; `rows` defaults to `[]`, `refresh` is passed through.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { ref } from 'vue'
import { useSavedLayoutBlocks } from '../useSavedLayoutBlocks'

let calls: { url: string, opts: Record<string, any> }[] = []
let team: string | null = 'team-1'
let data = ref<unknown>(undefined)
const refresh = vi.fn()
let status = ref('idle')

beforeEach(() => {
  calls = []
  team = 'team-1'
  data = ref(undefined)
  status = ref('idle')
  vi.stubGlobal('useTeamContext', () => ({ getTeamId: () => team }))
  vi.stubGlobal('useFetch', (url: string, opts: Record<string, any>) => {
    calls.push({ url, opts })
    return { data, refresh, status }
  })
})
afterEach(() => vi.unstubAllGlobals())

describe('T6 — useSavedLayoutBlocks', () => {
  // covers: T6
  it('fetches the team list once asked, client-only, shared by key', () => {
    useSavedLayoutBlocks({ immediate: true })
    expect(calls).toHaveLength(1)
    expect(calls[0]!.url).toBe('/api/teams/team-1/crouton-layouts')
    expect(calls[0]!.opts).toMatchObject({
      key: 'crouton-saved-blocks:team-1',
      server: false,
      dedupe: 'defer',
      immediate: true,
    })
    expect(calls[0]!.opts.default()).toEqual([])
  })

  // covers: T6
  it('does not fetch on its own when not asked', () => {
    useSavedLayoutBlocks()
    expect(calls[0]!.opts.immediate).toBe(false)
    useSavedLayoutBlocks({ immediate: false })
    expect(calls[1]!.opts.immediate).toBe(false)
  })

  // covers: T6
  it('does not fetch with no team, even when asked', () => {
    team = null
    useSavedLayoutBlocks({ immediate: true })
    expect(calls[0]!.opts.immediate).toBe(false)
  })

  // covers: T6
  it('returns rows ([] by default, then the data) and refresh', () => {
    const { rows, refresh: r } = useSavedLayoutBlocks({ immediate: true })
    expect(rows.value).toEqual([])
    const row = { id: 'saved-block-1', name: 'P', layout: { renderer: 'panes', root: { type: 'leaf', blockId: 'x' } } }
    data.value = [row]
    expect(rows.value).toEqual([row])
    expect(r).toBe(refresh)
  })

  // covers: T7 (#6094)
  it('returns the load status useFetch gave', () => {
    const { status: s } = useSavedLayoutBlocks({ immediate: true })
    expect(s).toBe(status)
    status.value = 'success'
    expect(s.value).toBe('success')
  })
})
