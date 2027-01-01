import { vi } from 'vitest'
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { basename, dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { compileScript, parse } from '@vue/compiler-sfc'
import { computed, createSSRApp, defineComponent, h, inject, onMounted, provide, reactive, ref, resolveComponent, watch, type Component } from 'vue'
import { renderToString } from 'vue/server-renderer'
import { loginHrefFor } from '../../app/utils/walk'

// Server-renders a REAL page (pages/apps.vue, pages/index.vue = the map, pages/more.vue) with the REAL components/dashboard/* tabs
// (compiled from source) and one fixture per branch. Moved out of apps-page-ssr.test.ts (#5960) so the
// apps test and the map test render through the same stubs. Stubbed: Nuxt auto-imports (useFetch returns
// the fixture for each endpoint), the Nuxt UI components (plain tags that print their label/title and every
// slot), and ReplyButtons (prints kind + number), CroutonKanban (prints `readonly` and each column's cards
// through the card component it was given). CroutonFlow (a client-only canvas: prints each ephemeral
// node's id, type and parent and each edge, then the node through its registered node component).
// UTabs renders every tab slot at once.

const here = dirname(fileURLToPath(import.meta.url))
const testsDir = resolve(here, '..')
export const appDir = resolve(here, '../../app')
const dashboardDir = resolve(appDir, 'components/dashboard')

let tmp: string | null = null
/** Call from each test file's afterEach: drops the stubbed globals and the compiled files. */
export function cleanupPageSsr() {
  vi.unstubAllGlobals()
  if (tmp) rmSync(tmp, { recursive: true, force: true })
  tmp = null
}

/** Compiles one real .vue file for a server render (also used by app-bar-ssr.test.ts, #5961). */
export async function compile(path: string) {
  const { descriptor } = parse(readFileSync(path, 'utf8'), { filename: path })
  const out = compileScript(descriptor, { id: basename(path), inlineTemplate: true, templateOptions: { ssr: true } })
  tmp ??= mkdtempSync(join(testsDir, '.ssr-'))
  const file = join(tmp, `${basename(path, '.vue')}.${Math.random().toString(36).slice(2)}.ts`)
  // Every `~/utils/<name>` import points at the real util file.
  const src = out.content.replace(/(['"])~\/utils\/([\w-]+)\1/g, (_m, _q, name: string) => JSON.stringify(resolve(appDir, 'utils', `${name}.ts`)))
  writeFileSync(file, src)
  return (await import(/* @vite-ignore */ file)).default
}

const label = (attrs: Record<string, unknown>) => (attrs.label ?? attrs.title ?? '') as string
// Exported for the opened card's test (#6071); prints a badge's `icon` as data-icon.
export const ui = (tag: string) => defineComponent({
  inheritAttrs: false,
  setup: (_, { slots, attrs }) => () => h(tag, { 'data-c': label(attrs), 'data-href': attrs.href, 'data-color': attrs.color, 'data-variant': attrs.variant, 'data-icon': attrs.icon }, [label(attrs), ...Object.values(slots).map(s => s?.())])
})
// UIcon prints as `<UIcon …>` with its attributes as they are (#6071). Left unregistered, Vue's SSR string path
// drops an unresolved component placed straight in a template (the epic box), so it is a pass-through.
export const iconStub = defineComponent({
  inheritAttrs: false,
  setup: (_, { attrs }) => () => h('UIcon', attrs)
})
// UButton renders a real <button> and passes class/aria-expanded through, like the real one.
const buttonStub = defineComponent({
  inheritAttrs: false,
  setup: (_, { slots, attrs }) => () => h('button', { 'data-c': label(attrs), 'data-href': attrs.href, 'data-color': attrs.color, 'data-variant': attrs.variant, 'class': attrs.class, 'aria-expanded': attrs['aria-expanded'] }, [label(attrs), ...Object.values(slots).map(s => s?.())])
})
// ULink (raw): with `to` an <a> carrying href/target/rel, without it a <button type="button"> (or its `as`), like the real one.
const linkStub = defineComponent({
  inheritAttrs: false,
  setup: (_, { slots, attrs }) => () => attrs.to
    ? h('a', { href: attrs.to, target: attrs.target, rel: attrs.rel, class: attrs.class }, slots.default?.())
    : h((attrs.as as string | undefined) ?? 'button', { type: 'button', class: attrs.class }, slots.default?.())
})
// UPageFeature (#6040) makes the whole row a link: an <a href> holding the title and the description.
const pageFeatureStub = defineComponent({
  inheritAttrs: false,
  setup: (_, { attrs }) => () => h('a', { 'href': attrs.to, 'data-icon': attrs.icon }, [
    h('span', attrs.title as string),
    h('span', attrs.description as string)
  ])
})
// UTabs prints each tab's label (data-tab) and its label class (data-tab-label) before every slot, and hands
// its attrs (modelValue, onUpdate:modelValue) to `onTabs`.
const tabsStub = (onTabs: (attrs: Record<string, unknown>) => void) => defineComponent({
  inheritAttrs: false,
  setup: (_, { slots, attrs }) => () => (onTabs(attrs), h('div', [
    ...((attrs.items ?? []) as Array<{ label: string, ui?: { label?: string } }>).map(i => h('span', { 'data-tab': i.label, 'data-tab-label': i.ui?.label ?? '' })),
    ...Object.values(slots).map(s => s?.())
  ]))
})
// UCollapsible renders its content only while open, like the real one (unmountOnHide is on by default).
const collapsibleStub = defineComponent({
  inheritAttrs: false,
  setup: (_, { slots, attrs }) => () => h('div', { 'data-open': String(!!attrs.open) }, [slots.default?.(), attrs.open ? slots.content?.() : null])
})
const replyButtons = defineComponent({ props: ['kind', 'number'], setup: p => () => h('reply', `${p.kind}:${p.number}`) })
// The kanban prints whether it is read-only, then each static column with its cards, sorted by `order`.
const kanbanStub = defineComponent({
  props: ['rows', 'groupField', 'orderField', 'columns', 'cardComponent', 'readonly', 'collection'],
  setup: p => () => h('kanban', { 'data-readonly': String(p.readonly === true || p.readonly === '') }, (p.columns as Array<{ value: string, label: string }>).map(c =>
    h('column', { 'data-column': c.label }, (p.rows as Array<Record<string, unknown>>)
      .filter(r => r[p.groupField as string] === c.value)
      .sort((a, b) => Number(a[p.orderField as string]) - Number(b[p.orderField as string]))
      .map(r => h(p.cardComponent as Component, { item: r, layout: 'kanban', collection: p.collection })))))
})
type StubNode = { id: string, type: string, parentNode?: string, draggable?: boolean, connectable?: boolean, data: unknown }
const flowStub = defineComponent({
  props: ['rows', 'additionalEdges', 'collection', 'dataMode', 'nodeTypeComponents', 'draggable', 'controls', 'minimap', 'fitViewOnMount', 'focusBounds', 'background'],
  setup: p => () => h('flow', { 'data-mode': p.dataMode, 'data-controls': String(p.controls), 'data-fit': String(p.fitViewOnMount), 'data-background': String(p.background) }, [
    ...(p.rows as StubNode[]).map(n => h('node', { 'data-id': n.id, 'data-type': n.type, 'data-parent': n.parentNode ?? '', 'data-locked': String(n.draggable === false && n.connectable === false) }, [
      h((p.nodeTypeComponents as Record<string, { component: Component }>)[n.type]!.component, { id: n.id, data: n.data })
    ])),
    ...(p.additionalEdges as Array<{ source: string, target: string, markerEnd?: { type: string } }>).map(e => h('edge', { 'data-edge': `${e.source} to ${e.target}`, 'data-marker': e.markerEnd?.type ?? '' }))
  ])
})

// Built from now so the changelog's "Today" header holds whenever the test runs.
const TODAY_ISO = new Date().toISOString()

/** One map node with every field set; a test passes its own nodes through `renderPage` (#5994). */
export function mapNode(o: Record<string, unknown> & { labels?: Record<string, unknown> }) {
  return {
    url: `https://gh/${o.number}`, kind: 'ticket', parent: null, blockedBy: [], progress: null, chat: null, chatId: null,
    work: true, stage: null, checksRed: false, prNumber: null, prDraft: false, cards: [],
    ...o,
    labels: { parked: false, toTest: false, blocked: false, chore: false, area: null, ...o.labels }
  }
}

const FIXTURES: Record<string, unknown> = {
  '/api/status/apps': {
    data: [
      { app: 'velo', stagingUrl: 'https://velo.staging', hasSignIn: true, previews: [{ pr: 77, title: 'Velo preview', updatedAt: '2026-11-15T09:00:00Z', url: 'u', asksOwner: true }, { pr: 78, title: 'Velo other preview', updatedAt: '2026-11-15T09:00:00Z', url: 'u2', asksOwner: false }] },
      { app: 'kassa', stagingUrl: null, hasSignIn: false, previews: [] },
      { app: 'notes', stagingUrl: 'https://notes.staging', hasSignIn: true, previews: [] }
    ],
    error: null
  },
  '/api/status/totest': {
    data: [
      { kind: 'epic', number: 11, title: 'Velo epic to test', url: 'https://gh/11', app: 'velo', what: 'Velo changed', steps: ['Open it', 'Tap it'], to: '/x', stagingUrl: 'https://velo.staging', mergedAt: null },
      { kind: 'pr', number: 12, title: 'Velo merged PR', url: 'https://gh/12', app: 'velo', what: '', steps: [], to: '', stagingUrl: null, mergedAt: '2026-11-14T08:00:00Z' },
      { kind: 'pr', number: 13, title: 'General merged PR', url: 'https://gh/13', app: null, what: 'Docs', steps: [], to: '', stagingUrl: null, mergedAt: null }
    ],
    error: 'GitHub was slow',
    readAt: { at: TODAY_ISO, ok: true, problems: 'GitHub was slow', lastOkAt: TODAY_ISO }
  },
  '/api/status/decisions': {
    data: {
      decisions: [{ date: '2026-11-10', epic: 3763, decision: 'Cards over tabs', why: 'Fewer taps', rejected: 'Keep tabs' }],
      // An old server answer (during a deploy) still carries openQuestions: the page must not show them (#5790).
      openQuestions: [{ number: 99, title: 'Pick a colour', url: 'https://gh/99' }]
    },
    error: null
  },
  '/api/status/changelog': {
    data: [
      { date: TODAY_ISO.slice(0, 10), mergedAt: TODAY_ISO, number: 21, title: 'Inbox first', area: 'status', kind: 'fix', url: 'https://gh/21' },
      { date: TODAY_ISO.slice(0, 10), mergedAt: TODAY_ISO, number: 22, title: 'Record context-budget inventory', area: 'Pipeline', kind: 'chore', url: 'https://gh/22' }
    ],
    error: null
  },
  '/api/status/clock': {
    data: [
      { workflow: 'pipeline-metrics.yml', schedule: 'every hour, :20–:30', about: 'Copies the run history.', lastDue: '2026-11-19T10:20:00Z', nextDue: '2026-11-19T11:20:00Z', lastRun: { id: 5, url: 'https://gh/runs/5', createdAt: '2026-11-19T10:22:00Z', status: 'completed', conclusion: 'success' }, state: 'ok' },
      { workflow: 'housekeeping.yml', schedule: 'daily 06:00 UTC', about: 'Emails the weekly drift report.', lastDue: '2026-11-19T06:00:00Z', nextDue: '2026-11-20T06:00:00Z', lastRun: null, state: 'missed' },
      { workflow: 'weekly.yml', schedule: 'Mondays 06:30 UTC', about: 'Monday chores in order.', lastDue: '2026-11-16T06:30:00Z', nextDue: '2026-11-23T06:30:00Z', lastRun: null, state: 'before-clock' }
    ],
    error: null
  },
  '/api/status/board': {
    data: [
      { id: 'b1', number: 501, title: 'Board working ticket', url: 'https://gh/501', column: 'working', since: null, checksRed: false, pkg: 'crouton-core', order: 2 },
      { id: 'b2', number: 502, title: 'Board review ticket', url: 'https://gh/502', column: 'review', since: null, checksRed: true, pkg: null, order: 1 }
    ],
    error: null
  },
  '/api/status/map': {
    data: {
      updatedAt: '2026-12-25T10:00:00Z',
      nodes: [
        mapNode({ number: 700, title: 'Map epic', kind: 'epic', chat: 'sky', progress: { done: 25, total: 26 } }),
        mapNode({ number: 701, title: 'Map blocker ticket', parent: 700, stage: 'working', labels: { area: 'crouton-flow' }, chat: 'mint', checksRed: true }),
        mapNode({ number: 702, title: 'Map waiting ticket', parent: 700, blockedBy: [701], prNumber: 802, prDraft: true }),
        mapNode({ number: 703, title: 'Map parked epic', kind: 'epic', labels: { parked: true } }),
        mapNode({ number: 704, title: 'Map parked ticket', parent: 703 }),
        mapNode({ number: 705, title: 'Map other issue', work: false })
      ]
    },
    error: null
  }
}

/** What `renderPage` can swap: `onMounted` (default Vue's own) and the `$fetch` recorder (default: a new one). */
export interface RenderOptions {
  onMounted?: (cb: () => unknown) => void
  fetchCalls?: unknown[][]
  /** The answer of the `$fetch` stub per URL (default `null`); the call is recorded first. */
  fetchAnswer?: (url: string) => unknown
  /** What `useRoute().query` returns (default `{}`), e.g. `{ tab: 'clock' }` for `/apps?tab=clock` (#6040). */
  query?: Record<string, unknown>
  /** The `navigateTo` stub (default a no-op). */
  navigateTo?: (...a: unknown[]) => unknown
  /** Called with the UTabs attrs on each render (modelValue, onUpdate:modelValue). */
  onTabs?: (attrs: Record<string, unknown>) => void
}

/**
 * Server-renders the page at `path`, every useFetch answering its fixture (or null) with `status`. `$fetch` is a
 * recorder (`options.fetchCalls`): a page's server render must not call it (#6028: the GitHub read runs on mount).
 */
export async function renderPage(path: string, fixtures: Record<string, unknown> = FIXTURES, status = 'success', options: RenderOptions = {}) {
  const fetchCalls = options.fetchCalls ?? []
  vi.stubGlobal('$fetch', async (...a: unknown[]) => {
    fetchCalls.push(a)
    return options.fetchAnswer ? options.fetchAnswer(a[0] as string) : null
  })
  vi.stubGlobal('ref', ref)
  vi.stubGlobal('computed', computed)
  vi.stubGlobal('reactive', reactive)
  vi.stubGlobal('loginHrefFor', loginHrefFor)
  vi.stubGlobal('definePageMeta', () => {})
  vi.stubGlobal('watch', watch)
  vi.stubGlobal('provide', provide)
  vi.stubGlobal('inject', inject)
  vi.stubGlobal('onMounted', options.onMounted ?? onMounted)
  vi.stubGlobal('resolveComponent', resolveComponent)
  vi.stubGlobal('useIntervalFn', () => {})
  vi.stubGlobal('useDocumentVisibility', () => ref('visible'))
  vi.stubGlobal('useFetch', async (url: string) => ({ data: ref(fixtures[url] ?? null), error: ref(null), status: ref(status), refresh: async () => {} }))
  vi.stubGlobal('useTeamContext', () => ({ getTeamId: () => 'team-1' }))
  const query = options.query ?? {}
  vi.stubGlobal('useRoute', () => ({ query }))
  vi.stubGlobal('navigateTo', options.navigateTo ?? (() => {}))
  const Page = await compile(path)
  const app = createSSRApp(defineComponent({ setup: () => () => h(Page) }))
  for (const n of ['UContainer', 'UAlert', 'UBadge', 'UCard', 'UInput', 'USwitch', 'UProgress', 'UModal', 'UPageList']) app.component(n, ui('div'))
  app.component('UIcon', iconStub)
  app.component('UPageFeature', pageFeatureStub)
  app.component('UButton', buttonStub)
  app.component('ULink', linkStub)
  app.component('UTabs', tabsStub(options.onTabs ?? (() => {})))
  app.component('UCollapsible', collapsibleStub)
  app.component('ReplyButtons', replyButtons)
  app.component('CroutonKanban', kanbanStub)
  app.component('CroutonFlow', flowStub)
  app.component('ReadAt', await compile(resolve(appDir, 'components/ReadAt.vue')))
  app.component('GithubNotes', await compile(resolve(appDir, 'components/GithubNotes.vue')))
  for (const f of readdirSync(dashboardDir).filter(f => f.endsWith('.vue'))) {
    app.component(`Dashboard${basename(f, '.vue')}`, await compile(join(dashboardDir, f)))
  }
  return renderToString(app)
}

// HTML comments are Vue's v-if / fragment placeholders — not part of what the browser shows.
export const visible = (html: string) => html.replace(/<!--[\s\S]*?-->/g, '')
