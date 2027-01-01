/**
 * #5454 (T4, T5) — removing a block happens in the settings panel, not on the pane.
 *
 * T4: with a leaf selected, the panel ends with « Retirer <name> » (`block-remove`);
 *     clicking it removes that leaf from the emitted tree and closes the panel.
 * T5: a selected nested box (a saved block) also opens the panel — header = its label
 *     (else `layout.block.savedBlock`) — the sheet's title since #5546 —, no group section, no config, no « no settings »
 *     text, only « Retirer » — and clicking it removes the nested node.
 *
 * Mount harness (real Layout.vue, stubbed Nuxt UI): `./settings-sheet-mount.ts`.
 */
import { describe, it, expect, vi } from 'vitest'
import { nextTick, ref } from 'vue'
import type { LayoutNested } from '@fyit/crouton-core/app/types/layout'
import { leaf, split, mountLayout, panel } from './settings-sheet-mount'

// The settings sheet (#5546) on a laptop screen: the right slideover.
vi.mock('@vueuse/core', async (orig) => {
  const actual = await orig<typeof import('@vueuse/core')>()
  return { ...actual, useMediaQuery: () => ref(true) }
})

describe('« Retirer » lives in the settings panel (#5454)', () => {
  // covers: T4
  it('a selected leaf\'s panel removes that leaf and closes', async () => {
    const { w, last } = mountLayout({ renderer: 'panes', root: split(leaf('bookings-calendar', 'bookings'), leaf('bookings-list')) })
    await w.find('[data-testid="editor-pane"][data-path="0"]').trigger('click')
    await nextTick()
    expect(panel(w).exists()).toBe(true)
    const remove = panel(w).find('[data-testid="block-remove"]')
    expect(remove.exists()).toBe(true)
    expect(remove.text()).toBe('layout.block.remove:Calendar')
    await remove.trigger('click')
    await nextTick()
    expect(last().root).toEqual(leaf('bookings-list'))
    expect(panel(w).exists()).toBe(false)
  })

  const inner = { renderer: 'panes' as const, root: leaf('bookings-list') }
  const nestedCases: { title: string, nested: LayoutNested, shown: string }[] = [
    { title: 'with a label', nested: { type: 'nested', label: 'Planning', layout: inner }, shown: 'Planning' },
    { title: 'with no label', nested: { type: 'nested', layout: inner }, shown: 'layout.block.savedBlock' },
  ]

  // covers: T5
  it.each(nestedCases)('a selected nested box ($title) opens the panel with only « Retirer », which removes it', async ({ nested, shown }) => {
    const { w, last } = mountLayout({ renderer: 'panes', root: split(nested, leaf('bookings-calendar', 'bookings')) })
    await w.find('[data-testid="editor-pane-nested"]').trigger('click')
    await nextTick()
    const p = panel(w)
    expect(p.exists()).toBe(true)
    expect(w.find('[data-testid="sheet-title"]').text()).toBe(shown)
    expect(p.find('[data-testid="group-section"]').exists()).toBe(false)
    expect(p.findAll('input')).toHaveLength(0)
    expect(p.text()).not.toContain('layout.block.noOptions')
    const remove = p.find('[data-testid="block-remove"]')
    expect(remove.text()).toBe(`layout.block.remove:${shown}`)
    await remove.trigger('click')
    await nextTick()
    expect(last().root).toEqual(leaf('bookings-calendar', 'bookings'))
    expect(panel(w).exists()).toBe(false)
  })
})
