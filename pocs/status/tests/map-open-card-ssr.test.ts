import { afterEach, describe, expect, it, vi } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { computed, createSSRApp, defineComponent, h, inject, nextTick, onMounted, provide, ref, useTemplateRef } from 'vue'
import { renderToString } from 'vue/server-renderer'
import { appDir, cleanupPageSsr, compile, iconStub, mapNode, ui, visible } from './helpers/page-ssr'
import { mapLayout } from '../app/utils/map-layout'
import type { MapViewNode } from '../app/utils/dashboard'
import type { InboxCard } from '../app/utils/inbox-core'

// #6071 — the map shows a status as a bare icon; the REAL opened card (components/dashboard/MapOpenCard.vue)
// is where each status keeps its word, with the same icon in front. UModal's stub calls its `content` slot;
// UBadge prints its colour, variant and icon (data-icon).

afterEach(cleanupPageSsr)

const modalStub = defineComponent({
  inheritAttrs: false,
  setup: (_, { slots }) => () => h('div', { role: 'dialog' }, slots.content?.({ close: () => {} }))
})

const nodes = [
  mapNode({ number: 1, title: 'Asking', cards: ['c-1'] }),
  mapNode({ number: 2, title: 'Held', labels: { blocked: true } }),
  mapNode({ number: 3, title: 'Waiting', blockedBy: [4] }),
  mapNode({ number: 4, title: 'Running', stage: 'working' }),
  mapNode({ number: 5, title: 'Idle' }),
  mapNode({ number: 6, title: 'Sky asking', chat: 'sky', cards: ['c-6'] })
] as unknown as MapViewNode[]
const data = Object.fromEntries(mapLayout(nodes).nodes.map(n => [n.data.number, n.data]))

const question = (title: string): InboxCard => ({
  id: `q-${title}`, kind: 'issue', state: 'open', askedAt: '2026-12-25T10:00:00Z', title, ask: 'Please look.',
  link: 'https://gh/q', payload: null, sourceType: 'issue', sourceNumber: 1
})

function stubVue() {
  vi.stubGlobal('computed', computed)
  vi.stubGlobal('ref', ref)
  vi.stubGlobal('onMounted', onMounted)
  vi.stubGlobal('nextTick', nextTick)
  vi.stubGlobal('useTemplateRef', useTemplateRef)
  vi.stubGlobal('provide', provide)
  vi.stubGlobal('inject', inject)
}

/** The REAL cards/Body.vue, with its inner pieces stubbed out. */
async function withBody(app: ReturnType<typeof createSSRApp>) {
  const Body = await compile(resolve(appDir, 'components/cards/Body.vue'))
  for (const n of ['CardsPackages', 'CardsChanges', 'CardsChildren']) app.component(n, defineComponent({ setup: () => () => null }))
  app.component('UCard', ui('div'))
  return Body
}

async function renderOpen(num: number, cards: InboxCard[] = []) {
  stubVue()
  const Card = await compile(resolve(appDir, 'components/dashboard/MapOpenCard.vue'))
  const props = { node: data[num], group: false, from: null, cards, pending: false, sendFor: () => null }
  const app = createSSRApp(defineComponent({ setup: () => () => h(Card, props) }))
  const Body = await withBody(app)
  // CardsCard picks a view by kind; here every question is drawn straight through the real Body.
  app.component('CardsCard', defineComponent({ props: ['card', 'send'], setup: p => () => h(Body, { card: p.card }) }))
  app.component('UModal', modalStub)
  app.component('UBadge', ui('div'))
  app.component('UButton', ui('button'))
  app.component('UIcon', iconStub)
  return visible(await renderToString(app))
}

describe('map opened card: each status keeps its word with its icon', () => {
  // covers: T2 (#6097) — the hand became a yellow dot
  it('waits on him: a yellow badge with a yellow dot and "Waits on you", no icon', async () => {
    const html = await renderOpen(1)
    expect(html).toMatch(/<div data-c data-color="warning" data-variant="subtle"><span class="[^"]*rounded-full bg-warning"[^>]*><\/span>Waits on you</)
    expect(html).not.toContain('i-lucide-hand')
  })
  it('held: "On hold" with the pause icon', async () => {
    expect(await renderOpen(2)).toContain('data-color="neutral" data-variant="subtle" data-icon="i-lucide-pause">On hold<')
  })
  it('a plain ticket that waits on a shown ticket: "Waits on #n" with the lock icon', async () => {
    const html = await renderOpen(3)
    expect(html).toContain('data-color="neutral" data-variant="subtle" data-icon="i-lucide-lock">Waits on #4<')
    expect(html).not.toContain('data-color="warning"')
  })
  it('working: "Working" with the circle-dot icon', async () => {
    expect(await renderOpen(4)).toContain('data-color="neutral" data-variant="subtle" data-icon="i-lucide-circle-dot">Working<')
  })
  it('not started: "Not started" with no icon', async () => {
    expect(await renderOpen(5)).toContain('data-color="neutral" data-variant="subtle">Not started<')
  })
})

// covers: T2 (#6097) — the chat badge, the title once, the panel's own link only without a question
describe('map opened card: chat, title and link', () => {
  it('the chat badge is subtle, with the chat name and its dot', async () => {
    const html = await renderOpen(6)
    expect(html).toMatch(/<div data-c data-color="neutral" data-variant="subtle"><span class="size-2 rounded-full" style="background-color:#0ea5e9;"><\/span>sky</)
    expect(html).not.toContain('data-variant="outline">')
  })
  it('a question card with the panel\'s title hides its <h3> from the eye (sr-only); another title stays visible', async () => {
    const same = await renderOpen(6, [question('Sky asking')])
    expect(same).toMatch(/<h3 class="flex-1 font-medium sr-only">Sky asking<\/h3>/)
    const other = await renderOpen(6, [question('Another question')])
    expect(other).toMatch(/<h3 class="flex-1 font-medium">Another question<\/h3>/)
  })
  it('the panel\'s own "Open on GitHub" shows only when no question is shown', async () => {
    expect(await renderOpen(5)).toContain('href="https://gh/5"')
    const withCard = await renderOpen(6, [question('Sky asking')])
    expect(withCard).not.toContain('href="https://gh/6"')
  })
  it('cards/Body.vue with no panel around it keeps a visible <h3>', async () => {
    stubVue()
    const app = createSSRApp(defineComponent({ setup: () => () => h(Body, { card: question('Loose title') }) }))
    const Body = await withBody(app)
    app.component('UBadge', ui('div'))
    expect(visible(await renderToString(app))).toMatch(/<h3 class="flex-1 font-medium">Loose title<\/h3>/)
  })
})

// #6071, #6097: no outline and no hand left on the map's three components (the chat is a dot, the hand a yellow dot).
describe('map components: no outline, no hand', () => {
  it.each(['MapTicketNode', 'MapGroupNode', 'MapOpenCard'])('%s', (name) => {
    const src = readFileSync(resolve(appDir, `components/dashboard/${name}.vue`), 'utf8')
    expect(src.split('variant="outline"').length - 1).toBe(0)
    expect(src.split('i-lucide-hand').length - 1).toBe(0)
  })
})
