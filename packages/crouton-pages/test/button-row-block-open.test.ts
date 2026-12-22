// @vitest-environment happy-dom
/**
 * #5532 — a button-row button with a `blockId` opens that layout block in the side panel.
 * Mounts the real ButtonRowBlock.vue (vitest.config.ts compiles it). The panel itself
 * (`LazyCroutonLayoutBlockPanel`, crouton-layout) is a recorder stub that counts mounts
 * and unmounts and shows its props; the real panel is tested in crouton-layout's
 * LayoutBlockPanel.test.ts (stack entry, registered block drawn, removal on unmount).
 * UButton is a stand-in that draws an `<a>` when given `to` (as Nuxt UI's does) and a
 * `<button>` otherwise.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { mount } from '@vue/test-utils'
import type { VueWrapper } from '@vue/test-utils'
import { computed, defineComponent, h, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import ButtonRowBlock from '../app/components/Blocks/Render/ButtonRowBlock.vue'
import type { ButtonRowItem } from '../app/types/blocks'

const UButton = defineComponent({
  name: 'UButton',
  inheritAttrs: false,
  props: {
    label: { type: String, default: undefined },
    to: { type: String, default: undefined },
    target: { type: String, default: undefined },
    color: { type: String, default: undefined },
    variant: { type: String, default: undefined },
    icon: { type: String, default: undefined },
    tag: { type: String, default: undefined },
    type: { type: String, default: 'button' }
  },
  emits: ['click'],
  setup(p, { emit }) {
    const data = () => ({ 'data-color': p.color, 'data-variant': p.variant, 'data-icon': p.icon })
    const asLink = () => h('a', { ...data(), href: p.to, target: p.target }, p.label)
    const asSpan = () => h('span', data(), p.label)
    const asButton = () => h('button', { ...data(), type: p.type, onClick: () => emit('click') }, p.label)
    return () => (p.to ? asLink() : p.tag === 'span' ? asSpan() : asButton())
  }
})

const panelLog = { mounts: 0, unmounts: 0, live: 0 }
const LazyCroutonLayoutBlockPanel = defineComponent({
  name: 'LazyCroutonLayoutBlockPanel',
  props: { blockId: { type: String, required: true }, title: { type: String, required: true }, open: Boolean },
  emits: ['update:open'],
  setup(p, { emit }) {
    onMounted(() => { panelLog.mounts++; panelLog.live++ })
    onBeforeUnmount(() => { panelLog.unmounts++; panelLog.live-- })
    return () => h('div', { 'data-panel': '', 'data-block-id': p.blockId, 'data-title': p.title, 'data-open': String(p.open) }, [
      h('button', { 'data-close': '', 'onClick': () => emit('update:open', false) }, 'x')
    ])
  }
})

const wrappers: VueWrapper[] = []
beforeEach(() => {
  panelLog.mounts = 0
  panelLog.unmounts = 0
  panelLog.live = 0
  vi.stubGlobal('ref', ref)
  vi.stubGlobal('computed', computed)
  vi.stubGlobal('watch', watch)
  vi.stubGlobal('useT', () => ({ t: (key: string) => key }))
  vi.stubGlobal('usePageLink', () => ({ resolve: (id: string) => (id === 'page-1' ? '/en/about' : undefined) }))
  vi.stubGlobal('safeUrl', (u?: string) => u)
})
afterEach(() => {
  wrappers.splice(0).forEach(w => w.unmount())
  vi.unstubAllGlobals()
})

function mountRow(buttons: ButtonRowItem[]) {
  const w = mount(ButtonRowBlock, {
    props: { attrs: { buttons } },
    global: {
      // `safeUrl` is a Nuxt auto-import the template reads off the instance (identity here)
      mocks: { safeUrl: (u?: string) => u },
      components: {
        UButton,
        UAlert: defineComponent({ name: 'UAlert', setup: () => () => h('div', { 'data-alert': '' }) }),
        LazyCroutonLayoutBlockPanel
      }
    }
  })
  wrappers.push(w)
  return w
}

describe('ButtonRowBlock « Bloc » buttons (#5532)', () => {
  // covers: T1
  it('a block button is a real <button>, no link, and nothing of the panel mounts before a tap', () => {
    const w = mountRow([{ label: 'Carte', blockId: 'bookings-map' }])
    const row = w.find('.button-row-block')
    expect(row.findAll('button').map(b => b.text())).toEqual(['Carte'])
    expect(row.findAll('a')).toHaveLength(0)
    expect(w.find('[data-panel]').exists()).toBe(false)
    expect(panelLog.mounts).toBe(0)
  })

  // covers: T4
  it('open « Carte », close it, open « Graphique » → the panel shows the second block, the first is unmounted', async () => {
    const w = mountRow([
      { label: 'Carte', blockId: 'bookings-map' },
      { label: 'Graphique', blockId: 'bookings-chart' }
    ])
    const btn = (label: string) => w.findAll('button').find(b => b.text() === label)!

    await btn('Carte').trigger('click')
    await nextTick()
    let panel = w.find('[data-panel]')
    expect(panel.attributes('data-block-id')).toBe('bookings-map')
    expect(panel.attributes('data-title')).toBe('Carte')
    expect(panel.attributes('data-open')).toBe('true')

    await panel.find('[data-close]').trigger('click')
    await nextTick()
    expect(w.find('[data-panel]').attributes('data-open')).toBe('false')

    await btn('Graphique').trigger('click')
    await nextTick()
    panel = w.find('[data-panel]')
    expect(panel.attributes('data-block-id')).toBe('bookings-chart')
    expect(panel.attributes('data-title')).toBe('Graphique')
    expect(panel.attributes('data-open')).toBe('true')
    expect(panelLog).toEqual({ mounts: 2, unmounts: 1, live: 1 })
  })

  // covers: T7
  it('link, page-link and download buttons render the same HTML as before (guard)', () => {
    const w = mountRow([
      { label: 'Site', to: 'https://example.com', external: true, color: 'neutral', variant: 'outline' },
      { label: 'About', pageId: 'page-1', to: '/fallback' },
      { label: 'Flyer', download: true, file: '/images/flyer.pdf', fileName: 'flyer.pdf' }
    ])
    // Template comments (`<!-- Link button -->`) and the pretty-printer's whitespace between
    // tags are not markup: stripped so a new branch's comment does not read as a change.
    // Snapshot written against main's output.
    const html = w.find('.button-row-block').html().replace(/<!--[\s\S]*?-->/g, '').replace(/>\s+</g, '><')
    expect(html).toMatchInlineSnapshot(`"<div class="button-row-block"><div class="flex flex-wrap gap-3 justify-start"><a data-color="neutral" data-variant="outline" href="https://example.com" target="_blank">Site</a><a data-color="primary" data-variant="solid" href="/en/about">About</a><a href="/images/flyer.pdf" download="" class="inline-flex items-center gap-2"><span data-color="primary" data-variant="solid" data-icon="i-lucide-download">Flyer</span></a></div></div>"`)
  })
})
