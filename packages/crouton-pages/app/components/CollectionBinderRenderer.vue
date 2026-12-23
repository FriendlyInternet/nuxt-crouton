<script setup lang="ts">
import { collectionForms } from '#build/crouton-collection-forms.mjs'
import { binderItemSegment, binderListSlug, buildBinderBasePath, buildBinderItemPath } from '../utils/page-path'
import { resolveItemSeo } from '../utils/item-seo'
import { binderListParams, binderShowsItem, buildBinderGroups, listOf, type BinderGroup } from '../utils/binder-groups'
/**
 * Collection Binder Renderer
 *
 * Renders a collection binder page. Two modes:
 *
 * 1. **List mode** (no binderItemId in config): Shows all collection items
 *    as a grid of cards with links to the item detail route.
 *
 * 2. **Item detail mode** (binderItemId present): Shows the detail view for
 *    a single item, using its own `{Collection}Detail`, else the visitor
 *    fallback `CroutonPagesItemFallback` (never the admin CroutonDetail, #5452).
 *
 * The binderItemId is injected into page.config by the slug API when a
 * multi-segment URL like /locations/abc123 is resolved.
 */

interface PageRecord {
  id: string
  teamId: string
  title: string
  slug: string
  pageType: string
  config?: Record<string, unknown> | null
  status: string
  visibility: string
  showInNavigation: boolean
  parentId?: string | null
  order: number
}

interface Props {
  page: PageRecord
}

const props = defineProps<Props>()

const route = useRoute()
// useT() rather than raw useI18n(): safe on public/SSR routes where the i18n
// auto-import can be unavailable ("useI18n is not defined").
const { locale } = useT()
const collections = useCollections()
const { getTeamId, teamSlug } = useTeamContext()
const { hideTeamInLinks, hideLocaleInUrl } = useDomainContext()

// Which collection is bound
const collectionName = computed(() => props.page.config?.collection as string | undefined)

// When set, we're in item-detail mode (injected by the slug API for /binder/itemId routes)
const binderItemId = computed(() => props.page.config?.binderItemId as string | undefined)
const isItemView = computed(() => !!binderItemId.value)

// Get collection config
const colConfig = computed(() => {
  if (!collectionName.value) return null
  return collections.getConfig(collectionName.value)
})

const apiPath = computed(() => colConfig.value?.apiPath || null)
const titleField = computed(() => colConfig.value?.display?.title || 'title')
const subtitleField = computed(() => colConfig.value?.display?.subtitle || null)
const imageField = computed(() => colConfig.value?.display?.image || null)
const badgeField = computed(() => colConfig.value?.display?.badge || null)
const teamId = getTeamId()

// Detect public context: not in admin AND page visibility is 'public'
const isPublicContext = computed(() => {
  return !route.path.includes('/admin/') && props.page.visibility === 'public'
})

// Build base path for item links (e.g. /acme/en/locations)
const binderBasePath = computed(() => {
  return buildBinderBasePath({
    hideTeamInUrl: hideTeamInLinks.value,
    hideLocaleInUrl: hideLocaleInUrl.value,
    team: teamSlug?.value,
    locale: locale.value || 'en',
    slug: binderListSlug(props.page)
  })
})

// Item link segment: readable slug for an opted-in collection (the server sets
// `config.slugAddresses` on read), else the id (#5377).
const itemLinkOpts = computed(() => ({
  locale: locale.value || 'en',
  slugAddresses: !!props.page.config?.slugAddresses
}))

// ── LIST MODE ──────────────────────────────────────────────────────────────

const groupByField = computed(() => props.page.config?.groupBy as string || null)

const { data: listResponse, status: listStatus } = await useFetch<any>(() => {
  if (isItemView.value || !apiPath.value) return null as any
  if (isPublicContext.value && teamSlug?.value && collectionName.value) {
    return `/api/public/${teamSlug.value}/${collectionName.value}`
  }
  if (!teamId) return null as any
  return `/api/teams/${teamId}/${apiPath.value}`
}, {
  query: computed(() => binderListParams(props.page.config)),
  watch: [isItemView, apiPath]
})

// Only the items this binder's filter shows (#4426). In the computed, not in
// useFetch's transform: two binders over one collection share a request key.
const listItems = computed<Record<string, any>[]>(() =>
  listOf(listResponse.value).filter(item => binderShowsItem(props.page.config, item))
)

// ── GROUPBY SUPPORT ──────────────────────────────────────────────────────

// Resolve the referenced collection for groupBy (e.g. "category" → collection config for categories)
const groupByRefCollection = computed(() => {
  if (!groupByField.value || !collectionName.value) return null
  const config = colConfig.value
  if (!config?.references) return null
  return config.references[groupByField.value] || null
})

// Fetch group reference records when groupBy is active
const groupByRefApiPath = computed(() => {
  if (!groupByRefCollection.value) return null
  const refConfig = collections.getConfig(groupByRefCollection.value)
  return refConfig?.apiPath || null
})

const { data: groupRefData } = await useFetch<any>(() => {
  if (!groupByRefApiPath.value) return null as any
  if (isPublicContext.value && teamSlug?.value && groupByRefCollection.value) {
    return `/api/public/${teamSlug.value}/${groupByRefCollection.value}`
  }
  if (!teamId) return null as any
  return `/api/teams/${teamId}/${groupByRefApiPath.value}`
}, {
  watch: [groupByRefApiPath]
})

// Group items by the groupBy field value; headings are the referenced item's title in
// the page language, ordered by its `order` (#4449, app/utils/binder-groups.ts)
const groupedItems = computed<BinderGroup[]>(() => buildBinderGroups({
  items: listItems.value,
  groupBy: groupByField.value,
  refList: groupRefData.value,
  locale: locale.value
}))

const hasGroups = computed(() => groupByField.value && groupedItems.value.length > 0)

// ── ITEM DETAIL MODE ───────────────────────────────────────────────────────

const { data: detailItem, status: detailStatus, refresh: refreshDetail } = await useFetch<Record<string, any> | null>(() => {
  if (!isItemView.value || !apiPath.value || !binderItemId.value) return null as any
  if (isPublicContext.value && teamSlug?.value && collectionName.value) {
    return `/api/public/${teamSlug.value}/${collectionName.value}/${binderItemId.value}`
  }
  if (!teamId) return null as any
  return `/api/teams/${teamId}/${apiPath.value}?ids=${binderItemId.value}`
}, {
  transform: (response: any) => {
    // Public endpoint returns { data: item }, authenticated returns array or { items: [...] }
    if (response?.data && !Array.isArray(response.data)) return response.data
    const items = response?.data || response?.items || response
    if (Array.isArray(items)) return items[0] || null
    return items
  },
  watch: [isItemView, binderItemId, apiPath]
})

// Resolve detail component: {CollectionName}Detail, else CroutonPagesItemFallback
const detailComponent = computed(() => {
  if (!collectionName.value) return null
  const config = colConfig.value
  if (!config) return null

  const detailName = canonicalDetailName(collectionName.value)
  // Per-collection detail only (app beats layer). Never the admin CroutonDetail:
  // visitors get the plain CroutonPagesItemFallback instead (#5452).
  return collectionForms[detailName] ?? null
})

const isLoading = computed(() => {
  // A reload after a save keeps the item on screen (#4409): spinner only with no item yet
  if (isItemView.value) return detailStatus.value === 'pending' && !detailItem.value
  return listStatus.value === 'pending'
})

// An item this binder's filter does not show is treated like a missing one (#4426):
// the server cannot check a non-public binder over a collection outside its query list.
// A failed load (the public item route answers 404, e.g. after unpublishing) too (#4409).
const isOrphaned = computed(() =>
  isItemView.value && (detailStatus.value === 'error' || (detailStatus.value === 'success'
    && (!detailItem.value || !binderShowsItem(props.page.config, detailItem.value))))
)

// After the record form saves this item (#4409): reload it by id (PublicPage's own
// refresh would ask for the old address), then follow a changed address. Not
// awaited — the form's save awaits this hook, so an error here would read as a
// failed save.
if (isItemView.value) {
  useMutationListener((e) => {
    if (e.operation !== 'update' || e.collection !== collectionName.value) return
    if (String(e.itemId) !== String(binderItemId.value)) return
    const before = detailItem.value ? binderItemSegment(detailItem.value, itemLinkOpts.value) : null
    void refreshDetail().then(() => {
      if (isOrphaned.value || !detailItem.value) return
      const after = binderItemSegment(detailItem.value, itemLinkOpts.value)
      if (before && after !== before) {
        return navigateTo(buildBinderItemPath(binderBasePath.value, detailItem.value, itemLinkOpts.value), { replace: true })
      }
    }).catch((err) => {
      console.error('[crouton-pages] reloading the item after save failed', err)
    })
  })
}
// The item as drawn: never a hidden one, so its fields never reach the page or the head
const shownItem = computed(() => isOrphaned.value ? null : detailItem.value)
const { t, tContent } = useT()

// Item route owns the head (#4421): PublicPage skips title/description/og/
// twitter when binderItemId is set. binderItemId is fixed per page instance.
if (isItemView.value) {
  const display = collectionName.value ? useDisplayConfig(collectionName.value) : {}
  const itemSeo = computed(() =>
    shownItem.value ? resolveItemSeo(shownItem.value, display, tContent) : null
  )
  const seoTitle = computed(() => itemSeo.value?.title || props.page.title)
  const seoDescription = () => itemSeo.value?.description || undefined
  useHead({ title: seoTitle })
  useSeoMeta({
    description: seoDescription,
    ogTitle: seoTitle,
    ogDescription: seoDescription,
    twitterTitle: seoTitle,
    twitterDescription: seoDescription
  })
}
</script>

<template>
  <div class="collection-binder-renderer">
    <!-- No collection configured -->
    <div v-if="!collectionName" class="p-8 text-center">
      <UIcon name="i-lucide-layers" class="size-12 text-muted mb-4 mx-auto block" />
      <h2 class="text-lg font-semibold mb-2">{{ t('pages.collection.noCollectionBound') }}</h2>
      <p class="text-muted text-sm">
        {{ t('pages.collection.noCollectionBoundDescription') }}
      </p>
    </div>

    <!-- Loading -->
    <div v-else-if="isLoading" class="flex items-center justify-center py-16">
      <UIcon name="i-lucide-loader-2" class="size-8 animate-spin text-muted" />
    </div>

    <!-- ── ITEM DETAIL MODE ── -->
    <template v-else-if="isItemView">
      <!-- Orphaned reference -->
      <div v-if="isOrphaned" class="p-8 text-center">
        <UIcon name="i-lucide-unlink" class="size-12 text-warning mb-4 mx-auto block" />
        <h2 class="text-lg font-semibold mb-2">{{ t('pages.collection.itemUnavailable') }}</h2>
        <p class="text-muted text-sm">
          {{ t('pages.collection.itemUnavailableDescription') }}
        </p>
        <UButton :to="binderBasePath" variant="soft" class="mt-4">
          <UIcon name="i-lucide-arrow-left" class="mr-2" />
          {{ t('pages.collection.backToList') }}
        </UButton>
      </div>

      <!-- Render item with its detail component -->
      <component
        v-else-if="shownItem && detailComponent"
        :is="detailComponent"
        :item="shownItem"
        :collection="collectionName"
        :page="page"
      />

      <!-- No {Collection}Detail — plain visitor view with a back link (#5452) -->
      <CroutonPagesItemFallback
        v-else-if="shownItem"
        :item="shownItem"
        :collection="collectionName"
        :back-to="binderBasePath"
      />
    </template>

    <!-- ── LIST MODE ── -->
    <template v-else>
      <div class="max-w-6xl mx-auto py-8 px-4">
        <h1 class="text-3xl font-bold mb-8">{{ page.title }}</h1>

        <!-- Empty state -->
        <div v-if="listItems.length === 0" class="text-center py-16">
          <UIcon name="i-lucide-inbox" class="size-12 text-muted mb-4 mx-auto block" />
          <p class="text-muted">{{ t('pages.collection.noItems') }}</p>
        </div>

        <!-- Grouped item grid -->
        <template v-else-if="hasGroups">
          <div v-for="group in groupedItems" :key="group.key" class="mb-10 last:mb-0">
            <h2 class="text-2xl font-bold mb-5">{{ group.label }}</h2>
            <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-6">
              <NuxtLink
                v-for="item in group.items"
                :key="item.id"
                :to="buildBinderItemPath(binderBasePath, item, itemLinkOpts)"
                class="group block rounded-xl border border-default bg-background hover:bg-elevated transition-colors overflow-hidden"
              >
                <div
                  v-if="imageField && item[imageField]"
                  class="aspect-[16/9] overflow-hidden bg-muted"
                >
                  <img
                    :src="item[imageField]"
                    class="w-full h-full object-cover group-hover:scale-105 transition-transform duration-300"
                    alt=""
                  />
                </div>
                <div class="p-4">
                  <UBadge v-if="badgeField && item[badgeField]" variant="subtle" size="xs" class="mb-2">
                    {{ item[badgeField] }}
                  </UBadge>
                  <h3 class="font-semibold text-default group-hover:text-primary transition-colors">
                    {{ tContent(item, titleField) || t('pages.untitled') }}
                  </h3>
                  <p v-if="subtitleField" class="text-sm text-muted mt-1 line-clamp-2">
                    {{ tContent(item, subtitleField) }}
                  </p>
                </div>
              </NuxtLink>
            </div>
          </div>
        </template>

        <!-- Ungrouped item grid -->
        <div v-else class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-6">
          <NuxtLink
            v-for="item in listItems"
            :key="item.id"
            :to="buildBinderItemPath(binderBasePath, item, itemLinkOpts)"
            class="group block rounded-xl border border-default bg-background hover:bg-elevated transition-colors overflow-hidden"
          >
            <!-- Image -->
            <div
              v-if="imageField && item[imageField]"
              class="aspect-[16/9] overflow-hidden bg-muted"
            >
              <img
                :src="item[imageField]"
                class="w-full h-full object-cover group-hover:scale-105 transition-transform duration-300"
                alt=""
              />
            </div>

            <div class="p-4">
              <!-- Badge -->
              <UBadge
                v-if="badgeField && item[badgeField]"
                variant="subtle"
                size="xs"
                class="mb-2"
              >
                {{ item[badgeField] }}
              </UBadge>

              <!-- Title -->
              <h2 class="font-semibold text-default group-hover:text-primary transition-colors">
                {{ tContent(item, titleField) || t('pages.untitled') }}
              </h2>

              <!-- Subtitle -->
              <p v-if="subtitleField" class="text-sm text-muted mt-1 line-clamp-2">
                {{ tContent(item, subtitleField) }}
              </p>
            </div>
          </NuxtLink>
        </div>
      </div>
    </template>
  </div>
</template>
