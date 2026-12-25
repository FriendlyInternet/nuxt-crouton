/**
 * Flow.vue — ephemeral mode never writes an edge or connection (#5706, T3).
 * Fires the handlers Flow.vue registers with useVueFlow() (captured by the
 * stub) and the VueFlow @connect event, and checks no request is sent.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import type { Mock } from 'vitest'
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

let fetchSpy: Mock
const edge = { id: 'e1', source: 'a', target: 'b' }

async function mountEphemeral() {
  const wrapper = mount(Flow as any, {
    props: {
      collection: 'x',
      fitViewOnMount: false,
      dataMode: 'ephemeral',
      rows: groupWithTwoChildren(),
      additionalEdges: [edge],
    },
    global: { stubs: mountStubs },
  })
  await flushPromises()
  return wrapper
}

beforeEach(() => {
  resetHarness()
  fetchSpy = installNuxtGlobals() as unknown as Mock
  vi.spyOn(console, 'log').mockImplementation(() => {})
})

describe('Flow.vue ephemeral mode writes nothing', () => {
  // covers: T3
  it('double-clicking an edge sends no request', async () => {
    await mountEphemeral()
    expect(harness.handlers.onEdgeDoubleClick).toBeTypeOf('function')
    harness.handlers.onEdgeDoubleClick!({ edge })
    await flushPromises()
    expect(fetchSpy).not.toHaveBeenCalled()
    expect(lastEdges().map(e => e.id)).toEqual(['e1'])
  })

  // covers: T3
  it('an edge remove change sends no request', async () => {
    await mountEphemeral()
    expect(harness.handlers.onEdgesChange).toBeTypeOf('function')
    harness.handlers.onEdgesChange!([{ type: 'remove', id: 'e1' }])
    await flushPromises()
    expect(fetchSpy).not.toHaveBeenCalled()
  })

  // covers: T3
  it('a new connection sends no request and adds no edge', async () => {
    await mountEphemeral()
    expect(harness.emit).toBeTypeOf('function')
    harness.emit!('connect', { source: 'g', target: 'a', sourceHandle: null, targetHandle: null })
    await flushPromises()
    expect(fetchSpy).not.toHaveBeenCalled()
    expect(lastEdges().map(e => e.id)).toEqual(['e1'])
  })
})
