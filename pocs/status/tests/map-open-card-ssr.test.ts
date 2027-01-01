import { afterEach, describe, expect, it, vi } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { computed, createSSRApp, defineComponent, h, nextTick, onMounted, ref, useTemplateRef } from 'vue'
import { renderToString } from 'vue/server-renderer'
import { appDir, cleanupPageSsr, compile, iconStub, mapNode, ui, visible } from './helpers/page-ssr'
import { mapLayout } from '../app/utils/map-layout'
import type { MapViewNode } from '../app/utils/dashboard'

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
  mapNode({ number: 5, title: 'Idle' })
] as unknown as MapViewNode[]
const data = Object.fromEntries(mapLayout(nodes).nodes.map(n => [n.data.number, n.data]))

async function renderOpen(num: number) {
  vi.stubGlobal('computed', computed)
  vi.stubGlobal('ref', ref)
  vi.stubGlobal('onMounted', onMounted)
  vi.stubGlobal('nextTick', nextTick)
  vi.stubGlobal('useTemplateRef', useTemplateRef)
  const Card = await compile(resolve(appDir, 'components/dashboard/MapOpenCard.vue'))
  const props = { node: data[num], group: false, from: null, cards: [], pending: false, sendFor: () => null }
  const app = createSSRApp(defineComponent({ setup: () => () => h(Card, props) }))
  app.component('UModal', modalStub)
  app.component('UBadge', ui('div'))
  app.component('UButton', ui('button'))
  app.component('UIcon', iconStub)
  return visible(await renderToString(app))
}

describe('map opened card: each status keeps its word with its icon', () => {
  it('waits on him: a yellow badge with the hand and "Waits on you"', async () => {
    expect(await renderOpen(1)).toContain('data-color="warning" data-variant="subtle" data-icon="i-lucide-hand">Waits on you<')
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

// #6071: the only outline left on the map's three components is the chat badge (ticket 3 makes it a dot).
describe('map components: no outline but the chat badge', () => {
  it.each(['MapTicketNode', 'MapGroupNode', 'MapOpenCard'])('%s', (name) => {
    const src = readFileSync(resolve(appDir, `components/dashboard/${name}.vue`), 'utf8')
    const outlined = src.split('\n').filter(l => l.includes('variant="outline"'))
    for (const line of outlined) expect(line).toMatch(/v-if="(data|node)\.chat"/)
    expect(outlined.length).toBe(name === 'MapGroupNode' ? 0 : 1)
  })
})
