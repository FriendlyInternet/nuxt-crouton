/**
 * Flow.vue — ephemeral mode shows `additionalEdges` (#5706, T2).
 * Mounts the real component; only Vue Flow itself and Nuxt globals are stubbed
 * (see flowMountHarness.ts).
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import { nextTick } from 'vue'
import {
  harness,
  resetHarness,
  lastEdges,
  installNuxtGlobals,
  mountStubs,
  groupWithTwoChildren,
} from './flowMountHarness'
import Flow from '../../app/components/Flow.vue'

vi.mock('@vue-flow/core', async () => (await import('./flowMountHarness')).vueFlowCoreMock())
vi.mock('@vue-flow/background', async () => (await import('./flowMountHarness')).nullComponentModule('Background'))
vi.mock('@vue-flow/controls', async () => (await import('./flowMountHarness')).nullComponentModule('Controls'))
vi.mock('@vue-flow/minimap', async () => (await import('./flowMountHarness')).nullComponentModule('MiniMap'))
vi.mock('@vue-flow/core/dist/style.css', () => ({}))
vi.mock('@vue-flow/core/dist/theme-default.css', () => ({}))
vi.mock('@vue-flow/controls/dist/style.css', () => ({}))
vi.mock('@vue-flow/minimap/dist/style.css', () => ({}))

function mountFlow(props: Record<string, unknown>) {
  return mount(Flow as any, {
    props: { collection: 'x', fitViewOnMount: false, ...props },
    global: { stubs: mountStubs },
  })
}

function nodesGiven(wrapper: ReturnType<typeof mountFlow>) {
  return (wrapper.findComponent({ name: 'VueFlow' }).props('nodes') ?? []) as Array<{ id: string }>
}

beforeEach(() => {
  resetHarness()
  installNuxtGlobals()
  vi.spyOn(console, 'log').mockImplementation(() => {})
})

describe('Flow.vue ephemeral edges', () => {
  // covers: T2
  it('group + 2 children + 1 edge gives VueFlow 3 nodes and 1 edge', async () => {
    const wrapper = mountFlow({
      dataMode: 'ephemeral',
      rows: groupWithTwoChildren(),
      additionalEdges: [{ id: 'e1', source: 'a', target: 'b' }],
    })
    await flushPromises()
    expect(nodesGiven(wrapper).map(n => n.id).sort()).toEqual(['a', 'b', 'g'])
    expect(lastEdges()).toHaveLength(1)
    expect(lastEdges()[0]).toMatchObject({ id: 'e1', source: 'a', target: 'b', zIndex: 5, deletable: false, type: 'default' })
  })

  // covers: T2
  it('an edge added to the prop appears, and disappears when removed', async () => {
    const wrapper = mountFlow({ dataMode: 'ephemeral', rows: groupWithTwoChildren(), additionalEdges: [] })
    await flushPromises()
    expect(lastEdges()).toEqual([])

    await wrapper.setProps({ additionalEdges: [{ id: 'e1', source: 'a', target: 'b' }] })
    await flushPromises()
    expect(lastEdges().map(e => e.id)).toEqual(['e1'])

    await wrapper.setProps({ additionalEdges: [] })
    await flushPromises()
    expect(lastEdges()).toEqual([])
  })

  // covers: T2
  it('collection mode with additionalEdges gives the data edge plus the extra edge, both with the configured type', async () => {
    mountFlow({
      rows: [
        { id: 'p', title: 'P', parentId: null },
        { id: 'c', title: 'C', parentId: 'p' },
        { id: 'd', title: 'D', parentId: null },
      ],
      flowConfig: { edgeType: 'smoothstep' },
      additionalEdges: [{ id: 'x1', source: 'd', target: 'c' }],
    })
    await flushPromises()
    const edges = lastEdges()
    expect(edges).toHaveLength(2)
    expect(edges.find(e => e.id === 'x1')).toEqual({ id: 'x1', source: 'd', target: 'c', type: 'smoothstep' })
    const dataEdge = edges.find(e => e.id !== 'x1')!
    expect(dataEdge).toMatchObject({ source: 'p', target: 'c', type: 'smoothstep' })
    // Collection mode does not get the ephemeral defaults
    expect(dataEdge.zIndex).toBeUndefined()
    expect(dataEdge.deletable).toBeUndefined()
  })

  // covers: T2
  it('the same edge id with a new target shows only the new target', async () => {
    const wrapper = mountFlow({
      dataMode: 'ephemeral',
      rows: groupWithTwoChildren(),
      additionalEdges: [{ id: 'e1', source: 'a', target: 'b' }],
    })
    await flushPromises()
    await wrapper.setProps({ additionalEdges: [{ id: 'e1', source: 'a', target: 'g' }] })
    await flushPromises()
    expect(lastEdges()).toHaveLength(1)
    expect(lastEdges()[0]).toMatchObject({ id: 'e1', source: 'a', target: 'g' })
  })

  // covers: T2
  it('edges passed before rows are shown once rows arrive, even after VueFlow writes [] back', async () => {
    harness.dropEdgesWithMissingNodes = true
    const wrapper = mountFlow({
      dataMode: 'ephemeral',
      rows: [],
      additionalEdges: [{ id: 'e1', source: 'a', target: 'b' }],
    })
    await flushPromises()
    await nextTick()
    // The stub (like Vue Flow) dropped the edge because its nodes are missing
    expect(lastEdges()).toEqual([])

    await wrapper.setProps({ rows: groupWithTwoChildren() })
    await flushPromises()
    expect(lastEdges().map(e => e.id)).toEqual(['e1'])
  })
})
