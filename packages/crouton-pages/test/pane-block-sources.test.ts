// @vitest-environment happy-dom
/**
 * P1 (#5206, T4) — a layout block on a page builds its store scope from the tree's
 * sources WITH each block's declared default filled in, so a Calendar placed without
 * a `source` still gets the bookings store.
 *
 * Mounts the real PaneBlock.vue. `sanitizeLayoutTree` (a crouton-core auto-import) is
 * stubbed as identity; the block registry comes from a stubbed `useAppConfig` (the
 * Nuxt auto-import PaneBlock reads `croutonLayoutBlocks` from); the scope is a stand-in
 * that captures the `stores` prop it receives.
 *
 * The package's vitest config stubs every .vue it does not list, so this test compiles
 * the real PaneBlock.vue itself (vue/compiler-sfc, template inlined) into a temporary
 * module next to it and imports that — same code, no change to the shared test config.
 */
import { describe, it, expect, vi, beforeAll, beforeEach, afterAll, afterEach } from 'vitest'
import { readFileSync, writeFileSync, rmSync } from 'node:fs'
import { resolve } from 'node:path'
import { parse, compileScript } from 'vue/compiler-sfc'
import { mount } from '@vue/test-utils'
import { defineComponent, h, type Component } from 'vue'

const file = resolve(__dirname, '../app/components/Blocks/Render/PaneBlock.vue')
const compiled = resolve(__dirname, `../app/components/Blocks/Render/.PaneBlock.compiled.${process.pid}.ts`)
let PaneBlock: Component

beforeAll(async () => {
  const { descriptor } = parse(readFileSync(file, 'utf8'), { filename: file })
  const { content } = compileScript(descriptor, { id: 'pane-block', inlineTemplate: true })
  writeFileSync(compiled, content)
  PaneBlock = (await import(/* @vite-ignore */ compiled)).default
})
afterAll(() => rmSync(compiled, { force: true }))

let captured: unknown[] | null = null

const StoreScope = defineComponent({
  name: 'CroutonLayoutStoreScope',
  props: { stores: { type: Array, default: () => [] } },
  setup(props, { slots }) {
    captured = props.stores as unknown[]
    return () => h('div', {}, slots.default?.())
  }
})

beforeEach(() => {
  captured = null
  vi.stubGlobal('sanitizeLayoutTree', (t: unknown) => t)
  vi.stubGlobal('useAppConfig', () => ({
    croutonLayoutBlocks: {
      'bookings-calendar-only': { id: 'bookings-calendar-only', name: 'Calendar', description: '', icon: '', component: 'X', source: 'bookings' }
    }
  }))
})
afterEach(() => vi.unstubAllGlobals())

function mountBlock(layout: unknown) {
  return mount(PaneBlock, {
    props: { attrs: { layout } },
    global: {
      components: {
        CroutonLayoutStoreScope: StoreScope,
        CroutonLayoutResponsiveRenderer: defineComponent({ render: () => h('div') })
      }
    }
  })
}

describe('P1 PaneBlock store list includes block default sources (#5206)', () => {
  // covers: T4
  it('a leaf with no source adds its block\'s declared source to the scope', () => {
    mountBlock({ renderer: 'panes', root: { type: 'leaf', blockId: 'bookings-calendar-only' } })
    expect(captured).toEqual([{ source: 'bookings' }])
  })

  // covers: T4
  it('a leaf that names its own source keeps it', () => {
    mountBlock({ renderer: 'panes', root: { type: 'leaf', blockId: 'bookings-calendar-only', source: 'bookings#mine' } })
    expect(captured).toEqual([{ source: 'bookings#mine' }])
  })
})
