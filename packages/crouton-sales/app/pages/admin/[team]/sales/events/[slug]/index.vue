<script setup lang="ts">
/**
 * Event Workspace page
 *
 * Renders the SAME adaptive event-workspace block the CMS pages use
 * (SalesBlocksEventWorkspaceRender): desktop = the multi-pane shell inline,
 * mobile = the "Open kassa" launcher + pane-opening buttons. One workspace
 * experience everywhere (#2186) — no separate admin-only version.
 *
 * @route /admin/[team]/sales/events/[slug]
 */
// pageHeader (#5041): one bar, and the section's max-width box goes away (full width).
definePageMeta({ middleware: ['auth'], pageHeader: true })

const { t } = useT()

const route = useRoute()
const eventSlug = computed(() => route.params.slug as string)
</script>

<template>
  <div>
    <CroutonPageHeader :title="t('sales.sidebar.events')" />
    <div class="p-4 sm:p-6">
      <SalesBlocksEventWorkspaceRender :attrs="{ eventSlug }" />
    </div>
  </div>
</template>
