/**
 * #6122 T6 — « Modifier le bloc » in a saved block's settings.
 *
 * `block-edit` stands above `block-unlink` for a saved block whose ref has a row in the
 * team's list; it is absent when the ref has no row, for a nested box without ref, and in
 * the block's own editor (`savedBlockId`). A click opens the editor (mounted beside the
 * settings sheet), closes the settings and emits no `update:modelValue`.
 *
 * Mount harness (real Layout.vue, stubbed Nuxt UI, the editor stood in for by
 * `EditSavedBlockStub`): `./settings-sheet-mount.ts`.
 *
 * Run: pnpm --filter @fyit/crouton-layout exec vitest run app/components/__tests__/Layout.edit-block.test.ts
 */
import { describe, it, expect, vi } from 'vitest'
import type { VueWrapper } from '@vue/test-utils'
import { nextTick, ref } from 'vue'
import type { LayoutNested, LayoutTree } from '@fyit/crouton-core/app/types/layout'
import type { SavedLayoutBlock } from '../../utils/layout-groups'
import { leaf, split, mountLayout, panel, EditSavedBlockStub } from './settings-sheet-mount'

// The settings sheet (#5546) on a laptop screen: the right slideover.
vi.mock('@vueuse/core', async (orig) => {
  const actual = await orig<typeof import('@vueuse/core')>()
  return { ...actual, useMediaQuery: () => ref(true) }
})

const inner = split(leaf('bookings-list'), leaf('map'))
const savedBox = (extra: Partial<LayoutNested> = {}): LayoutNested =>
  ({ type: 'nested', ref: 'saved-block-1', label: 'Planning', layout: { renderer: 'panes', root: inner }, ...extra })
const savedRows: SavedLayoutBlock[] = [{ id: 'saved-block-1', name: 'Planning', icon: '', tree: { renderer: 'panes', root: inner } }]
const model = (n: LayoutNested): LayoutTree => ({ renderer: 'panes', root: split(n, leaf('map')) })

async function selectNested(w: VueWrapper) {
  await w.find('[data-testid="editor-pane-nested"]').trigger('click')
  await nextTick()
}
const buttonIds = (w: VueWrapper) => panel(w).findAll('button[data-testid]').map(b => b.attributes('data-testid'))

describe('T6 — « Modifier le bloc »', () => {
  // covers: T6
  it('stands above « Délier » for a saved block with a row, with its line', async () => {
    const { w } = mountLayout(model(savedBox()), { savedRows })
    await selectNested(w)
    const ids = buttonIds(w)
    expect(ids.indexOf('block-edit')).toBeGreaterThanOrEqual(0)
    expect(ids.indexOf('block-edit')).toBeLessThan(ids.indexOf('block-unlink'))
    expect(ids.indexOf('block-unlink')).toBeLessThan(ids.indexOf('block-remove'))
    expect(panel(w).find('[data-testid="block-edit"]').text()).toBe('layout.block.editBlock')
    expect(panel(w).text()).toContain('layout.block.editBlockHint')
  })

  // covers: T6
  it('is absent when the ref has no row, for a nested box without ref, and with savedBlockId', async () => {
    const noRow = mountLayout(model(savedBox()), { savedRows: [] })
    await selectNested(noRow.w)
    expect(panel(noRow.w).exists()).toBe(true)
    expect(panel(noRow.w).find('[data-testid="block-edit"]').exists()).toBe(false)
    expect(panel(noRow.w).find('[data-testid="block-unlink"]').exists()).toBe(true)

    const { ref: _r, ...plain } = savedBox()
    const noRef = mountLayout(model(plain as LayoutNested), { savedRows })
    await selectNested(noRef.w)
    expect(panel(noRef.w).exists()).toBe(true)
    expect(panel(noRef.w).find('[data-testid="block-edit"]').exists()).toBe(false)

    const own = mountLayout(model(savedBox()), { savedRows, props: { savedBlockId: 'saved-block-other' } })
    await selectNested(own.w)
    expect(panel(own.w).exists()).toBe(true)
    expect(panel(own.w).find('[data-testid="block-edit"]').exists()).toBe(false)
    // « Délier » and « Retirer » stay in the block's own editor.
    expect(panel(own.w).find('[data-testid="block-unlink"]').exists()).toBe(true)
    expect(panel(own.w).find('[data-testid="block-remove"]').exists()).toBe(true)
  })

  // covers: T6
  it('a click opens the editor for that block, closes the settings and emits nothing', async () => {
    const { w, emitted } = mountLayout(model(savedBox()), { savedRows })
    expect(w.findComponent(EditSavedBlockStub).exists()).toBe(false)
    await selectNested(w)
    const before = emitted().length
    await panel(w).find('[data-testid="block-edit"]').trigger('click')
    await nextTick()
    const editor = w.findComponent(EditSavedBlockStub)
    expect(editor.exists()).toBe(true)
    expect(editor.props('blockId')).toBe('saved-block-1')
    expect(editor.props('open')).toBe(true)
    expect(panel(w).exists()).toBe(false)
    expect(emitted()).toHaveLength(before)
  })
})
