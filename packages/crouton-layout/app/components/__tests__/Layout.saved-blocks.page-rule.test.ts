/**
 * #5426 T8 — the page rule in the real `CroutonLayout` editor: group settings live
 * only on the box. Cases (a)–(q) of #5338's T8.
 *
 * The block registry is the REAL crouton-bookings `croutonLayoutBlocks` (loaded as
 * `crouton-pages/test/pane-block-drawn-stores.test.ts` does) plus a plain `text`
 * block (bookings ships none). The `bookings` store stub feeds both the calendar and
 * the list (the real `bookings-list` declares no `source`, so it joins a group only
 * through that feed). Every check reads what a page loads —
 * `collectDrawnLayoutStores(<emitted tree>, registry)` — and, in every case, no
 * `sources` sit anywhere inside a nested node.
 *
 * Saved block P = a calendar + a list on `bookings`, `sources.bookings.options.scope`
 * = `personal`; placed through the inserter `add()` unless said otherwise.
 */
import { describe, it, expect, vi, beforeAll, beforeEach, afterEach } from 'vitest'
import { mount, type VueWrapper } from '@vue/test-utils'
import { defineComponent, h, inject, nextTick, ref } from 'vue'
import type { CroutonLayoutStoreDefinition, LayoutNested, LayoutNode, LayoutTree } from '@fyit/crouton-core/app/types/layout'
import type { CroutonLayoutBlockRegistry } from '@fyit/crouton-core/app/types/layout-block'
import Layout from '../Layout.vue'
import { LAYOUT_EDIT_KEY, type LayoutEditApi } from '../../composables/useCroutonLayoutEdit'
import { useActiveLayoutInserter } from '../../composables/useActiveLayoutInserter'
import { collectDrawnLayoutStores } from '../../utils/layout-sources'
import { getNode, type NodePath } from '../../utils/layout-edit'
import type { SavedLayoutBlock } from '../../utils/layout-groups'
import LayoutSettingsSheet from '../LayoutSettingsSheet.vue'

// The settings sheet (#5546) on a laptop screen: the right slideover.
vi.mock('@vueuse/core', async (orig) => {
  const actual = await orig<typeof import('@vueuse/core')>()
  return { ...actual, useMediaQuery: () => ref(true) }
})
/** UDrawer / USlideover stand-in: inline while open — its title, its ✕ (the `close` label) and the body. */
const sheetStub = (kind: string) => defineComponent({
  props: { open: Boolean, title: { type: String, default: '' }, close: { type: [Boolean, Object], default: undefined } },
  emits: ['update:open'],
  setup: (p, { slots, emit }) => () => (p.open
    ? h('div', { 'data-stub': kind }, [
        h('span', { 'data-testid': 'sheet-title' }, p.title),
        h('button', { 'aria-label': (p.close as Record<string, string> | undefined)?.['aria-label'], 'onClick': () => emit('update:open', false) }),
        slots.body?.(),
      ])
    : null),
})

let registry: CroutonLayoutBlockRegistry

beforeAll(async () => {
  // app.config calls the Nuxt auto-import `defineAppConfig` (identity at runtime).
  ;(globalThis as Record<string, unknown>).defineAppConfig = (c: unknown) => c
  const real = (await import('../../../../crouton-bookings/app/app.config')).default.croutonLayoutBlocks as CroutonLayoutBlockRegistry
  registry = { ...real, text: { id: 'text', name: 'Text', description: '', icon: '', component: 'X' } }
})

const bookingsStore: CroutonLayoutStoreDefinition = {
  id: 'bookings',
  setup: () => ({}),
  feeds: { 'bookings-list': {}, 'bookings-calendar': {} },
  optionsSchema: [{
    name: 'scope',
    type: 'select',
    label: 'Bookings shown',
    default: 'team',
    options: [{ label: 'Team bookings', value: 'team' }, { label: 'My bookings', value: 'personal' }],
  }],
}

const leaf = (blockId: string, source?: string): LayoutNode => ({ type: 'leaf', blockId, ...(source ? { source } : {}) })
const split = (...children: LayoutNode[]): LayoutNode => ({ type: 'split', direction: 'horizontal', children })
const personal = { options: { scope: 'personal' } }
const team = { options: { scope: 'team' } }
const row = (id: string, root: LayoutNode, sources?: LayoutTree['sources']): SavedLayoutBlock =>
  ({ id, name: id, icon: 'i-lucide-layout-template', tree: { renderer: 'panes', root, ...(sources ? { sources } : {}) } })

const P = row('saved-block-p', split(leaf('bookings-calendar', 'bookings'), leaf('bookings-list', 'bookings')), { bookings: personal })
const P2 = row('saved-block-p2', split(leaf('bookings-calendar', 'bookings#2'), leaf('bookings-list', 'bookings#2')), { 'bookings#2': personal })
const BARE = row('saved-block-bare', leaf('bookings-calendar', 'bookings'))

/** The team's saved-blocks list the `useFetch` fake returns (read at mount). */
let rows: SavedLayoutBlock[] = []

beforeEach(() => {
  rows = [P, P2, BARE]
  vi.stubGlobal('useCroutonLayoutBlocks', () => ({
    blocks: ref(registry),
    blocksList: ref(Object.values(registry)),
    getBlock: (id: string) => registry[id],
    checkViability: () => ({ viable: true, violations: [] }),
    resolveComponentName: () => null,
    sanitizeConfig: () => ({}),
  }))
  vi.stubGlobal('useT', () => ({ t: (k: string, p?: Record<string, unknown>) => (p?.n !== undefined ? `${k}:${p.n}` : k) }))
  vi.stubGlobal('useCroutonLayoutStoreRegistry', () => ({
    get: (id: string) => (id === 'bookings' ? bookingsStore : undefined),
    list: () => [bookingsStore],
  }))
  vi.stubGlobal('useTeamContext', () => ({ getTeamId: () => 'team-1' }))
  vi.stubGlobal('useFetch', () => ({ data: ref(rows), refresh: vi.fn() }))
})
const mounted: VueWrapper[] = []
afterEach(() => {
  while (mounted.length) mounted.pop()!.unmount()
  vi.unstubAllGlobals()
})

const Pass = defineComponent({ setup: (_, { slots }) => () => h('div', slots.default?.()) })
const Btn = defineComponent({ emits: ['click'], setup: (_, { slots, emit }) => () => h('button', { onClick: () => emit('click') }, slots.default?.()) })
const Field = defineComponent({
  props: { modelValue: { type: null, default: undefined }, items: { type: Array, default: () => [] } },
  emits: ['update:modelValue'],
  setup: props => () => h('div', { 'data-value': String(props.modelValue ?? '') }),
})

function mountBox(model: LayoutTree | null) {
  let api: LayoutEditApi | undefined
  const EditorPane = defineComponent({ setup() { api = inject(LAYOUT_EDIT_KEY); return () => h('div') } })
  const w = mount(Layout, {
    props: { modelValue: model, inserterActive: true },
    global: {
      components: { CroutonLayoutSettingsSheet: LayoutSettingsSheet, UDrawer: sheetStub('drawer'), USlideover: sheetStub('slideover') },
      stubs: {
        CroutonLayoutEditorPane: EditorPane, CroutonLayoutRenderer: true, CroutonLayoutStoreScope: Pass,
        CroutonLayoutSaveAsBlock: true, UBadge: true, UIcon: true, UButton: Btn, UFormField: Pass,
        USwitch: Field, UInputNumber: Field, USelect: Field, UInput: Field, Transition: false, Teleport: true,
      },
    },
  })
  mounted.push(w)
  const last = () => {
    const tree = w.emitted('update:modelValue')!.at(-1)![0] as LayoutTree
    expect(noInnerSources(tree.root)).toBe(true)
    return tree
  }
  return { w, api: () => api!, last, add: (id: string) => useActiveLayoutInserter().add(id) }
}

/** No `sources` key on any nested layout inside `node`, at any depth. */
function noInnerSources(node: LayoutNode): boolean {
  if (node.type === 'split') return node.children.every(noInnerSources)
  if (node.type !== 'nested') return true
  return !('sources' in node.layout) && noInnerSources(node.layout.root)
}

/** What a page loads for `tree`. */
const loads = (tree: LayoutTree) => collectDrawnLayoutStores(tree, registry)

/** Paths of the box's own nodes (not inside nested ones) matching `pred`, depth-first. */
function pathsOf(node: LayoutNode, pred: (n: LayoutNode) => boolean, at: NodePath = []): NodePath[] {
  const here = pred(node) ? [at] : []
  if (node.type !== 'split') return here
  return [...here, ...node.children.flatMap((c, i) => pathsOf(c, pred, [...at, i]))]
}
const isCopy = (id: string) => (n: LayoutNode) => n.type === 'nested' && n.ref === id
const isLeaf = (blockId: string) => (n: LayoutNode) => n.type === 'leaf' && n.blockId === blockId

describe('T8 — placing a saved block: group settings live only on the box', () => {
  // covers: T8
  it('(a) P beside a calendar whose box says team → bookings once, team', () => {
    const box = mountBox({ renderer: 'panes', root: leaf('bookings-calendar', 'bookings'), sources: { bookings: team } })
    box.add(P.id)
    expect(loads(box.last())).toEqual([{ source: 'bookings', options: { scope: 'team' } }])
  })

  // covers: T8
  it('(b) P beside a calendar with no sources entry → bookings with no options; the box\'s blocks unchanged', () => {
    const box = mountBox({ renderer: 'panes', root: leaf('bookings-calendar', 'bookings') })
    box.add(P.id)
    expect(loads(box.last())).toEqual([{ source: 'bookings' }])
    expect(getNode(box.last().root, [0])).toEqual(leaf('bookings-calendar', 'bookings'))
  })

  // covers: T8
  it('(c) as (b) with the calendar saved without a source field → bookings with no options', () => {
    const box = mountBox({ renderer: 'panes', root: leaf('bookings-calendar') })
    box.add(P.id)
    expect(loads(box.last())).toEqual([{ source: 'bookings' }])
  })

  // covers: T8
  it('(d) P into an empty box → box sources.bookings = personal', () => {
    const box = mountBox(null)
    box.add(P.id)
    expect(box.last().sources).toEqual({ bookings: personal })
    expect(loads(box.last())).toEqual([{ source: 'bookings', options: { scope: 'personal' } }])
  })

  // covers: T8
  it('(e) after (a), a second copy of P left of the first → still team', () => {
    const box = mountBox({ renderer: 'panes', root: leaf('bookings-calendar', 'bookings'), sources: { bookings: team } })
    box.add(P.id)
    box.api().drop(pathsOf(box.last().root, isCopy(P.id))[0]!, P.id, 'left')
    expect(pathsOf(box.last().root, isCopy(P.id))).toHaveLength(2)
    expect(loads(box.last())).toEqual([{ source: 'bookings', options: { scope: 'team' } }])
  })

  // covers: T8
  it('(f) after (a), removing the plain calendar keeps team (P still draws bookings)', () => {
    const box = mountBox({ renderer: 'panes', root: leaf('bookings-calendar', 'bookings'), sources: { bookings: team } })
    box.add(P.id)
    box.api().remove(pathsOf(box.last().root, isLeaf('bookings-calendar'))[0]!)
    expect(box.last().sources).toEqual({ bookings: team })
    expect(loads(box.last())).toEqual([{ source: 'bookings', options: { scope: 'team' } }])
  })

  // covers: T8
  it('(g) Start a new group next to a saved block on bookings#2 → bookings#3', async () => {
    const copy: LayoutNested = { type: 'nested', ref: P2.id, label: P2.name, layout: { renderer: 'panes', root: P2.tree.root } }
    const box = mountBox({ renderer: 'panes', root: split(leaf('bookings-calendar', 'bookings'), copy) })
    box.api().select([0])
    await nextTick()
    await box.w.find('[data-testid="group-start-new"]').trigger('click')
    expect(getNode(box.last().root, [0])).toEqual(leaf('bookings-calendar', 'bookings#3'))
  })

  // covers: T8
  it('(h) P replacing the only bookings#2 leaf (centre) → no bookings#2 key, bookings = personal', () => {
    const box = mountBox({ renderer: 'panes', root: leaf('bookings-calendar', 'bookings#2'), sources: { 'bookings#2': team } })
    box.api().drop([], P.id, 'center')
    expect(box.last().sources).toEqual({ bookings: personal })
    expect(loads(box.last())).toEqual([{ source: 'bookings', options: { scope: 'personal' } }])
  })

  // covers: T8
  it('(i) P replacing the only bookings leaf (centre, box team) → personal: the replaced leaf\'s group is not shared', () => {
    const box = mountBox({ renderer: 'panes', root: leaf('bookings-calendar', 'bookings'), sources: { bookings: team } })
    box.api().drop([], P.id, 'center')
    expect(box.last().sources).toEqual({ bookings: personal })
  })

  // covers: T8
  it('(j) after (d), a plain calendar beside P joins bookings; removing P keeps personal', async () => {
    const box = mountBox(null)
    box.add(P.id)
    box.add('bookings-calendar')
    await nextTick() // the editor pane (which holds the edit API) mounts once the box has content
    expect(pathsOf(box.last().root, isLeaf('bookings-calendar')).map(p => getNode(box.last().root, p))).toEqual([leaf('bookings-calendar', 'bookings')])
    box.api().remove(pathsOf(box.last().root, isCopy(P.id))[0]!)
    expect(loads(box.last())).toEqual([{ source: 'bookings', options: { scope: 'personal' } }])
  })

  // covers: T8
  it('(k) after (e), removing both copies keeps team until the last bookings block goes, then no bookings key', () => {
    const box = mountBox({ renderer: 'panes', root: leaf('bookings-calendar', 'bookings'), sources: { bookings: team } })
    box.add(P.id)
    box.api().drop(pathsOf(box.last().root, isCopy(P.id))[0]!, P.id, 'left')
    box.api().remove(pathsOf(box.last().root, isCopy(P.id))[0]!)
    expect(box.last().sources).toEqual({ bookings: team })
    box.api().remove(pathsOf(box.last().root, isCopy(P.id))[0]!)
    expect(box.last().sources).toEqual({ bookings: team })
    // The plain calendar is the last bookings block: add a text block, then remove the calendar.
    box.add('text')
    box.api().remove(pathsOf(box.last().root, isLeaf('bookings-calendar'))[0]!)
    expect(box.last().sources).toBeUndefined()
    expect(loads(box.last())).toEqual([])
  })

  // covers: T8
  it('(l) after (d), a text block beside P, then P removed → no bookings key and no bookings store', async () => {
    const box = mountBox(null)
    box.add(P.id)
    box.add('text')
    await nextTick()
    box.api().remove(pathsOf(box.last().root, isCopy(P.id))[0]!)
    expect(box.last().sources?.bookings).toBeUndefined()
    expect(loads(box.last())).toEqual([])
  })

  // covers: T8
  it('(m) P replacing a source-less calendar (centre) next to text, box team → personal', () => {
    const box = mountBox({ renderer: 'panes', root: split(leaf('bookings-calendar'), leaf('text')), sources: { bookings: team } })
    box.api().drop([0], P.id, 'center')
    expect(box.last().sources).toEqual({ bookings: personal })
    expect(loads(box.last())).toEqual([{ source: 'bookings', options: { scope: 'personal' } }])
  })

  // covers: T8
  it('(n) a list added to a box holding only P joins bookings and shares personal; with a bookings#2 block it joins bookings#2', () => {
    const box = mountBox(null)
    box.add(P.id)
    box.add('bookings-list')
    const [listPath] = pathsOf(box.last().root, isLeaf('bookings-list'))
    expect(getNode(box.last().root, listPath!)).toEqual(leaf('bookings-list', 'bookings'))
    expect(loads(box.last())).toEqual([{ source: 'bookings', options: { scope: 'personal' } }])

    const box2 = mountBox(null)
    box2.add(P2.id)
    box2.add('bookings-list')
    const [listPath2] = pathsOf(box2.last().root, isLeaf('bookings-list'))
    expect(getNode(box2.last().root, listPath2!)).toEqual(leaf('bookings-list', 'bookings#2'))
    expect(loads(box2.last())).toEqual([{ source: 'bookings#2', options: { scope: 'personal' } }])
  })

  // covers: T8
  it('(o) after (d), a calendar beside P shows personal; setting team gives one bookings with team', async () => {
    const box = mountBox(null)
    box.add(P.id)
    box.add('bookings-calendar')
    await nextTick()
    box.api().select(pathsOf(box.last().root, isLeaf('bookings-calendar'))[0]!)
    await nextTick()
    const field = box.w.findComponent<typeof Field>('[data-testid="group-field-scope"]')
    expect(field.props('modelValue')).toBe('personal')
    field.vm.$emit('update:modelValue', 'team')
    expect(loads(box.last())).toEqual([{ source: 'bookings', options: { scope: 'team' } }])
  })

  // covers: T8
  it('(q) a saved block with no settings next to a leftover sources.bookings → no bookings key, no options', () => {
    const box = mountBox({ renderer: 'panes', root: leaf('text'), sources: { bookings: personal } })
    box.add(BARE.id)
    expect(box.last().sources?.bookings).toBeUndefined()
    expect(loads(box.last())).toEqual([{ source: 'bookings' }])
  })

  // covers: T8
  it('(p) a saved block inside a saved block: nothing from P or S leaks into a box with no settings', () => {
    const first = mountBox(null)
    first.add(P.id)
    first.add('bookings-calendar')
    expect(first.last().sources).toEqual({ bookings: personal })
    // What « Save as block » POSTs for this box: its root + its sources (copies carry none).
    const S = row('saved-block-s', first.last().root, first.last().sources)
    rows = [...rows, S]
    const box = mountBox({ renderer: 'panes', root: leaf('bookings-calendar', 'bookings') })
    box.add(S.id)
    expect(loads(box.last())).toEqual([{ source: 'bookings' }])
    expect(box.last().sources).toBeUndefined()
    const [sPath] = pathsOf(box.last().root, isCopy(S.id))
    expect(noInnerSources(getNode(box.last().root, sPath!)!)).toBe(true)
  })
})
