<script setup lang="ts">
/**
 * CroutonPagesWorkspaceSidebarTabs (#5060) — the pages workspace's left column.
 * At `lg` and up: `Pages · Blocks` tabs; the page tree stays mounted (v-show) so it
 * keeps its state, and the Blocks panel only exists there. Below `lg`: just the tree.
 *
 * Pill space (#4571): CroutonWorkspaceLayout pads its slot's last child's last child.
 * This wrapper is that last child, so it hands the padding on one level — the tree
 * root gets none and its last element (the scrolling list, or the archived accordion)
 * gets it, as before. That only works while the tree is the wrapper's LAST element,
 * which is why the panel and tabs come first.
 */
import { computed, ref } from 'vue'
import { useBreakpoints, breakpointsTailwind } from '@vueuse/core'

defineProps<{
  modelValue?: string | null
}>()

const emit = defineEmits<{
  'update:modelValue': [id: string | null]
  'select': [page: any]
  'create': [parentId?: string | null]
}>()

const { t } = useT()

const isMobile = useBreakpoints(breakpointsTailwind).smaller('lg')
const tab = ref<string | number>('pages')

const tabItems = computed(() => [
  { label: t('pages.title'), value: 'pages' },
  { label: t('pages.workspace.blocksPanel.tab'), value: 'blocks' }
])
</script>

<template>
  <div
    class="flex flex-col min-h-0 flex-1 [&>:last-child]:!pb-0 [&>:last-child>:last-child]:pb-[var(--crouton-pill-space,0px)]"
    data-sidebar-tabs
  >
    <ClientOnly>
      <template v-if="!isMobile">
        <CroutonTabs
          v-model="tab"
          :bar="false"
          :items="tabItems"
        />
        <CroutonPagesWorkspaceBlocksPanel
          v-show="tab === 'blocks'"
          class="flex-1 min-h-0"
        />
      </template>
    </ClientOnly>
    <CroutonPagesWorkspaceSidebar
      v-show="isMobile || tab === 'pages'"
      class="flex-1 min-h-0"
      :model-value="modelValue"
      @update:model-value="(id: string | null) => emit('update:modelValue', id)"
      @select="(page: any) => emit('select', page)"
      @create="(parentId?: string | null) => emit('create', parentId)"
    />
  </div>
</template>
