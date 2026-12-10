<script setup lang="ts">
/**
 * CroutonPagesWorkspaceBlocksPanel (#5060) — the Blocks tab of the pages workspace's
 * left column. The same grouped, searchable list as the « / » menu and the phone sheet
 * (`CroutonEditorInserterList` fed by `buildInserterGroups`), for the editor you are
 * writing in (`useActiveBlockInserter`). A click inserts at that editor's cursor.
 *
 * #5091: when a layout block is selected (`useActiveLayoutInserter` active — checked first,
 * since the page editor stays registered while you're inside a layout block), it shows that
 * layout's blocks as draggable rows instead: click → `add`, drag → MIME
 * `application/x-crouton-block` + `setDragging` so the panes show their drop zones. The same
 * search box filters them by name. On mount/unmount it sets `panelPresent`, so the layout
 * hides its own inner list only where this panel exists.
 */
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { buildInserterGroups } from '@fyit/crouton-editor/app/utils/block-inserter'
import type { BlockSuggestionItem } from '@fyit/crouton-editor/app/utils/block-inserter'
import { useActiveBlockInserter } from '@fyit/crouton-editor/app/composables/useActiveBlockInserter'
import {
  useActiveLayoutInserter,
  setLayoutPanelPresent,
} from '@fyit/crouton-layout/app/composables/useActiveLayoutInserter'

const { t } = useT()
const { active, items, insert } = useActiveBlockInserter()
const layout = useActiveLayoutInserter()

onMounted(() => setLayoutPanelPresent(true))
onBeforeUnmount(() => setLayoutPanelPresent(false))

const query = ref('')
const groups = computed(() => buildInserterGroups(items.value, query.value))
const layoutRows = computed(() => {
  const q = query.value.trim().toLowerCase()
  return q ? layout.items.value.filter(i => i.name.toLowerCase().includes(q)) : layout.items.value
})

function choose(item: BlockSuggestionItem) {
  insert(item)
}

const DROP_MIME = 'application/x-crouton-block'
function onLayoutDragStart(e: DragEvent, blockId: string) {
  e.dataTransfer?.setData(DROP_MIME, blockId)
  if (e.dataTransfer) e.dataTransfer.effectAllowed = 'copy'
  layout.setDragging(true)
}
</script>

<template>
  <div class="flex flex-col min-h-0">
    <div class="px-2 py-2">
      <UInput
        v-model="query"
        :placeholder="t('pages.editor.searchBlocks')"
        :aria-label="t('pages.editor.searchBlocks')"
        icon="i-lucide-search"
        size="sm"
        class="w-full"
        data-blocks-panel-search
      />
    </div>
    <!-- `grow`, not `flex-1`: the pill-space e2e finds the page list by `.flex-1.overflow-auto` -->
    <div class="min-h-0 overflow-y-auto px-2 grow">
      <!-- Layout blocks (#5091): no mousedown.prevent here, so native drag works -->
      <div
        v-if="layout.active.value"
        data-blocks-panel-layout
      >
        <p class="px-1 pt-1 text-xs font-semibold uppercase tracking-wide text-muted">
          {{ t('pages.workspace.blocksPanel.layoutBlocks') }}
        </p>
        <p class="px-1 pb-2 text-xs text-muted">
          {{ t('pages.workspace.blocksPanel.addingToLayout') }}
        </p>
        <div
          v-if="layoutRows.length"
          class="flex flex-col gap-1"
        >
          <button
            v-for="row in layoutRows"
            :key="row.id"
            type="button"
            draggable="true"
            data-layout-block-row
            :data-block-id="row.id"
            class="flex w-full cursor-grab items-center gap-2 rounded-md border border-default bg-elevated/40 px-2 py-1.5 text-left text-sm hover:border-primary hover:bg-primary/5 active:cursor-grabbing transition-colors"
            @click="layout.add(row.id)"
            @dragstart="onLayoutDragStart($event, row.id)"
            @dragend="layout.setDragging(false)"
          >
            <UIcon
              :name="row.icon"
              class="size-4 shrink-0 text-muted"
            />
            <span class="truncate">{{ row.name }}</span>
          </button>
        </div>
        <p
          v-else
          class="px-1 py-4 text-sm text-muted"
          data-empty
        >
          {{ t('pages.editor.noBlocksFound') }}
        </p>
      </div>
      <!-- mousedown.prevent keeps the editor's selection, like the « + » button -->
      <div
        v-else-if="active"
        data-blocks-panel-list
        @mousedown.prevent
      >
        <CroutonEditorInserterList
          :groups="groups"
          :empty-label="t('pages.editor.noBlocksFound')"
          @choose="choose"
        />
      </div>
      <p
        v-else
        class="px-1 py-4 text-sm text-muted"
        data-blocks-panel-no-editor
      >
        {{ t('pages.workspace.blocksPanel.noEditor') }}
      </p>
    </div>
  </div>
</template>
