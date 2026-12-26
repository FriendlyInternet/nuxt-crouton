<script setup lang="ts">
/**
 * Pages Workspace - Finder-style Page Editor
 *
 * Uses CroutonWorkspaceLayout for the split-panel shell.
 * Adds page-specific logic: ghost pages, createParentId, custom sidebar/editor.
 * The list only reads the selection (:model-value): every change goes through the
 * layout, which asks the editor's leave guard first (#5740).
 */
import { createPageUnder, ghostRowCleared } from '../../../utils/page-unsaved'

definePageMeta({
  layout: 'admin',
  middleware: ['auth', 'can'],
  can: 'pages:edit'
})

const { t } = useT()

// Selected page ID — synced with WorkspaceLayout via v-model
const selectedPageId = ref<string | null>(null)

// Parent ID for new pages (set when creating from tree context)
const createParentId = ref<string | null>(null)

// Ghost page state for sidebar tree
const { setGhost, clearGhost } = useGhostPage()

// Workspace layout ref for programmatic control
const layoutRef = ref<{ select: (item: any) => Promise<boolean>; create: () => Promise<boolean>; focusSearch: () => void; mode: 'view' | 'create' | 'edit' } | null>(null)

// The grey row goes when the layout leaves create mode — by any exit (✕, select, Save, a
// guard's yes) — or when the page is left (route leave); « Rester » keeps it (#5775).
watch(() => layoutRef.value?.mode, (next, prev) => {
  if (ghostRowCleared(prev, next)) clearGhost()
})
onBeforeUnmount(clearGhost)

// Handle page selection from sidebar
function handleSelectPage(page: any) {
  layoutRef.value?.select(page)
}

// Handle create button (optionally with a parent ID from tree context)
function handleCreate(parentId?: string | null) {
  // Guard against PointerEvent being passed from @click handlers
  const resolvedParentId = (parentId && typeof parentId === 'string') ? parentId : null
  // Parent before create() (the editor reads it on mount); grey row only once it opened
  return createPageUnder(resolvedParentId, {
    setParent: (id) => { createParentId.value = id },
    create: () => layoutRef.value?.create() ?? Promise.resolve(false),
    setGhost,
  })
}

</script>

<template>
  <CroutonWorkspaceLayout
    ref="layoutRef"
    v-model="selectedPageId"
    query-param="page"
    :title="t('pages.workspace.title') || 'Pages'"
    sidebar-id="pages-sidebar"
    content-provides-back
  >
    <template #sidebar-actions>
      <UButton
        color="primary"
        variant="ghost"
        icon="i-lucide-plus"
        size="sm"
        :aria-label="t('pages.create')"
        @click="() => handleCreate()"
      />
    </template>

    <template #sidebar="{ selectedId, onSelect, onCreate }">
      <CroutonPagesWorkspaceSidebarTabs
        :model-value="selectedPageId"
        @select="handleSelectPage"
        @create="handleCreate"
      />
    </template>

    <template #content="{ selectedId, mode, sessionKey, onSave, onDelete, onCancel, onClose }">
      <CroutonPagesWorkspaceEditor
        :key="sessionKey"
        :page-id="selectedId"
        :default-parent-id="mode === 'create' ? createParentId : null"
        show-back
        @save="onSave"
        @delete="onDelete"
        @cancel="onCancel"
        @back="onClose"
      />
    </template>

    <template #empty="{ onCreate }">
      <CroutonPagesWorkspaceEmptyState
        @create="() => handleCreate()"
      />
    </template>
  </CroutonWorkspaceLayout>
</template>