<script setup lang="ts">
/**
 * CroutonPagesWorkspaceBlocksPanel (#5060) — the Blocks tab of the pages workspace's
 * left column. The same grouped, searchable list as the « / » menu and the phone sheet
 * (`CroutonEditorInserterList` fed by `buildInserterGroups`), for the editor you are
 * writing in (`useActiveBlockInserter`). A click inserts at that editor's cursor.
 */
import { computed, ref } from 'vue'
import { buildInserterGroups } from '@fyit/crouton-editor/app/utils/block-inserter'
import type { BlockSuggestionItem } from '@fyit/crouton-editor/app/utils/block-inserter'
import { useActiveBlockInserter } from '@fyit/crouton-editor/app/composables/useActiveBlockInserter'

const { t } = useT()
const { active, items, insert } = useActiveBlockInserter()

const query = ref('')
const groups = computed(() => buildInserterGroups(items.value, query.value))

function choose(item: BlockSuggestionItem) {
  insert(item)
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
      <!-- mousedown.prevent keeps the editor's selection, like the « + » button -->
      <div
        v-if="active"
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
