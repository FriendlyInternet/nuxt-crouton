/**
 * #5426 T5 — the team's saved blocks in the real `CroutonLayout` inserter.
 *
 * Saved blocks come first in `items()`, then the registry blocks; `add(<saved id>)`
 * places a `{ type:'nested', ref, label }` copy where a registry block would go
 * (beside the selected leaf, or as the root of an empty box); a registry id still
 * makes a leaf; a read-only layout never fetches the list.
 *
 * Mounts the real `Layout.vue`; the editor pane is a stub that captures the edit
 * API, the Nuxt UI chrome is stubbed, and `useFetch` / `useTeamContext` / the
 * registries are stubbed (as in Layout.groups.test.ts).
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { mount, type VueWrapper } from '@vue/test-utils'
import { defineComponent, h, inject, ref } from 'vue'
import type { LayoutNode, LayoutTree } from '@fyit/crouton-core/app/types/layout'
import type { CroutonLayoutBlockRegistry } from '@fyit/crouton-core/app/types/layout-block'
import Layout from '../Layout.vue'
import { LAYOUT_EDIT_KEY, type LayoutEditApi } from '../../composables/useCroutonLayoutEdit'
import { useActiveLayoutInserter } from '../../composables/useActiveLayoutInserter'
import type { SavedLayoutBlock } from '../../utils/layout-groups'

const blocks: CroutonLayoutBlockRegistry = {
  'bookings-calendar': { id: 'bookings-calendar', name: 'Calendar', description: '', icon: 'i-cal', component: 'X', source: 'bookings' },
  'text': { id: 'text', name: 'Text', description: '', icon: 'i-text', component: 'X' },
}

const leaf = (blockId: string, source?: string): LayoutNode => ({ type: 'leaf', blockId, ...(source ? { source } : {}) })
const split = (...children: LayoutNode[]): LayoutNode => ({ type: 'split', direction: 'horizontal', children })

const P: SavedLayoutBlock = {
  id: 'saved-block-abc',
  name: 'Réservations · semaine',
  icon: 'i-lucide-calendar-days',
  description: 'Week view',
  tree: { renderer: 'panes', root: split(leaf('bookings-calendar', 'bookings'), leaf('text')), sources: { bookings: { options: { scope: 'personal' } } } },
}

let fetchCalls: Array<{ url: string, opts: Record<string, unknown> }> = []

beforeEach(() => {
  fetchCalls = []
  vi.stubGlobal('useCroutonLayoutBlocks', () => ({
    blocks: ref(blocks),
    blocksList: ref(Object.values(blocks)),
    getBlock: (id: string) => blocks[id],
    checkViability: () => ({ viable: true, violations: [] }),
    resolveComponentName: () => null,
    sanitizeConfig: () => ({}),
  }))
  vi.stubGlobal('useT', () => ({ t: (k: string) => k }))
  vi.stubGlobal('useCroutonLayoutStoreRegistry', () => ({ get: () => undefined, list: () => [] }))
  vi.stubGlobal('useTeamContext', () => ({ getTeamId: () => 'team-1' }))
  vi.stubGlobal('useFetch', (url: string, opts: Record<string, unknown>) => {
    fetchCalls.push({ url, opts })
    return { data: ref([P]), refresh: vi.fn() }
  })
})
const mounted: VueWrapper[] = []
afterEach(() => {
  while (mounted.length) mounted.pop()!.unmount()
  vi.unstubAllGlobals()
})

const Pass = defineComponent({ setup: (_, { slots }) => () => h('div', slots.default?.()) })

function mountLayout(model: LayoutTree | null, opts: { editable?: boolean } = {}) {
  let api: LayoutEditApi | undefined
  const EditorPane = defineComponent({ setup() { api = inject(LAYOUT_EDIT_KEY); return () => h('div') } })
  const w = mount(Layout, {
    props: { modelValue: model, inserterActive: true, editable: opts.editable ?? true },
    global: {
      stubs: {
        CroutonLayoutEditorPane: EditorPane, CroutonLayoutRenderer: true, CroutonLayoutStoreScope: Pass,
        CroutonLayoutSaveAsBlock: true, UBadge: true, UIcon: true, UButton: true, UFormField: Pass,
        USwitch: true, UInputNumber: true, USelect: true, UInput: true, Transition: false, Teleport: true,
      },
    },
  })
  mounted.push(w)
  return { w, api: () => api!, last: () => w.emitted('update:modelValue')!.at(-1)![0] as LayoutTree }
}

const copyOf = (saved: SavedLayoutBlock) => ({ type: 'nested', ref: saved.id, label: saved.name })

describe('T5 — saved blocks in the inserter', () => {
  // covers: T5
  it('lists the saved blocks first, then the registry blocks', () => {
    mountLayout({ renderer: 'panes', root: leaf('text') })
    const items = useActiveLayoutInserter().items.value
    expect(items[0]).toEqual({ id: P.id, name: P.name, icon: P.icon, description: 'Week view' })
    expect(items.slice(1).map(i => i.id)).toEqual(['bookings-calendar', 'text'])
    expect(fetchCalls[0]).toMatchObject({
      url: '/api/teams/team-1/crouton-layouts',
      opts: { key: 'crouton-saved-blocks:team-1', server: false, immediate: true },
    })
  })

  // covers: T5
  it('add(P) with a selected leaf puts the nested copy to its right (like a registry block)', () => {
    const { api, last } = mountLayout({ renderer: 'panes', root: split(leaf('text'), leaf('bookings-calendar', 'bookings')) })
    api().select([0])
    useActiveLayoutInserter().add(P.id)
    const root = last().root as Extract<LayoutNode, { type: 'split' }>
    const first = root.children[0] as Extract<LayoutNode, { type: 'split' }>
    expect(first.type).toBe('split')
    expect(first.children[0]).toMatchObject({ type: 'leaf', blockId: 'text' })
    expect(first.children[1]).toMatchObject(copyOf(P))
    expect('sources' in (first.children[1] as Extract<LayoutNode, { type: 'nested' }>).layout).toBe(false)
  })

  // covers: T5
  it('add(P) into an empty box makes the copy the root', () => {
    const { last } = mountLayout(null)
    useActiveLayoutInserter().add(P.id)
    expect(last().root).toEqual({ ...copyOf(P), layout: { renderer: 'panes', root: P.tree.root } })
  })

  // covers: T5
  it('a registry block id still makes a leaf', () => {
    const { last } = mountLayout(null)
    useActiveLayoutInserter().add('bookings-calendar')
    expect(last().root).toEqual({ type: 'leaf', blockId: 'bookings-calendar', source: 'bookings' })
  })

  // covers: T5
  it('a read-only layout does not fetch the list', () => {
    mountLayout({ renderer: 'panes', root: leaf('text') }, { editable: false })
    expect(fetchCalls).toHaveLength(1)
    expect(fetchCalls[0]!.opts.immediate).toBe(false)
  })
})
