<script setup lang="ts">
/**
 * Workspace Sidebar - Page Tree with Search and Drag-Drop
 *
 * Shows a hierarchical tree of pages with search filtering and drag-to-reorder.
 * Uses CroutonTreeView for full drag-drop support.
 *
 * @example
 * <CroutonPagesWorkspaceSidebar
 *   v-model="selectedPageId"
 *   @create="handleCreate"
 * />
 */
import { type Component } from 'vue'
import CroutonPagesCardDirect from '../Card.vue'
import { defaultPageFilters, countActivePageFilters, matchesPageFilters, type PageFilters } from '../../utils/page-filters'
import { comparePageOrder } from '../../utils/page-order'

interface Props {
  /** Currently selected page ID */
  modelValue?: string | null
}

const props = withDefaults(defineProps<Props>(), {
  modelValue: null
})

const emit = defineEmits<{
  'update:modelValue': [id: string | null]
  'create': [parentId?: string | null]
  'select': [page: any]
}>()

const { t } = useT()
const { locale, locales } = useI18n()
const { getSlugForLocale } = useLocalizedSlug()

// Card component for tree rendering (always available — same package)
const CroutonPagesCard = CroutonPagesCardDirect as Component

// Search state
const searchQuery = ref('')
const searchInputRef = ref<HTMLInputElement | null>(null)

// List filters (Filters button, #4640) — plain ref, resets on each visit
const filters = ref<PageFilters>(defaultPageFilters())
const activeFilterCount = computed(() => countActivePageFilters(filters.value))
const visibilityKeys = ['public', 'members', 'admin', 'scoped', 'hidden'] as const
// Tile groups (#5211): icons as the pages list (Card.vue) + key-round for scoped
const visibilityIcons: Record<typeof visibilityKeys[number], string> = {
  public: 'i-lucide-globe',
  members: 'i-lucide-users',
  admin: 'i-lucide-shield',
  scoped: 'i-lucide-key-round',
  hidden: 'i-lucide-eye-off'
}
const statusKeys = ['draft', 'published'] as const
const statusItems = computed(() => statusKeys.map(key => ({ label: t(`pages.status.${key}`), value: key })))
const visibilityItems = computed(() => visibilityKeys.map(key => ({
  label: t(`pages.visibility.${key}`),
  value: key,
  icon: visibilityIcons[key]
})))
// The groups read/write the boolean records, so page-filters.ts stays as is
const statusSelected = computed<Array<typeof statusKeys[number]>>({
  get: () => statusKeys.filter(k => filters.value.status[k]),
  set: (keys) => { for (const k of statusKeys) filters.value.status[k] = keys.includes(k) }
})
const visibilitySelected = computed<Array<typeof visibilityKeys[number]>>({
  get: () => visibilityKeys.filter(k => filters.value.visibility[k]),
  set: (keys) => { for (const k of visibilityKeys) filters.value.visibility[k] = keys.includes(k) }
})
// Site languages (as Editor.vue); the Language picker only shows with more than one
const siteLocales = computed(() =>
  (locales.value as Array<{ code: string, name?: string }>).map(l => ({ code: l.code, name: l.name }))
)
// 'all' (never ''): Reka's SelectItem throws on an empty value
const languageItems = computed(() => [
  { label: t('pages.sidebar.allLanguages'), value: 'all' },
  ...siteLocales.value.map(l => ({ label: l.name || l.code, value: l.code }))
])

// Ghost page state from shared composable
const { ghost: ghostPage } = useGhostPage()

// Auto-expand parent when ghost page is a child node
const treeDrag = useTreeDrag()
watch(ghostPage, (ghost) => {
  if (ghost?.parentId) {
    treeDrag.setExpanded(ghost.parentId, true)
  }
})

// Fetch pages data
const { items: pages, pending, refresh } = await useCollectionQuery('pagesPages') as any

// Tree mutation for reordering
const { moveNode, reorderSiblings } = useTreeMutation('pagesPages')

// Reorder mode
const reorderMode = useReorderMode()

function toggleReorderMode() {
  if (reorderMode.isActive.value) {
    reorderMode.deactivate()
  } else if (!pending.value && pages.value) {
    reorderMode.activate(pages.value)
  }
}

async function handlePublish() {
  await reorderMode.publish({ move: moveNode, reorder: reorderSiblings })
  await refresh()
}

function handleDiscard() {
  reorderMode.discard()
}

// Build tree structure from flat pages
// When scoped is true, items whose parent is not in the set are treated as roots
const buildTree = (items: any[], parentId: string | null = null, scoped = false): any[] => {
  if (!items) return []
  const ids = scoped ? new Set(items.map((i: any) => i.id)) : null
  const roots = scoped
    ? items.filter((item: any) => !item.parentId || !ids!.has(item.parentId))
    : items.filter((item: any) => item.parentId === parentId)

  return roots
    .sort(comparePageOrder)
    .map((item: any) => ({
      ...item,
      children: buildChildren(items, item.id)
    }))
}

const buildChildren = (items: any[], parentId: string): any[] => {
  return items
    .filter((item: any) => item.parentId === parentId)
    .sort(comparePageOrder)
    .map((item: any) => ({
      ...item,
      children: buildChildren(items, item.id)
    }))
}

// Get localized title for a page
const getLocalizedTitle = (page: any): string => {
  const translations = page.translations as Record<string, { title?: string }> | undefined
  return translations?.[locale.value]?.title
    || translations?.en?.title
    || page.title
    || t('pages.untitled')
}

// Filter pages for the main tree (archived never shows; status per the Filters button)
const filteredPages = computed(() => {
  const source = reorderMode.isActive.value ? reorderMode.localPages.value : pages.value
  if (!source) return []

  let result = source.filter((page: any) => matchesPageFilters(page, filters.value))

  if (searchQuery.value.trim()) {
    const query = searchQuery.value.toLowerCase()
    result = result.filter((page: any) => {
      const title = getLocalizedTitle(page).toLowerCase()
      const slug = getSlugForLocale(page, locale.value).toLowerCase()
      return title.includes(query) || slug.includes(query)
    })
  }

  return result
})

// Archived pages
const archivedPages = computed(() => {
  if (!pages.value) return []
  let archived = pages.value.filter((p: any) => p.status === 'archived')
  if (searchQuery.value.trim()) {
    const query = searchQuery.value.toLowerCase()
    archived = archived.filter((p: any) => {
      const title = getLocalizedTitle(p).toLowerCase()
      const slug = getSlugForLocale(p, locale.value).toLowerCase()
      return title.includes(query) || slug.includes(query)
    })
  }
  return archived
})

// Archived pages as a tree (parents outside the set become roots)
const archivedTree = computed(() => {
  let items = archivedPages.value
  if (ghostPage.value && !reorderMode.isActive.value) {
    const parent = pages.value?.find((p: any) => p.id === ghostPage.value!.parentId)
    if (parent?.status === 'archived') {
      items = [...items, ghostPage.value!]
    }
  }
  if (searchQuery.value.trim()) {
    return items.map((p: any) => ({ ...p, children: [] }))
  }
  return buildTree(items, null, true)
})

// Bottom sections accordion items (only shown when they have content)
const bottomSections = computed(() => {
  if (!archivedPages.value.length) return []
  return [{
    label: t('pages.status.archived'),
    icon: 'i-lucide-archive',
    value: 'archived',
    slot: 'archived' as const,
    _count: archivedPages.value.length
  }]
})

// Tree structure for display
const pageTree = computed(() => {
  let items = filteredPages.value

  // Inject ghost page if active (skip in reorder mode, skip if parent is archived)
  if (ghostPage.value && !reorderMode.isActive.value) {
    const parent = ghostPage.value.parentId
      ? pages.value?.find((p: any) => p.id === ghostPage.value!.parentId)
      : null
    if (!parent || parent.status !== 'archived') {
      items = [...items, ghostPage.value]
    }
  }

  // When searching, show flat list (no hierarchy)
  if (searchQuery.value.trim()) {
    return items.map((page: any) => ({
      ...page,
      children: []
    }))
  }
  return buildTree(items)
})

// Hierarchy config for tree - enable nesting
const hierarchyConfig = {
  enabled: true,
  allowNesting: true,
  parentField: 'parentId',
  orderField: 'order'
}

// Handle page selection from tree
function handleSelect(page: any) {
  emit('update:modelValue', page.id)
  emit('select', page)
}

// Handle drag-drop reorder
async function handleMove(id: string, newParentId: string | null, newOrder: number) {
  // In reorder mode, apply locally without API calls
  if (reorderMode.isActive.value) {
    reorderMode.applyLocalMove(id, newParentId, newOrder)
    return
  }

  try {
    await moveNode(id, newParentId, newOrder)
    // Refresh to get updated tree
    await refresh()
  } catch (error) {
    console.error('Failed to move page:', error)
  }
}

// Handle create button
function handleCreate(parentId?: string | null) {
  emit('update:modelValue', null)
  emit('create', parentId ?? null)
}

// Handle tree add child page
function handleTreeCreate(parentId: string | null) {
  handleCreate(parentId)
}

// Handle tree add sibling page (create below the given page)
function handleTreeCreateSibling(siblingId: string) {
  // Find the sibling page to get its parentId
  const sibling = pages.value?.find((p: any) => p.id === siblingId)
  handleCreate(sibling?.parentId ?? null)
}

// Focus search input (exposed for keyboard shortcuts)
function focusSearch() {
  (searchInputRef.value as any)?.inputRef?.el?.focus()
}

// Expose methods for parent component
defineExpose({
  focusSearch
})
</script>

<template>
  <div class="flex flex-col h-full">
    <!-- Search + Filters button (min-h matches editor header bar) -->
    <div class="flex items-center gap-2 min-h-12 px-4 py-2 border-b border-default bg-elevated/30">
      <UInput
        ref="searchInputRef"
        v-model="searchQuery"
        icon="i-lucide-search"
        :placeholder="t('pages.search') || 'Search pages...'"
        size="sm"
        class="flex-1"
      />
      <CroutonFilterButton
        :active-count="activeFilterCount"
        class="shrink-0"
      >
        <UCheckboxGroup
          v-model="statusSelected"
          :items="statusItems"
          :legend="t('pages.fields.status')"
          variant="card"
          orientation="horizontal"
          indicator="hidden"
          size="sm"
        />
        <UCheckboxGroup
          v-model="visibilitySelected"
          :items="visibilityItems"
          :legend="t('pages.fields.visibility')"
          variant="card"
          orientation="horizontal"
          indicator="hidden"
          size="sm"
        />
        <fieldset
          v-if="siteLocales.length > 1"
          class="flex flex-col gap-2"
        >
          <legend class="text-xs font-medium text-muted mb-1">
            {{ t('pages.sidebar.language') }}
          </legend>
          <USelect
            v-model="filters.language"
            :items="languageItems"
            size="sm"
            :aria-label="t('pages.sidebar.language')"
          />
        </fieldset>
        <template #footer>
          <UButton
            color="neutral"
            variant="ghost"
            size="xs"
            icon="i-lucide-x"
            :label="t('filters.clearAll')"
            :disabled="activeFilterCount === 0"
            block
            @click="filters = defaultPageFilters()"
          />
        </template>
      </CroutonFilterButton>
      <!-- Reorder toggle (#1407): the ACTIVE state is variant-less so the
           theme's defaultVariants reach it; inactive stays quiet ghost. -->
      <UButton
        size="xs"
        :color="reorderMode.isActive.value ? undefined : 'neutral'"
        :variant="reorderMode.isActive.value ? undefined : 'ghost'"
        icon="i-lucide-arrow-up-down"
        :disabled="pending"
        :aria-label="t('pages.sidebar.reorder')"
        :aria-pressed="reorderMode.isActive.value"
        @click="toggleReorderMode"
      />
    </div>

    <!-- Tree/List -->
    <div class="flex-1 overflow-auto px-2">
      <!-- Loading -->
      <div v-if="pending" class="p-3 space-y-2">
        <USkeleton class="h-8 w-full" />
        <USkeleton class="h-8 w-full" />
        <USkeleton class="h-8 w-full" />
      </div>

      <!-- Empty state -->
      <div
        v-else-if="!pageTree.length"
        class="p-6 text-center text-muted"
      >
        <UIcon name="i-lucide-file-text" class="size-8 mb-2 opacity-50" />
        <p class="text-sm">
          {{ searchQuery ? t('pages.sidebar.noResults') : t('pages.empty') }}
        </p>
        <UButton
          v-if="!searchQuery"
          size="sm"
          color="primary"
          variant="soft"
          class="mt-3"
          @click="handleCreate()"
        >
          {{ t('pages.sidebar.createFirst') }}
        </UButton>
      </div>

      <!-- Page tree with drag-drop -->
      <CroutonTreeView
        v-else
        :items="pageTree"
        collection="pagesPages"
        :hierarchy="hierarchyConfig"
        :card-component="CroutonPagesCard"
        label-key="title"
        hide-actions
        show-add-button
        @select="handleSelect"
        @move="handleMove"
        @create="handleTreeCreate"
        @create-sibling="handleTreeCreateSibling"
      />

    </div>

    <!-- Reorder mode floating action bar -->
    <Transition
      enter-active-class="transition-all duration-200 ease-out"
      leave-active-class="transition-all duration-150 ease-in"
      enter-from-class="translate-y-2 opacity-0"
      enter-to-class="translate-y-0 opacity-100"
      leave-from-class="translate-y-0 opacity-100"
      leave-to-class="translate-y-2 opacity-0"
    >
      <div
        v-if="reorderMode.isActive.value && reorderMode.hasChanges.value"
        class="shrink-0 border-t border-default bg-elevated/80 backdrop-blur px-4 py-2 flex items-center gap-2"
      >
        <span class="text-sm text-muted flex-1">
          {{ (t as any)('pages.sidebar.changes', { count: reorderMode.changeCount.value }, reorderMode.changeCount.value) }}
        </span>
        <UButton
          size="xs"
          color="neutral"
          variant="ghost"
          @click="handleDiscard"
        >
          {{ t('pages.sidebar.discard') }}
        </UButton>
        <UButton
          size="xs"
          color="primary"
          :loading="reorderMode.publishing.value"
          @click="handlePublish"
        >
          {{ t('pages.sidebar.publish') }}
        </UButton>
      </div>
    </Transition>

    <!-- Hidden / Archived sections -->
    <UAccordion
      v-if="bottomSections.length"
      type="multiple"
      :items="bottomSections"
      :ui="{
        root: 'border-t border-default shrink-0',
        trigger: 'px-4 py-2 text-sm text-muted hover:text-default',
        content: 'px-2 pb-2',
        leadingIcon: 'size-4',
      }"
    >
      <template #trailing="{ item }">
        <UBadge size="sm" color="neutral" variant="subtle">
          {{ item._count }}
        </UBadge>
      </template>

      <template #archived-body>
        <div class="overflow-auto max-h-64">
          <CroutonTreeView
            :items="archivedTree"
            collection="pagesPages"
            :hierarchy="hierarchyConfig"
            :card-component="CroutonPagesCard"
            label-key="title"
            hide-actions
            show-add-button
            @select="handleSelect"
            @move="handleMove"
            @create="handleTreeCreate"
            @create-sibling="handleTreeCreateSibling"
          />
        </div>
      </template>
    </UAccordion>
  </div>
</template>
