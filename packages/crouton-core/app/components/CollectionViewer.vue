<template>
  <!-- crouton-viewer / data-crouton-sticky-top / crouton-viewer-scroller: hooks for phone page scrolling (admin-doc-scroll.css, #4594) -->
  <div class="crouton-viewer flex flex-col h-full min-h-0">
    <!-- The one page bar (#4749): title, layout switch, import, create. The list's TableHeader draws nothing here. -->
    <CroutonPageHeader
      :title="collectionLabel(collectionName)"
      :actions="headerActions"
      class="shrink-0"
    >
      <template
        v-if="$slots.leading"
        #leading
      >
        <slot name="leading" />
      </template>
      <template #controls>
        <!-- Layout Switcher: inline icon group on desktop -->
        <div class="hidden sm:flex items-center gap-1 p-1 bg-muted rounded-lg shrink-0 overflow-x-auto">
          <UButton
            v-for="layoutOption in layoutOptions"
            :key="layoutOption.value"
            :icon="layoutOption.icon"
            :color="displayedLayout === layoutOption.value ? 'primary' : 'neutral'"
            :variant="displayedLayout === layoutOption.value ? 'solid' : 'ghost'"
            size="sm"
            :aria-label="t(`collection.layouts.${layoutOption.value}`)"
            :aria-pressed="displayedLayout === layoutOption.value"
            @click="selectLayout(layoutOption.value)"
          />
        </div>

        <!-- Phone: the layout switcher collapses to a menu button (#691) -->
        <div class="flex sm:hidden items-center shrink-0">
          <UDropdownMenu
            :items="switcherMenuItems"
            :content="{ align: 'end' }"
          >
            <UButton
              :icon="currentLayoutIcon"
              color="neutral"
              variant="outline"
              size="sm"
              trailing-icon="i-lucide-chevron-down"
              :aria-label="t('collection.changeLayout')"
            />
          </UDropdownMenu>
        </div>

        <!-- Import keeps its CSV/JSON dropdown; icon-only below sm, but screen readers always read the word -->
        <CroutonImportButton
          :collection="collectionName"
          color="neutral"
          variant="ghost"
          size="sm"
        >
          <template #default>
            <span class="sr-only sm:not-sr-only">{{ t('common.import') }}</span>
          </template>
        </CroutonImportButton>
      </template>
    </CroutonPageHeader>

    <!-- Content area - fills remaining space -->
    <div class="flex-1 min-h-0 flex">
      <!-- Left: collection layout (shrinks when inline editor is open) -->
      <!-- end space for the floating user pill — only on the collection this viewer shows, never on embedded collections (#4571) -->
      <div
        :class="showInlineEditor ? 'w-2/5 border-r border-default' : 'w-full'"
        class="crouton-viewer-scroller transition-all duration-200 min-h-0 overflow-auto [&>.crouton-collection>[data-slot=root]>[data-slot=body]]:pb-[var(--crouton-pill-space,0px)] [&>.crouton-collection>div:not([data-slot])]:pb-[var(--crouton-pill-space,0px)]"
      >
        <!-- Workspace layout: render CroutonWorkspace directly -->
        <CroutonWorkspace
          v-if="currentLayout === 'workspace'"
          :collection="collectionName"
          class="h-full"
        />

        <!-- Async generated List component — boundaried by Suspense so the
             skeleton holds until its data resolves, then reveals at once.
             effectiveLayout gives the component cards-on-mobile (#690) while
             honoring an explicit pick (#1169); the skeleton takes the
             plain-string displayedLayout so it matches what will render. -->
        <Suspense v-else-if="listComponent">
          <component
            :is="listComponent"
            :layout="effectiveLayout"
            class="h-full"
          />
          <template #fallback>
            <CroutonCollectionSkeleton :layout="displayedLayout" />
          </template>
        </Suspense>

        <div
          v-else
          class="text-gray-500"
        >
          {{ t('collection.componentNotFound', { collection: collectionName }) }}
        </div>
      </div>

      <!-- Right: inline editor panel -->
      <div v-if="showInlineEditor" class="flex-1 min-h-0 overflow-auto">
        <CroutonWorkspaceEditor
          :key="inlineSessionKey"
          :collection="collectionName"
          :item-id="inlineItemId"
          @save="handleInlineSave"
          @delete="handleInlineDelete"
          @cancel="handleInlineCancel"
        />
      </div>

      <!-- Empty state when inline mode is active but no item selected -->
      <div
        v-else-if="isInlineMode"
        class="flex-1 flex items-center justify-center text-muted"
      >
        <div class="text-center">
          <UIcon name="i-lucide-mouse-pointer-click" class="size-12 mb-3 opacity-30" />
          <p class="text-sm">{{ t('collection.selectItem') }}</p>
          <p class="text-xs text-muted mt-1">
            {{ t('collection.orPressN') || 'or press N to create new' }}
          </p>
        </div>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { useBreakpoints, breakpointsTailwind } from '@vueuse/core'
import { collectionForms } from '#build/crouton-collection-forms.mjs'
import type { CroutonItemAction, PageHeaderAction } from '../types/table'
import { CROUTON_VIEWER_EMPTY_KEY, CROUTON_VIEWER_HEADER_KEY } from '../types/table'

interface Props {
  collectionName: string
  defaultLayout?: 'table' | 'list' | 'grid' | 'cards' | 'tree' | 'kanban' | 'workspace'
  /** Own "nothing here yet" text for this collection's list (table/list/grid/cards) — #5310 */
  emptyText?: string
}

const props = withDefaults(defineProps<Props>(), {
  defaultLayout: 'table'
})

const { t } = useT()
const currentLayout = ref(props.defaultLayout)

// Use composable for formatting
const { toPascalCase } = useFormatCollections()
const { collectionLabel } = useCollectionLabel()

// Get collection config to check hierarchy support and container type
const { getConfig } = useCollections()
const collectionConfig = computed(() => getConfig(props.collectionName))

// Resolve container type from config
const container = computed(() =>
  collectionConfig.value?.container ?? 'slideover'
)
const isInlineMode = computed(() => container.value === 'inline')

// Which record is open + where (#2598) — the shared selection, so layout blocks
// reuse this logic rather than a copy. In inline mode this viewer's own editor
// panel is "on screen", so rows open beside the list; otherwise in an overlay.
// The route page can swap collections without remounting, so follow the prop.
const selections = provideCollectionSelections()
const selection = computed(() => selections.get(props.collectionName))
watchEffect((onCleanup) => {
  if (isInlineMode.value) onCleanup(selection.value.attachEditor())
})
const inlineItemId = computed(() => selection.value.itemId.value)
const inlineSessionKey = computed(() => selection.value.sessionKey.value)
const showInlineEditor = computed(() =>
  isInlineMode.value && (selection.value.mode.value === 'create' || (selection.value.mode.value === 'edit' && !!inlineItemId.value))
)

provideSelectionItemActions(() => props.collectionName, selections)
// The viewer's bar owns title + actions, so TableHeader draws nothing (#4636, #4749)
provide(CROUTON_VIEWER_HEADER_KEY, true)
// The generated List sits between us and CroutonCollection, so the empty text goes down by provide (#5310)
provide(CROUTON_VIEWER_EMPTY_KEY, computed(() => ({ collection: props.collectionName, text: props.emptyText })))
const handleItemAction: CroutonItemAction = (action, ids, initialData) => selection.value.act(action, ids, initialData)

const headerActions = computed<PageHeaderAction[]>(() => [
  { label: t('common.create'), icon: 'i-lucide-plus', color: 'primary', onClick: () => handleItemAction('create') }
])

const handleInlineSave = (item: any) => selection.value.saved(item)
const handleInlineDelete = () => selection.value.deleted()
const handleInlineCancel = () => selection.value.cancelled()

// All available layout options
const allLayoutOptions = [
  { value: 'table' as const, icon: 'i-lucide-table' },
  { value: 'list' as const, icon: 'i-lucide-list' },
  { value: 'grid' as const, icon: 'i-lucide-grid-3x3' },
  { value: 'cards' as const, icon: 'i-lucide-layout-grid' },
  { value: 'tree' as const, icon: 'i-lucide-git-branch' },
  { value: 'kanban' as const, icon: 'i-lucide-columns-3' },
  { value: 'workspace' as const, icon: 'i-lucide-panel-left' }
]

// Filter layout options - show tree if hierarchy OR sortable is enabled
// Kanban is always available as it auto-detects groupable fields
const layoutOptions = computed(() => {
  const config = collectionConfig.value
  const supportsTree = config?.hierarchy?.enabled || config?.sortable?.enabled

  let options = allLayoutOptions

  // Hide tree if not supported
  if (!supportsTree) {
    options = options.filter(o => o.value !== 'tree')
  }

  return options
})

// On mobile the default table scrolls sideways and feels broken, so the
// un-chosen default falls back to the card/list layout below `sm` (#690).
// An EXPLICIT pick from the switcher is honored at any width — selecting
// Table on a phone renders the real (sideways-scrolling) table (#1169).
const userChose = ref(false)
const breakpoints = useBreakpoints(breakpointsTailwind)
const isMobile = breakpoints.smaller('sm')

const effectiveLayout = computed(() =>
  !userChose.value && currentLayout.value === 'table'
    ? { base: 'list' as const, sm: 'table' as const }
    : currentLayout.value
)

// What's actually rendered right now — drives the switcher's active state,
// the mobile menu icon, and the skeleton, so the switcher never claims a
// layout it isn't showing (#1169).
const displayedLayout = computed(() =>
  !userChose.value && currentLayout.value === 'table' && isMobile.value
    ? 'list' as const
    : currentLayout.value
)

function selectLayout(value: typeof allLayoutOptions[number]['value']) {
  currentLayout.value = value
  userChose.value = true
}

// Icon for the displayed layout, shown on the mobile switcher menu button
const currentLayoutIcon = computed(() =>
  allLayoutOptions.find(o => o.value === displayedLayout.value)?.icon
    ?? 'i-lucide-table'
)

// Mobile switcher: same options as the desktop group, as a dropdown menu
const switcherMenuItems = computed(() =>
  layoutOptions.value.map(o => ({
    label: t(`collection.layouts.${o.value}`),
    icon: o.icon,
    onSelect: () => selectLayout(o.value)
  }))
)

// Convert collection name to component name
// e.g., translationsUi -> TranslationsUiList
// e.g., teamTranslations -> TeamTranslationsList
// e.g., posProducts -> PosProductsList
const componentName = computed(() => {
  if (!props.collectionName) return null
  return `${toPascalCase(props.collectionName)}List`
})

// Nuxt's resolved winner (app beats layer) from the build-time map
const listComponent = computed(() => {
  if (!componentName.value) return null
  return collectionForms[componentName.value] ?? null
})
</script>
