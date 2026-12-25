/**
 * Shared harness for mounting Flow.vue in vitest (happy-dom).
 *
 * `@vue-flow/core` is replaced by a stub: `VueFlow` records the `edges` prop it
 * receives on every render, and `useVueFlow()` is a proxy that captures each
 * `on*` handler so a test can fire it like Vue Flow would. The Nuxt auto-imports
 * Flow.vue relies on are installed on `globalThis`, with `$fetch` as a spy.
 *
 * Use from a test file:
 *   vi.mock('@vue-flow/core', async () => (await import('./flowMountHarness')).vueFlowCoreMock())
 *   vi.mock('@vue-flow/background', async () => (await import('./flowMountHarness')).nullComponentModule('Background'))
 *   ...
 */
import { defineComponent, h, ref } from 'vue'
import { vi } from 'vitest'

interface HarnessState {
  /** Every `edges` value VueFlow was rendered with, in order */
  renderedEdges: Array<Array<Record<string, unknown>>>
  /** Captured `on*` handlers from useVueFlow() */
  handlers: Record<string, (arg: any) => void>
  /** When true the stub mimics Vue Flow: it writes back only edges whose nodes exist */
  dropEdgesWithMissingNodes: boolean
  /** The mounted VueFlow stub's emit, to fire @connect / update:edges */
  emit: ((event: string, ...args: unknown[]) => void) | null
}

export const harness: HarnessState = {
  renderedEdges: [],
  handlers: {},
  dropEdgesWithMissingNodes: false,
  emit: null,
}

export function resetHarness() {
  harness.renderedEdges = []
  harness.handlers = {}
  harness.dropEdgesWithMissingNodes = false
  harness.emit = null
}

/** The latest edges VueFlow was rendered with */
export function lastEdges() {
  return harness.renderedEdges[harness.renderedEdges.length - 1] ?? []
}

type StubEdge = Record<string, unknown>

/** Edges whose source and target are both among `nodes` (what Vue Flow keeps) */
function edgesWithNodes(edges: StubEdge[], nodes: Array<{ id: string }>) {
  const ids = new Set(nodes.map(n => n.id))
  return edges.filter(e => ids.has(e.source as string) && ids.has(e.target as string))
}

/** Mimic Vue Flow writing back a shorter edge list when nodes are missing */
function writeBackDroppedEdges(edges: StubEdge[], nodes: Array<{ id: string }>, emit: (e: 'update:edges', v: StubEdge[]) => void) {
  if (!harness.dropEdgesWithMissingNodes) return
  const kept = edgesWithNodes(edges, nodes)
  if (kept.length !== edges.length) queueMicrotask(() => emit('update:edges', kept))
}

export function vueFlowCoreMock() {
  const VueFlow = defineComponent({
    name: 'VueFlow',
    props: { nodes: { type: Array, default: () => [] }, edges: { type: Array, default: () => [] } },
    emits: ['update:edges', 'connect'],
    setup(props, { emit, slots }) {
      harness.emit = emit as HarnessState['emit']
      return () => {
        const edges = props.edges as StubEdge[]
        harness.renderedEdges.push(edges.map(e => ({ ...e })))
        writeBackDroppedEdges(edges, props.nodes as Array<{ id: string }>, emit)
        return h('div', { class: 'vue-flow-stub' }, slots.default?.())
      }
    },
  })

  const useVueFlow = () => new Proxy({} as Record<string, unknown>, {
    get(_t, key: string) {
      if (key === 'viewport') return ref({ x: 0, y: 0, zoom: 1 })
      if (/^on[A-Z]/.test(key)) {
        return (fn: (arg: any) => void) => {
          harness.handlers[key] = fn
          return { off: () => {} }
        }
      }
      if (key.startsWith('get')) return () => []
      return () => undefined
    },
  })

  return {
    VueFlow,
    useVueFlow,
    ConnectionMode: { Loose: 'loose', Strict: 'strict' },
    Position: { Top: 'top', Bottom: 'bottom', Left: 'left', Right: 'right' },
    Handle: defineComponent({ name: 'Handle', render: () => null }),
    MarkerType: { Arrow: 'arrow', ArrowClosed: 'arrowclosed' },
  }
}

export function nullComponentModule(name: string) {
  return { [name]: defineComponent({ name, render: () => null }) }
}

/** Install the Nuxt auto-imports Flow.vue uses. Returns the `$fetch` spy. */
export function installNuxtGlobals() {
  const fetchSpy = vi.fn(async () => ({}))
  const g = globalThis as Record<string, unknown>
  g.$fetch = fetchSpy
  g.useColorMode = () => ref('light')
  g.useCollections = () => ({
    componentMap: {},
    getConfig: () => ({ apiPath: 'x' }),
    configs: {},
  })
  g.useTeamContext = () => ({ getTeamId: () => 't1', teamId: ref('t1'), teamSlug: ref('t1') })
  g.useRoute = () => ({ params: { team: 't1' }, path: '/', query: {} })
  g.useState = (_k: string, init?: () => unknown) => ref(init ? init() : undefined)
  g.useRuntimeConfig = () => ({ public: {} })
  return fetchSpy
}

export const mountStubs = {
  ClientOnly: { render(this: any) { return this.$slots.default?.() } },
  CollabStatus: true,
  CollabPresence: true,
  CollabCursors: true,
}

/** Ephemeral rows: a group `g` with two children `a` and `b` */
export function groupWithTwoChildren() {
  return [
    { id: 'g', type: 'default', position: { x: 0, y: 0 }, data: { title: 'G' } },
    { id: 'a', type: 'default', position: { x: 10, y: 10 }, parentNode: 'g', data: { title: 'A' } },
    { id: 'b', type: 'default', position: { x: 10, y: 80 }, parentNode: 'g', data: { title: 'B' } },
  ]
}
