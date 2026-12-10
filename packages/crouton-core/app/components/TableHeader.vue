<template>
  <!-- Inside a CollectionViewer this renders nothing: the viewer's CroutonPageHeader owns the title and buttons (#4749) -->
  <div>
    <!--
      Below `sm` the navbar is hidden. Standalone lists get a compact title +
      "+" row here instead (#4636). Inside a CroutonTabsPanel the bar already
      names the page, so the row keeps only "+" (#4677).
    -->
    <div
      v-if="showPhoneRow"
      class="flex sm:hidden items-center gap-2 px-4 py-3"
      :class="phoneRowJustify"
    >
      <h2
        v-if="showTitle"
        class="text-lg font-semibold truncate min-w-0"
      >
        {{ phoneTitle }}
      </h2>
      <!-- extraButtons show here too, so a list's own "+" isn't lost on a phone (#4641) -->
      <div class="flex items-center gap-2 shrink-0">
        <slot name="extraButtons" />
        <UButton
          v-if="createButton"
          icon="i-lucide-plus"
          color="primary"
          size="sm"
          :variant="getVariant('solid')"
          :aria-label="t('common.create')"
          @click="handleCreate"
        />
      </div>
    </div>
    <div
      v-if="showNavbar"
      class="hidden sm:block"
    >
      <!-- Inside a CroutonTabsPanel the bar above already has the ☰ (#4636) -->
      <UDashboardNavbar
        :title="navbarTitle"
        :toggle="!inTabsPanel"
      >
        <template #left>
          <!-- Inside a CroutonTabsPanel the bar above already names the page (#4677) -->
          <h2 v-if="showTitle">
            {{ title }}
          </h2>
        </template>
        <template #right>
          <slot name="extraButtons" />

          <CroutonImportButton
            v-if="showImport"
            :collection="collection"
            @import-complete="$emit('import-complete')"
          />

          <CroutonExportButton
            v-if="showExport"
            :collection="collection"
            :rows="rows"
          />

          <UButton
            v-if="createButton"
            color="primary"
            size="md"
            :variant="getVariant('solid')"
            @click="handleCreate"
          >
            <span>{{ t('common.create') }} <span class="hidden md:inline">{{ collectionWithCapitalSingular(collection) }}</span></span>
          </UButton>
        </template>
      </UDashboardNavbar>
    </div>
  </div>
</template>

<script setup lang="ts">
// fallow-ignore-file unprovided-inject -- false positive: CROUTON_VIEWER_HEADER_KEY is provided by CollectionViewer.vue, CROUTON_TABS_PANEL_KEY by TabsPanel.vue (cross-file provides; next-line ignores don't match because fallow numbers SFC inject lines from the script block)
import { computed, inject } from 'vue'
import { CROUTON_ITEM_ACTION_KEY, CROUTON_TABS_PANEL_KEY, CROUTON_VIEWER_HEADER_KEY } from '../types/table'

const { t } = useT()
const itemAction = inject(CROUTON_ITEM_ACTION_KEY, undefined)
const inViewer = inject(CROUTON_VIEWER_HEADER_KEY, false)
const inTabsPanel = inject(CROUTON_TABS_PANEL_KEY, false)
const { open } = useCrouton()
const { getConfig } = useCollections()
const { collectionWithCapitalSingular } = useFormatCollections()

const props = withDefaults(defineProps<{
  title?: string
  collection?: string
  createButton?: boolean
  exportButton?: boolean
  importButton?: boolean
  rows?: any[]
}>(), {
  title: '',
  collection: '',
  createButton: false,
  exportButton: true,
  importButton: true,
  rows: () => []
})

// Inside a CroutonTabsPanel the bar above already names the page (#4677)
const showTitle = computed(() => !inTabsPanel)
// Phone row: hidden inside a viewer, and inside a tabs panel when there's no "+"
const showPhoneRow = computed(() => !inViewer && (showTitle.value || props.createButton))
const phoneRowJustify = computed(() => showTitle.value ? 'justify-between' : 'justify-end')
const phoneTitle = computed(() => props.title || props.collection)
// The sm+ navbar: none inside a viewer (#4749)
const showNavbar = !inViewer
const navbarTitle = computed(() => props.collection || t('table.data'))
const showImport = computed(() => props.importButton && !!props.collection)
const showExport = computed(() => props.exportButton && !!props.rows?.length)

// Theme variant support
const getVariant = (base: string) => {
  try {
    // @ts-ignore useThemeSwitcher only exists when the crouton-themes layer is extended
    const switcher = useThemeSwitcher?.()
    return switcher?.getVariant?.(base) ?? base
  } catch {
    return base
  }
}

const handleCreate = () => {
  if (itemAction) {
    itemAction('create')
  } else {
    const container = getConfig(props.collection)?.container ?? 'slideover'
    open('create', props.collection, [], container)
  }
}
</script>
