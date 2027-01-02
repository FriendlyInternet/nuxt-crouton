/**
 * #6122 T3 — a tap on a row of the inner block list adds that block, with the same placing
 * as the outside list (`layoutAddTarget`): right of the selected block, right of the whole
 * box when nothing is selected, or as the first block in an empty box.
 *
 * Mount harness (real Layout.vue + LayoutEditorPane, stubbed Nuxt UI): `./settings-sheet-mount.ts`.
 *
 * Run: pnpm --filter @fyit/crouton-layout exec vitest run app/components/__tests__/Layout.palette-tap.test.ts
 */
import { describe, it, expect, vi } from 'vitest'
import type { VueWrapper } from '@vue/test-utils'
import { nextTick, ref } from 'vue'
import type { LayoutNode } from '@fyit/crouton-core/app/types/layout'
import { leaf, split, mountLayout } from './settings-sheet-mount'

// The settings sheet (#5546) on a laptop screen: the right slideover.
vi.mock('@vueuse/core', async (orig) => {
  const actual = await orig<typeof import('@vueuse/core')>()
  return { ...actual, useMediaQuery: () => ref(true) }
})

/** The block ids in a tree, left to right (sizes ignored). */
const blockIds = (n: LayoutNode | null | undefined): string[] => {
  if (!n) return []
  if (n.type === 'leaf') return [n.blockId]
  if (n.type === 'split') return n.children.flatMap(blockIds)
  return ['(nested)']
}
async function tap(w: VueWrapper, blockId: string) {
  await w.find(`[data-testid="palette-item"][data-block-id="${blockId}"]`).trigger('click')
  await nextTick()
}

describe('T3 — a tap on a list row adds the block', () => {
  // covers: T3
  it('right of the selected block', async () => {
    const { w, last } = mountLayout({ renderer: 'panes', root: split(leaf('bookings-list'), leaf('map')) })
    await w.find('[data-testid="editor-pane"][data-path="0"]').trigger('click')
    await nextTick()
    await tap(w, 'bookings-calendar')
    expect(blockIds(last().root)).toEqual(['bookings-list', 'bookings-calendar', 'map'])
  })

  // covers: T3
  it('right of the whole box when nothing is selected', async () => {
    const { w, last } = mountLayout({ renderer: 'panes', root: split(leaf('bookings-list'), leaf('map')) })
    await tap(w, 'bookings-calendar')
    const root = last().root
    expect(blockIds(root)).toEqual(['bookings-list', 'map', 'bookings-calendar'])
    // The whole box goes left, the new block right of it.
    expect(root.type === 'split' && root.children[1]).toEqual(expect.objectContaining({ type: 'leaf', blockId: 'bookings-calendar' }))
  })

  // covers: T3
  it('as the first block in an empty box', async () => {
    const { w, last } = mountLayout(null)
    await tap(w, 'map')
    expect(last().root).toEqual(expect.objectContaining({ type: 'leaf', blockId: 'map' }))
  })
})
