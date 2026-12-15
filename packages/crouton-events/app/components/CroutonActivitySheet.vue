<script setup lang="ts">
/**
 * Activity sheet (#5195)
 *
 * The activity list over the current page: a bottom sheet below `lg`, a right
 * side panel at `lg`+. Opened only through `useActivitySheet().open()`
 * (Nuxt UI `useOverlay()`), never mounted by hand. One root element, so the
 * `open` / `update:open` bindings from OverlayProvider fall through to the
 * UDrawer / USlideover. The page `/admin/<team>/activity` stays for direct links.
 */
withDefaults(defineProps<{
  /** Changes on every open so the list re-fetches fresh activity */
  openCount?: number
}>(), {
  openCount: 0
})

const { t } = useI18n()
const isDesktop = useMediaQuery('(min-width: 1024px)')

// The log exposes refresh()/exportAs()/openFilters(), wired to the header actions like the page
const log = ref<{
  refresh: () => unknown
  exportAs: (format: 'csv' | 'json') => Promise<void>
  exporting: boolean
  openFilters: () => void
  activeFilterCount: number
} | null>(null)
</script>

<template>
  <USlideover
    v-if="isDesktop"
    side="right"
    :title="t('events.admin.activity')"
    :ui="{ content: 'sm:max-w-2xl' }"
  >
    <template #actions>
      <CroutonActivityHeaderActions
        :filter-count="log?.activeFilterCount ?? 0"
        :exporting="log?.exporting"
        @refresh="log?.refresh()"
        @filters="log?.openFilters()"
        @export="format => log?.exportAs(format)"
      />
    </template>
    <template #body>
      <!-- runtime-cost-ok: openCount changes once per open so the list re-fetches fresh activity -->
      <CroutonActivityLog
        ref="log"
        :key="openCount"
      />
    </template>
  </USlideover>
  <UDrawer
    v-else
    direction="bottom"
    :title="t('events.admin.activity')"
    :ui="{ body: 'max-h-[80vh] overflow-y-auto' }"
  >
    <template #actions>
      <CroutonActivityHeaderActions
        :filter-count="log?.activeFilterCount ?? 0"
        :exporting="log?.exporting"
        @refresh="log?.refresh()"
        @filters="log?.openFilters()"
        @export="format => log?.exportAs(format)"
      />
    </template>
    <template #body>
      <!-- runtime-cost-ok: openCount changes once per open; the drawer stays mounted after closing -->
      <CroutonActivityLog
        ref="log"
        :key="openCount"
      />
    </template>
  </UDrawer>
</template>
