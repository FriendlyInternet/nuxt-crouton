import { afterEach, describe, expect, it, vi } from 'vitest'
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { basename, dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { compileScript, parse } from '@vue/compiler-sfc'
import { computed, createSSRApp, defineComponent, h, onMounted, reactive, ref, resolveComponent, watch, type Component } from 'vue'
import { renderToString } from 'vue/server-renderer'
import { loginHrefFor } from '../app/utils/walk'

// Server-renders the REAL pages/apps.vue and the REAL components/dashboard/* tabs (compiled from
// source) with one fixture per branch, so splitting the page into tab components (#3763) is held
// to the same output. Stubbed: Nuxt auto-imports (useFetch returns the fixture for each endpoint),
// the Nuxt UI components (plain tags that print their label/title and every slot), and
// ReplyButtons (prints kind + number), CroutonKanban (prints `readonly` and each column's cards
// through the card component it was given). CroutonFlow (a client-only canvas: prints each ephemeral
// node's id, type and parent and each edge, then the node through its registered node component).
// UTabs renders all seven tab slots at once.

const here = dirname(fileURLToPath(import.meta.url))
const appDir = resolve(here, '../app')
const pagePath = resolve(appDir, 'pages/apps.vue')
const dashboardDir = resolve(appDir, 'components/dashboard')

let tmp: string | null = null
afterEach(() => {
  vi.unstubAllGlobals()
  if (tmp) rmSync(tmp, { recursive: true, force: true })
  tmp = null
})

async function compile(path: string) {
  const { descriptor } = parse(readFileSync(path, 'utf8'), { filename: path })
  const out = compileScript(descriptor, { id: basename(path), inlineTemplate: true, templateOptions: { ssr: true } })
  tmp ??= mkdtempSync(join(here, '.ssr-'))
  const file = join(tmp, `${basename(path, '.vue')}.${Math.random().toString(36).slice(2)}.ts`)
  // Every `~/utils/<name>` import points at the real util file.
  const src = out.content.replace(/(['"])~\/utils\/([\w-]+)\1/g, (_m, _q, name: string) => JSON.stringify(resolve(appDir, 'utils', `${name}.ts`)))
  writeFileSync(file, src)
  return (await import(/* @vite-ignore */ file)).default
}

const label = (attrs: Record<string, unknown>) => (attrs.label ?? attrs.title ?? '') as string
const ui = (tag: string) => defineComponent({
  inheritAttrs: false,
  setup: (_, { slots, attrs }) => () => h(tag, { 'data-c': label(attrs), 'data-href': attrs.href, 'data-color': attrs.color, 'data-variant': attrs.variant }, [label(attrs), ...Object.values(slots).map(s => s?.())])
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
// UTabs prints each tab's label (data-tab) and its label class (data-tab-label) before every slot.
const tabsStub = defineComponent({
  inheritAttrs: false,
  setup: (_, { slots, attrs }) => () => h('div', [
    ...((attrs.items ?? []) as Array<{ label: string, ui?: { label?: string } }>).map(i => h('span', { 'data-tab': i.label, 'data-tab-label': i.ui?.label ?? '' })),
    ...Object.values(slots).map(s => s?.())
  ])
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
  props: ['rows', 'additionalEdges', 'collection', 'dataMode', 'nodeTypeComponents', 'draggable', 'controls', 'minimap', 'fitViewOnMount', 'focusBounds'],
  setup: p => () => h('flow', { 'data-mode': p.dataMode, 'data-controls': String(p.controls), 'data-fit': String(p.fitViewOnMount) }, [
    ...(p.rows as StubNode[]).map(n => h('node', { 'data-id': n.id, 'data-type': n.type, 'data-parent': n.parentNode ?? '', 'data-locked': String(n.draggable === false && n.connectable === false) }, [
      h((p.nodeTypeComponents as Record<string, { component: Component }>)[n.type]!.component, { id: n.id, data: n.data })
    ])),
    ...(p.additionalEdges as Array<{ source: string, target: string, markerEnd?: { type: string } }>).map(e => h('edge', { 'data-edge': `${e.source} to ${e.target}`, 'data-marker': e.markerEnd?.type ?? '' }))
  ])
})

// Built from now so the changelog's "Today" header holds whenever the test runs.
const TODAY_ISO = new Date().toISOString()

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

function mapNode(o: Record<string, unknown> & { labels?: Record<string, unknown> }) {
  return {
    url: `https://gh/${o.number}`, kind: 'ticket', parent: null, blockedBy: [], progress: null, chat: null, chatId: null,
    work: true, stage: null, checksRed: false, prNumber: null, prDraft: false, cards: [],
    ...o,
    labels: { parked: false, toTest: false, blocked: false, chore: false, area: null, ...o.labels }
  }
}

async function renderPage(path = pagePath, fixtures = FIXTURES, status = 'success') {
  vi.stubGlobal('ref', ref)
  vi.stubGlobal('computed', computed)
  vi.stubGlobal('reactive', reactive)
  vi.stubGlobal('loginHrefFor', loginHrefFor)
  vi.stubGlobal('definePageMeta', () => {})
  vi.stubGlobal('watch', watch)
  vi.stubGlobal('onMounted', onMounted)
  vi.stubGlobal('resolveComponent', resolveComponent)
  vi.stubGlobal('useIntervalFn', () => {})
  vi.stubGlobal('useDocumentVisibility', () => ref('visible'))
  vi.stubGlobal('useFetch', async (url: string) => ({ data: ref(fixtures[url] ?? null), error: ref(null), status: ref(status), refresh: async () => {} }))
  vi.stubGlobal('useTeamContext', () => ({ getTeamId: () => 'team-1' }))
  const Page = await compile(path)
  const app = createSSRApp(defineComponent({ setup: () => () => h(Page) }))
  for (const n of ['UContainer', 'UAlert', 'UBadge', 'UCard', 'UInput', 'USwitch', 'UProgress', 'UModal']) app.component(n, ui('div'))
  app.component('UButton', buttonStub)
  app.component('ULink', linkStub)
  app.component('UTabs', tabsStub)
  app.component('UCollapsible', collapsibleStub)
  app.component('ReplyButtons', replyButtons)
  app.component('CroutonKanban', kanbanStub)
  app.component('CroutonFlow', flowStub)
  app.component('ReadAt', await compile(resolve(appDir, 'components/ReadAt.vue')))
  for (const f of readdirSync(dashboardDir).filter(f => f.endsWith('.vue'))) {
    app.component(`Dashboard${basename(f, '.vue')}`, await compile(join(dashboardDir, f)))
  }
  return renderToString(app)
}

// HTML comments are Vue's v-if / fragment placeholders — not part of what the browser shows.
const visible = (html: string) => html.replace(/<!--[\s\S]*?-->/g, '')

describe('apps dashboard page server render', () => {
  it('Apps tab: apps with the most to test come first, each with its to-test items, staging and previews', async () => {
    const html = visible(await renderPage())
    expect(html.indexOf('>velo<')).toBeLessThan(html.indexOf('>kassa<'))
    expect(html.indexOf('>kassa<')).toBeLessThan(html.indexOf('>notes<')) // ties sort by name
    expect(html).toContain('2 to test')
    expect(html).toContain('Velo changed')
    expect(html).toContain('<li>Open it</li><li>Tap it</li>')
    expect(html).toContain('No staging URL configured.') // kassa
    expect(html).toContain('data-href="/api/status/login/notes?key=main"')
    expect(html).toContain('Updated 2026-11-15')
    expect(html).toContain('data-href="/api/status/login/velo?key=pr77"')
    expect(html).toContain('<reply>pr:77</reply>')
    expect(html).toContain('href="https://github.com/FriendlyInternet/nuxt-crouton/pull/77"')
    expect(html).toMatch(/GitHub read at \d\d:\d\d · [^<]*with problems<\/p><p class="text-xs text-dimmed">GitHub was slow</) // totest's read line, via olderReadAt
  })

  // covers: T4 (#3045)
  it('Apps tab: a preview gets Good to go / Not ok only when the inbox asks the owner about it', async () => {
    const html = visible(await renderPage())
    expect(html).toContain('<reply>pr:77</reply>')
    expect(html).toContain('Velo other preview')
    expect(html).toContain('data-href="/api/status/login/velo?key=pr78"')
    expect(html).not.toContain('<reply>pr:78</reply>')
  })

  // covers: T3 (#5790)
  it('Decisions + Changelog tabs: no "Waiting on you" card, decision row (closed), changelog rows', async () => {
    const html = visible(await renderPage())
    expect(html).not.toContain('Waiting on you')
    expect(html).not.toContain('Pick a colour')
    expect(html).toContain('Cards over tabs')
    expect(html).toContain('aria-expanded="false"')
    expect(html).not.toContain('Fewer taps') // detail only after a tap
    expect(html).not.toContain('No decisions yet.')
    expect(html).toContain('Inbox first')
    expect(html).toContain('data-c="status"') // area filter
  })

  // covers: T2 (#4352)
  it('Changelog tab: day header, kind icon, two-line title button, chores hidden behind a switch', async () => {
    const html = visible(await renderPage())
    expect(html).toContain('>Today<')
    expect(html).toContain('🐞')
    expect(html).toMatch(/<button[^>]*class="[^"]*line-clamp-2[^"]*"[^>]*aria-expanded="false"[^>]*>\s*Inbox first/)
    expect(html).toContain('data-c="Show chores"')
    expect(html).not.toContain('Record context-budget inventory')
    expect(html).not.toContain('data-c="Pipeline"') // the chips count only shown rows
  })

  // covers: T2 (#5790)
  it('loading and empty states', async () => {
    const loading = visible(await renderPage(pagePath, {}, 'pending'))
    expect(loading.match(/Loading…/g)?.length).toBe(6)
    expect(loading).not.toContain('No apps found.')
    const empty = visible(await renderPage(pagePath, {}))
    expect(empty).toContain('No apps found.')
    expect(empty).not.toContain('Nothing to test yet.')
    expect(empty).toContain('No decisions yet.')
    expect(empty).toContain('No changes yet.')
    expect(empty).toContain('No clock jobs.')
    expect(empty).toContain('Nothing in the pipeline right now.')
    expect(empty).not.toContain('<flow') // no map before the first sync
    expect(empty).not.toContain('data-c="All"') // no filter buttons without options
  })

  // covers: T4; T2 (#5790)
  it('Clock tab: six tabs ending in Pipeline and Map, a missed job listed before an ok one, badge words + run link', async () => {
    const html = visible(await renderPage())
    expect(html).not.toContain('data-tab="To test"')
    expect(html).not.toContain('data-c="general"')
    expect(html.match(/data-tab="[^"]+"/g)).toEqual(['Apps', 'Decisions', 'Changelog', 'Clock', 'Pipeline', 'Map'].map(t => `data-tab="${t}"`))
    expect(html.indexOf('>housekeeping<')).toBeGreaterThan(-1)
    expect(html.indexOf('>housekeeping<')).toBeLessThan(html.indexOf('>pipeline-metrics<'))
    expect(html).toContain('daily 06:00 UTC')
    expect(html).toContain('data-color="error"')
    expect(html).toContain('>missed<')
    expect(html).toContain('>ran<')
    expect(html).toContain('href="https://gh/runs/5"')
    expect(html).toContain('Thu 19 Nov, 11:22') // last run in Europe/Brussels (UTC+1)
  })

  it('Clock tab: a job before its move to the clock is a grey "not on the clock yet", after the red rows', async () => {
    const html = visible(await renderPage())
    expect(html).toContain('>not on the clock yet<')
    expect(html.indexOf('>housekeeping<')).toBeLessThan(html.indexOf('>weekly<'))
    expect(html).not.toMatch(/data-color="error"[^>]*>not on the clock yet</)
  })

  it('Clock tab: each row is closed by default — the job description only shows after a tap', async () => {
    const html = visible(await renderPage())
    expect(html).toContain('aria-expanded="false"')
    expect(html).toContain('data-open="false"')
    expect(html).not.toContain('data-open="true"')
    expect(html).not.toContain('Emails the weekly drift report.')
    expect(html).not.toContain('Copies the run history.')
  })

  it('tabs: below sm only the selected tab (Apps, at first) shows its label; from sm all do', async () => {
    const html = visible(await renderPage())
    expect(html).toContain('data-tab="Apps" data-tab-label>') // empty class: label always shown
    for (const t of ['Decisions', 'Changelog', 'Clock', 'Pipeline', 'Map']) expect(html).toContain(`data-tab="${t}" data-tab-label="hidden sm:inline"`)
  })

  // covers: T6 (#4349)
  it('Pipeline tab: a read-only kanban with the six columns in order; each card links to GitHub in a new tab', async () => {
    const html = visible(await renderPage())
    expect(html).toContain('<kanban data-readonly="true">')
    expect(html.match(/data-column="[^"]+"/g)).toEqual(['Queued', 'Working', 'In review', 'Waits on you', 'To test', 'Done today'].map(c => `data-column="${c}"`))
    expect(html).toMatch(/data-column="Working"><a href="https:\/\/gh\/501" target="_blank" rel="noopener"/)
    expect(html).toContain('#501')
    expect(html).toContain('Board working ticket')
    expect(html).toContain('crouton-core') // package label without its prefix
    expect(html).toMatch(/data-column="In review">.*Board review ticket.*red check/)
    expect(html).toContain('2 tickets')
  })

  // covers: #5749 (Map tab)
  it('Map tab: an ephemeral read-only canvas of the epic box, its two cards and one arrowed line; parked and other issues counted', async () => {
    const html = visible(await renderPage())
    expect(html).toContain('<flow data-mode="ephemeral" data-controls="false" data-fit="false">')
    expect(html.match(/data-id="\d+" data-type="\w+" data-parent(="\d+")?/g)).toEqual([
      'data-id="700" data-type="mapGroup" data-parent', // empty = top level
      'data-id="701" data-type="mapTicket" data-parent="700"',
      'data-id="702" data-type="mapTicket" data-parent="700"'
    ])
    expect(html).not.toContain('data-locked="false"')
    expect(html).toContain('<edge data-edge="701 to 702" data-marker="arrowclosed">')
    // The epic box: number (a button, #5895), chat, title, progress line.
    expect(html).not.toContain('href="https://gh/700"')
    expect(html).toMatch(/<button type="button" class="font-medium text-highlighted hover:underline">#700<\/button>/)
    expect(html).toContain('Map epic')
    expect(html).toContain('25 of 26 done')
    expect(html).toContain('sky')
    // The cards: the Pipeline card as a button (a tap opens it in place, #5895), with status, draft PR, area, chat and red check.
    expect(html).toMatch(/<button type="button" class="[^"]*h-full overflow-hidden[^"]*"><span class="block text-xs text-muted">#702</)
    expect(html).not.toContain('href="https://gh/702"')
    expect(html).toMatch(/Map waiting ticket.*Waits on #701.*draft PR #802/)
    expect(html).toMatch(/Map blocker ticket.*Working.*mint.*crouton-flow.*red check/)
    expect(html).not.toContain('Map parked')
    expect(html).not.toContain('Map other issue')
    expect(html).toContain('1 parked epic and 1 parked ticket are not shown. 1 other issue is not shown.')
  })

  // covers: T3 (#5895)
  it('Map tab: a tap on the map never leaves the app: no link inside the canvas; the Pipeline card keeps its link', async () => {
    const html = visible(await renderPage())
    const flow = html.slice(html.indexOf('<flow'), html.indexOf('</flow>'))
    expect(flow).toContain('data-id="702"')
    expect(flow).not.toMatch(/<a[\s>]/)
    expect(flow).toMatch(/<button type="button"[^>]*><span class="block text-xs text-muted">#702</)
    expect(html).toMatch(/data-column="Working"><a href="https:\/\/gh\/501" target="_blank" rel="noopener"/)
    expect(html).not.toContain('role="dialog"') // nothing opened before a tap
  })

  // covers: T9 (#5777); T13 (#5872)
  it('Map tab: a "Show parked" switch (off at first) and a "First column" button over the canvas', async () => {
    const html = visible(await renderPage())
    expect(html).toContain('data-c="Show parked"')
    expect(html).toMatch(/<button data-c="First column"[^>]*class="absolute bottom-3 left-3 z-10"/)
    expect(html).not.toContain('Running now')
    expect(html).toContain('1 parked epic and 1 parked ticket are not shown. 1 other issue is not shown.')
    expect(html).not.toContain('Map parked')
  })

  // covers: T14 (#5872)
  it('Map tab: one column heading per initiative; nodes without an initiative go under "None"', async () => {
    const html = visible(await renderPage())
    expect(html).toMatch(/<node data-id="h-none" data-type="mapHeading" data-parent data-locked="true">/)
    expect(html).toMatch(/<span class="text-sm font-semibold text-muted">None<\/span><span class="text-sm text-muted"> · 1 epic, 2 tickets<\/span>/)
  })
})
