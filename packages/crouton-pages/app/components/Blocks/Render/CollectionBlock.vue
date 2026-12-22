<script setup lang="ts">
/**
 * Collection Block Public Renderer
 *
 * Renders an embedded collection in read-only mode using CroutonCollection.
 * Uses stateless mode to provide clean public view without admin actions.
 * Supports table, list, grid, and cards layouts.
 *
 * Visitors (#5473): on a public page the block reads the collection's public
 * list (the one its binder reads) and cuts it to its page size; every item links
 * to its page in the collection's first binder (lowest menu order). No binder →
 * visitors see nothing; admin views keep the members' query and show a hint.
 *
 * NOTE (#5517): This block has an async setup (it awaits the page list, then
 * loads the public list with `useFetch`) so its items are in the server HTML.
 * Every place it is drawn sits under Nuxt's root `<Suspense>`, where an async
 * block also renders when it mounts later (editor preview, audience-gated
 * blocks). Don't draw it in a separate Vue tree with no `<Suspense>`, such as a
 * TipTap node view (`CollectionBlockView.vue` is the editor's node view and
 * does not render this file).
 */
import { provide } from 'vue'
import type { CollectionBlockAttrs } from '../../../types/blocks'
import CollectionBlockCard from './CollectionBlockCard.vue'
import {
  COLLECTION_BLOCK_HREF_KEY,
  collectionBlockItemHref,
  collectionBlockPublicUrl,
  collectionBlockRows,
  collectionBlockSource,
  pickCollectionBinder
} from '../../../utils/collection-block'
import { isAdminView } from '../../../utils/block-display'

interface Props {
  attrs: CollectionBlockAttrs
}

const props = defineProps<Props>()
const { t } = useT()
const route = useRoute()
const { teamId } = useTeamContext()

// Get collection config to verify it exists
const { getConfig } = useCollections()
const collectionConfig = computed(() => {
  if (!props.attrs.collection) return null
  return getConfig(props.attrs.collection)
})

// Parse pageSize to number (it comes as string from select)
const pageSize = computed(() => {
  const size = props.attrs.pageSize
  if (typeof size === 'number') return size
  if (typeof size === 'string') return parseInt(size, 10)
  return 10
})

// Map layout value
const layout = computed(() => props.attrs.layout || 'table')

// The team's pages (same list the menu reads) → the collection's binder and its address
const pageLink = usePageLink()
// Wait for the page list so the binder (and the item links) are known on the server
await pageLink.ready
const isPublic = computed(() => !isAdminView(route.path))
const binder = computed(() => pickCollectionBinder(pageLink.pages.value as any[], props.attrs.collection))
const source = computed(() => collectionBlockSource({ isPublic: isPublic.value, hasBinder: !!binder.value }))
const team = computed(() => {
  const param = route.params.team
  return (typeof param === 'string' && param) ? param : teamId.value
})

// Per item: the first binder (by menu order) whose filter shows it (#4426)
const hrefFor = (item: Record<string, unknown>) => {
  const itemBinder = pickCollectionBinder(pageLink.pages.value as any[], props.attrs.collection, item)
  return collectionBlockItemHref(itemBinder ? pageLink.resolve(itemBinder.id) : undefined, itemBinder, item, pageLink.locale.value)
}
provide(COLLECTION_BLOCK_HREF_KEY, hrefFor)

// Public pages: the public list, loaded in setup so it runs on the server and the
// browser reuses the result. Skipped with `enabled` (a null URL would still send).
// The key carries the page size, since the rows are cut to it in `transform`.
const { data: publicRows, pending: publicPending, error: publicError } = await useFetch<any[]>(
  () => (team.value && props.attrs.collection) ? collectionBlockPublicUrl(team.value, props.attrs.collection) : '',
  {
    key: () => `crouton-pages-collection-block:${team.value}:${props.attrs.collection}:${pageSize.value}`,
    enabled: () => source.value === 'public' && !!team.value && !!props.attrs.collection,
    transform: (res: unknown) => collectionBlockRows(res, pageSize.value),
    default: () => []
  }
)
watch(publicError, (e) => {
  if (e) console.error('[CollectionBlock] Failed to fetch collection:', e)
}, { immediate: true })

// Admin views: the members' query — fetches when collection name or source changes
const items = ref<any[]>([])
const pending = ref(false)
const fetchError = ref<any>(null)

let stopTeamSync: (() => void) | undefined

watch(
  [() => props.attrs.collection, source, pageSize],
  async ([collectionName, src]) => {
    stopTeamSync?.()
    stopTeamSync = undefined

    if (!collectionName || src === 'none') {
      items.value = []
      pending.value = false
      return
    }
    // The public list is loaded by useFetch above
    if (src === 'public') {
      items.value = []
      pending.value = false
      return
    }

    pending.value = true
    fetchError.value = null

    try {
      const result = await useCollectionQuery(collectionName, {
        query: computed(() => ({
          pageSize: pageSize.value,
          sortBy: 'createdAt',
          sortDirection: 'desc'
        }))
      })
      items.value = result.items.value || []

      // Keep items in sync with future reactive updates from the query
      stopTeamSync = watch(result.items, (newItems) => {
        items.value = newItems || []
      })
    } catch (e) {
      console.error('[CollectionBlock] Failed to fetch collection:', e)
      fetchError.value = e
      items.value = []
    } finally {
      pending.value = false
    }
  },
  { immediate: true }
)

// The rows shown: the public list on public pages, the members' query in admin views
const rows = computed<any[]>(() => source.value === 'public' ? (publicRows.value || []) : items.value)

// The column a table row links from
const titleField = computed(() => collectionConfig.value?.display?.title || 'title')

// Generate basic columns from data (if available) for table layout
// This provides a fallback when no explicit columns are configured
const autoColumns = computed(() => {
  if (!rows.value?.length) return []

  const firstItem = rows.value[0]
  const skipFields = ['id', 'teamId', 'createdAt', 'updatedAt', 'createdBy', 'updatedBy']
  const keys = Object.keys(firstItem)
    .filter(key => !skipFields.includes(key) && !key.endsWith('User'))
  // Title first, so the linked cell is always shown
  const ordered = keys.includes(titleField.value)
    ? [titleField.value, ...keys.filter(key => key !== titleField.value)]
    : keys

  return ordered
    .slice(0, 5) // Limit to first 5 fields for cleaner display
    .map(key => ({
      accessorKey: key,
      header: key.charAt(0).toUpperCase() + key.slice(1).replace(/([A-Z])/g, ' $1')
    }))
})

// Visitors see nothing when the collection has no binder (no list, no error box)
const hidden = computed(() => source.value === 'none' && !pageLink.isLoading.value)
// Admin views: say why visitors won't see this block
const showBinderHint = computed(() =>
  !isPublic.value && !!props.attrs.collection && !!collectionConfig.value
  && !pageLink.isLoading.value && !binder.value
)
const isLoading = computed(() =>
  (source.value === 'public' ? publicPending.value : pending.value)
  || (isPublic.value && pageLink.isLoading.value)
)

// The one box shown instead of the list: no collection, unknown collection, or loading
const notice = computed(() => {
  if (!props.attrs.collection) {
    return { icon: 'i-lucide-alert-circle', class: 'text-muted bg-gray-50 dark:bg-gray-800/50 rounded-lg', text: t('pages.blocks.collection.noCollectionSelected') }
  }
  if (!collectionConfig.value) {
    return { icon: 'i-lucide-alert-triangle', class: 'text-warning bg-warning/10 rounded-lg', text: t('pages.blockRender.collectionNotFound', { name: props.attrs.collection }) }
  }
  if (isLoading.value) {
    return { icon: 'i-lucide-loader-2', iconClass: 'animate-spin', class: 'text-muted', text: t('pages.blockRender.loading') }
  }
  return null
})

// Table title cell: a link when the item has a page, plain text otherwise
const NuxtLinkComponent = resolveComponent('NuxtLink')
const titleCell = (row: Record<string, unknown>) => {
  const to = hrefFor(row)
  return to
    ? { is: NuxtLinkComponent, to, class: 'text-primary hover:underline' }
    : { is: 'span' }
}
</script>

<template>
  <div
    v-if="!hidden"
    class="collection-block"
  >
    <!-- Title if set -->
    <h2
      v-if="attrs.title"
      class="text-2xl font-bold mb-4"
    >
      {{ attrs.title }}
    </h2>

    <!-- No collection / collection not found / loading -->
    <div
      v-if="notice"
      class="p-8 text-center"
      :class="notice.class"
    >
      <UIcon :name="notice.icon" class="size-8 mb-2 mx-auto" :class="notice.iconClass" />
      <p>{{ notice.text }}</p>
    </div>

    <!-- Render collection in stateless/read-only mode -->
    <template v-else>
      <UAlert
        v-if="showBinderHint"
        color="neutral"
        variant="subtle"
        icon="i-lucide-info"
        :description="t('pages.blockRender.collectionNeedsBinder')"
        class="mb-4"
      />
      <CroutonCollection
        :collection="attrs.collection"
        :layout="layout"
        :columns="autoColumns"
        :rows="rows"
        :stateless="true"
        :card-component="CollectionBlockCard"
        :hide-default-columns="{
          select: true,
          actions: true,
          createdAt: true,
          updatedAt: true,
          createdBy: true,
          updatedBy: true
        }"
        class="collection-block-content"
      >
        <template #[`${titleField}-cell`]="{ row }">
          <component v-bind="titleCell(row.original)">
            {{ row.original[titleField] }}
          </component>
        </template>
      </CroutonCollection>
    </template>
  </div>
</template>

<style scoped>
.collection-block-content :deep(.crouton-collection) {
  /* Remove any admin-specific styling */
}
</style>
