<template>
  <div>
    <!--
      Below `sm` the navbar is hidden. Inside a CollectionViewer that's all: the
      viewer shows its own title + icon actions (#691). Standalone lists get a
      compact title + "+" row here instead (#4636).
    -->
    <div
      v-if="!inViewer"
      class="flex sm:hidden items-center justify-between gap-2 px-4 py-3"
    >
      <h2 class="text-lg font-semibold truncate min-w-0">
        {{ title || collection }}
      </h2>
      <!-- extraButtons show here too, so a list's own "+" isn't lost on a phone (#4641) -->
      <div
        v-if="$slots.extraButtons || createButton"
        class="flex items-center gap-2 shrink-0"
      >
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
    <div class="hidden sm:block">
      <!-- Inside a CroutonTabsPanel the tab bar already has the ☰ (#4636) -->
      <UDashboardNavbar
        :title="collection || t('table.data')"
        :toggle="!inTabsPanel"
      >
        <template #left>
          <h2>
            {{ title }}
          </h2>
        </template>
        <template #right>
          <slot name="extraButtons" />

          <CroutonImportButton
            v-if="importButton && collection"
            :collection="collection"
            @import-complete="$emit('import-complete')"
          />

          <CroutonExportButton
            v-if="exportButton && rows?.length"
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
            <span>{{ t('common.create') }} <span class="hidden md:inline">{{ useFormatCollections().collectionWithCapitalSingular(collection) }}</span></span>
          </UButton>
        </template>
      </UDashboardNavbar>
    </div>
  </div>
</template>

<script setup lang="ts">
import { inject } from 'vue'
import { CROUTON_ITEM_ACTION_KEY, CROUTON_TABS_PANEL_KEY, CROUTON_VIEWER_HEADER_KEY } from '../types/table'

const { t } = useT()
const itemAction = inject(CROUTON_ITEM_ACTION_KEY, undefined)
const inViewer = inject(CROUTON_VIEWER_HEADER_KEY, false)
const inTabsPanel = inject(CROUTON_TABS_PANEL_KEY, false)
const { open } = useCrouton()
const { getConfig } = useCollections()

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
