/**
 * #6094 (T3, T4) — « Délier de cette page » in a saved block's settings.
 *
 * T3: with a saved block (nested + `ref`) selected and the saved list loaded (`status`
 *     `'success'`), `block-unlink` stands above `block-remove` and is enabled — also when
 *     its ref has no row; while `'idle'` / `'pending'` it is disabled; a leaf or a nested
 *     box without `ref` shows no `block-unlink`.
 * T4: one click emits one tree with no `ref`: the main root and every breakpoint hold the
 *     same leaves with their own widths; `exactBreakpoints` and `sources` stay; the settings
 *     close.
 *
 * Mount harness (real Layout.vue, stubbed Nuxt UI): `./settings-sheet-mount.ts`.
 */
import { describe, it, expect, vi } from 'vitest'
import type { VueWrapper } from '@vue/test-utils'
import { nextTick, ref } from 'vue'
import type { LayoutNested, LayoutNode, LayoutTree } from '@fyit/crouton-core/app/types/layout'
import { status, leaf, split, mountLayout, panel } from './settings-sheet-mount'

// The settings sheet (#5546) on a laptop screen: the right slideover.
vi.mock('@vueuse/core', async (orig) => {
  const actual = await orig<typeof import('@vueuse/core')>()
  return { ...actual, useMediaQuery: () => ref(true) }
})

const sized = (n: LayoutNode, defaultSize: number): LayoutNode => ({ ...n, defaultSize })
const savedInner = split(sized(leaf('bookings-calendar', 'bookings'), 30), sized(leaf('bookings-list'), 70))
const savedBox = (extra: Partial<LayoutNested> = {}): LayoutNested =>
  ({ type: 'nested', ref: 'saved-block-1', label: 'Planning', layout: { renderer: 'panes', root: savedInner }, ...extra })

async function selectNested(w: VueWrapper) {
  await w.find('[data-testid="editor-pane-nested"]').trigger('click')
  await nextTick()
}

describe('T3 — « Délier » shows for a saved block, enabled once the list has loaded', () => {
  // covers: T3
  it('stands above « Retirer » and is enabled when status is success (also with no row for the ref)', async () => {
    const { w } = mountLayout({ renderer: 'panes', root: split(savedBox(), leaf('map')) })
    await selectNested(w)
    const buttons = panel(w).findAll('button[data-testid]').map(b => b.attributes('data-testid'))
    expect(buttons.indexOf('block-unlink')).toBeGreaterThanOrEqual(0)
    expect(buttons.indexOf('block-unlink')).toBeLessThan(buttons.indexOf('block-remove'))
    const unlink = panel(w).find('[data-testid="block-unlink"]')
    expect(unlink.text()).toBe('layout.block.unlink')
    expect(unlink.attributes('disabled')).toBeUndefined()
    expect(panel(w).text()).toContain('layout.block.unlinkHint')
  })

  // covers: T3
  it.each(['idle', 'pending'])('is disabled while status is %s', async (s) => {
    status.value = s
    const { w } = mountLayout({ renderer: 'panes', root: split(savedBox(), leaf('map')) })
    await selectNested(w)
    expect(panel(w).find('[data-testid="block-unlink"]').attributes('disabled')).toBeDefined()
  })

  // covers: T3
  it('is absent for a leaf and for a nested box without ref', async () => {
    const { ref: _r, ...noRef } = savedBox()
    const { w } = mountLayout({ renderer: 'panes', root: split(noRef as LayoutNested, leaf('map')) })
    await selectNested(w)
    expect(panel(w).exists()).toBe(true)
    expect(panel(w).find('[data-testid="block-unlink"]').exists()).toBe(false)

    const second = mountLayout({ renderer: 'panes', root: split(leaf('bookings-list'), leaf('map')) })
    await second.w.find('[data-testid="editor-pane"][data-path="0"]').trigger('click')
    await nextTick()
    expect(panel(second.w).exists()).toBe(true)
    expect(panel(second.w).find('[data-testid="block-unlink"]').exists()).toBe(false)
  })
})

describe('T4 — one click turns the saved block into loose blocks at every size', () => {
  // covers: T4
  it('emits one tree without the ref, keeps widths, exactBreakpoints and sources, and closes', async () => {
    const sources = { bookings: { options: { scope: 'team' } } }
    const model: LayoutTree = {
      renderer: 'panes',
      root: split(sized(savedBox(), 70), sized(leaf('map'), 30)),
      breakpoints: [{ minWidth: 801, root: split(sized(savedBox(), 40), sized(leaf('map'), 60)) }],
      exactBreakpoints: true,
      sources,
    }
    const { w, emitted } = mountLayout(model)
    await selectNested(w)
    const before = emitted().length
    await panel(w).find('[data-testid="block-unlink"]').trigger('click')
    await nextTick()
    const out = emitted().slice(before)
    expect(out).toHaveLength(1)
    const t = out[0]!
    expect(JSON.stringify(t)).not.toContain('saved-block-1')
    expect(t.root).toEqual(split(sized(savedInner, 70), sized(leaf('map'), 30)))
    expect(t.breakpoints).toHaveLength(1)
    expect(t.breakpoints![0]!.root).toEqual(split(sized(savedInner, 40), sized(leaf('map'), 60)))
    expect(t.exactBreakpoints).toBe(true)
    expect(t.sources).toEqual(sources)
    expect(panel(w).exists()).toBe(false)
  })
})
