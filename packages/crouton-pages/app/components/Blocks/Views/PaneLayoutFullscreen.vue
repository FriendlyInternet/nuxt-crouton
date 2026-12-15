<script setup lang="ts">
/**
 * CroutonPagesBlocksViewsPaneLayoutFullscreen (#4762) — the pane block's
 * full-screen "Edit layout" editor.
 *
 * Opens crouton-layout's four-size `CroutonLayoutBreakpointAuthor` over the page
 * editor on a working copy of the block's layout. **Done** emits the whole edited
 * tree (or just closes when nothing changed, so the page does not turn "changed");
 * ✕ / Esc close without writing.
 *
 * A `UModal fullscreen` (not a hand-built overlay): Reka handles Esc, focus and
 * stacking, so it layers correctly even when the page editor itself is in its own
 * fullscreen modal. The editor sits inside a `CroutonLayoutStoreScope` built from
 * the tree's sources (block defaults filled in, `withDefaultSources`, #5206),
 * re-keyed when that list changes (the scope reads `stores`
 * once), so it shows the same data as the published page.
 */
import { computed, ref, shallowRef, toRaw, watch } from 'vue'
import type { LayoutTree } from '@fyit/crouton-core/app/types/layout'
import { collectLayoutStores } from '@fyit/crouton-core/app/utils/layout-stores'
import type { CroutonLayoutBlockRegistry } from '@fyit/crouton-core/app/types/layout-block'
import { withDefaultSources } from '@fyit/crouton-layout/app/utils/layout-sources'
import { isSameLayout, seedPaneLayout } from '../../../utils/pane-layout-edit'

const props = defineProps<{
  /** The block's current layout (already validated by the caller). */
  layout: LayoutTree
}>()

const emit = defineEmits<{ save: [tree: LayoutTree] }>()

const open = defineModel<boolean>('open', { default: false })

const { t } = useT()

// shallowRef keeps the seed out of deep reactivity; toRaw guards structuredClone,
// which throws on a reactive Proxy (DataCloneError).
const seed = shallowRef<LayoutTree | null>(seedPaneLayout(props.layout))
const localTree = ref<LayoutTree | null>(seed.value ? structuredClone(toRaw(seed.value)) : null)

// Re-seed every time the editor opens, so a discarded edit never lingers.
watch(open, (isOpen) => {
  if (!isOpen) return
  seed.value = seedPaneLayout(props.layout)
  localTree.value = seed.value ? structuredClone(toRaw(seed.value)) : null
})

// The layout block registry (the slice `useCroutonLayoutBlocks` reads), so a leaf with
// no `source` counts as its block's declared one (#5206).
const appConfig = useAppConfig() as { croutonLayoutBlocks?: CroutonLayoutBlockRegistry }
const stores = computed(() => (localTree.value
  ? collectLayoutStores(withDefaultSources(localTree.value, appConfig.croutonLayoutBlocks ?? {}))
  : []))
const storesKey = computed(() => stores.value.map(s => s.source).join('|'))

function done(close: () => void) {
  if (localTree.value && !isSameLayout(localTree.value, seed.value)) {
    emit('save', localTree.value)
  }
  close()
}
</script>

<template>
  <UModal v-model:open="open" fullscreen :ui="{ content: 'bg-default' }">
    <template #content="{ close }">
      <div class="flex h-full flex-col pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)]">
        <div class="flex items-center gap-2 border-b border-default px-3 py-2">
          <UButton
            color="primary"
            icon="i-lucide-check"
            size="sm"
            @click="done(close)"
          >
            {{ t('common.done') }}
          </UButton>
          <span class="flex-1 truncate text-center text-sm font-medium">
            {{ t('pages.paneBlock.editingLayout') }}
          </span>
          <UButton
            variant="ghost"
            color="neutral"
            icon="i-lucide-x"
            size="sm"
            :aria-label="t('pages.paneBlock.discard')"
            @click="close()"
          />
        </div>
        <div class="min-h-0 flex-1">
          <!-- runtime-cost-ok: the key changes only when the set of store sources changes, and the scope reads its stores once at setup so it must rebuild -->
          <CroutonLayoutStoreScope v-if="localTree" :key="storesKey" :stores="stores">
            <CroutonLayoutBreakpointAuthor v-model="localTree" />
          </CroutonLayoutStoreScope>
        </div>
      </div>
    </template>
  </UModal>
</template>
