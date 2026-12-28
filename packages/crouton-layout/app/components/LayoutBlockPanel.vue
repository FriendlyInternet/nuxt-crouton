<script setup lang="ts">
/**
 * CroutonLayoutBlockPanel (#5532) — opens ONE registered layout block in the page side
 * panel (`CroutonPanel`), with its default settings.
 *
 * Used by crouton-pages' button row (« Bloc » buttons). The body is a single-leaf
 * `CroutonLayoutRenderer`, which already does the allowlist (unknown ids → the
 * `layout.block.unknownBlock` text), the settings' defaults, the default source, the
 * store scope and the binding — nothing of that is repeated here.
 *
 * `v-model:open` drives it: becoming `true` pushes a `'block'` stack entry titled
 * `title`. A full stack (`openBlockPanel` → `null`, which already warns) sets `open`
 * back to `false` and draws nothing. Anything that closes the entry (✕, Esc, closeAll)
 * sets `open` to `false`; the entry is removed on `after:leave` and on unmount.
 *
 * Layout gap (#5851): `CroutonPanel`'s body already has its padding, so this provides
 * « already padded » (`LAYOUT_PADDED_KEY`) — always, also outside any layout (crouton-pages'
 * button row) — and the renderer adds no layout padding of its own.
 */
import { computed, onMounted, provide, watch } from 'vue'
import type { LayoutLeaf } from '@fyit/crouton-core/app/types/layout'
import { useBlockPanelEntry } from '../composables/useBlockPanelEntry'
import { LAYOUT_PADDED_KEY } from '../utils/layout-gap'

const props = defineProps<{
  /** A `croutonLayoutBlocks` id. */
  blockId: string
  /** The panel's title (the button's label). */
  title: string
}>()
const open = defineModel<boolean>('open', { default: false })

const { panelId, panelEntry, panelOpen, panelLevel, openEntry, close, onAfterLeave } = useBlockPanelEntry()

provide(LAYOUT_PADDED_KEY, true)

const node = computed<LayoutLeaf>(() => ({ type: 'leaf', id: props.blockId, blockId: props.blockId }))

function sync(want: boolean) {
  if (want) {
    if (panelEntry.value?.isOpen) return
    if (openEntry(props.title) === null) open.value = false
  }
  else if (panelEntry.value?.isOpen) {
    close()
  }
}
onMounted(() => sync(open.value))
watch(open, v => sync(v))
// The entry closed from the panel side (✕, Esc, closeAll) → reflect it in `open`.
watch(() => !!panelEntry.value?.isOpen, (isOpen) => {
  if (panelId.value && !isOpen && open.value) open.value = false
})
</script>

<template>
  <CroutonPanel
    v-if="panelId"
    v-model:open="panelOpen"
    :title="title"
    :level="panelLevel"
    @after:leave="onAfterLeave"
  >
    <template #body>
      <CroutonLayoutRenderer
        :node="node"
        :interactive="false"
        bounded
        class="h-full"
      />
    </template>
  </CroutonPanel>
</template>
