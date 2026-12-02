<script setup lang="ts">
/**
 * CroutonTabsPanel — the shared shell for an admin section with several pages
 * (Team, Bookings, Sales…): ONE top bar holding the sidebar toggle and the name
 * of the page you're on, with that page below it (#2380).
 *
 * - The bar shows no tabs at any width — the side menu already lists every page (#4677).
 *   Its title is the active page's name (falls back to the section title); the section
 *   title sits small and muted on the right.
 * - 48px below sm, 64px from sm (app.config `dashboardNavbar`).
 * - The body adds NO padding. Pages own their gutter and use `p-4 sm:p-6`
 *   (CroutonCollectionViewer already does) so content lines up with the top
 *   bar's own 16/24px inset.
 * - A child page with `definePageMeta({ pageHeader: true })` draws its own
 *   `CroutonPageHeader` (#4749): this bar is then not drawn and the page sits
 *   straight in the body, without the `maxWidth` wrapper, so its bar spans the
 *   full panel width.
 *
 * Usage (in a section's parent route):
 *   <CroutonTabsPanel :title="t('bookings.admin.sectionTitle')" :tabs="tabs">
 *     <NuxtPage />
 *   </CroutonTabsPanel>
 */
import type { NavigationMenuItem } from '@nuxt/ui'
import { provideTabsPanel } from '../composables/useTabsPanel'

// Pages inside already have the sidebar toggle and the page name in this bar — TableHeader drops its own (#4636, #4677)
provideTabsPanel()

const route = useRoute()

const props = withDefaults(defineProps<{
  /** Section name — shown small on the right of the bar, and as its title when no page matches. */
  title: string
  /** The section's pages (usually `{ label, to }`, `exact` on the index page), flat or grouped. Not rendered — only used to name the active page in the bar. */
  tabs: NavigationMenuItem[] | NavigationMenuItem[][]
  /** Max width of the content column (left-aligned, so it shares the bar's edge). */
  maxWidth?: string
  /** Opt-in: bound the body to the panel height (page owns its scrolling) instead of scrolling the whole body. */
  fill?: boolean
}>(), {
  maxWidth: 'max-w-5xl',
  fill: false
})

// The bar's title: the page you're on (#4677)
const pageName = computed(() => activeTabLabel(props.tabs, route.path))

// The child page draws its own CroutonPageHeader (#4749)
const ownBar = computed(() => !!route.meta?.pageHeader)

const panelUi = computed(() => ({
  body: props.fill ? 'p-0 sm:p-0 gap-0 sm:gap-0 overflow-hidden' : 'p-0 sm:p-0 gap-0 sm:gap-0'
}))
</script>

<template>
  <!-- fill: keep the admin layout's fixed box on phones (#4594) -->
  <UDashboardPanel
    :ui="panelUi"
    :data-crouton-fill="fill || undefined"
  >
    <template
      v-if="!ownBar"
      #header
    >
      <UDashboardNavbar
        :ui="{ title: 'min-w-0' }"
      >
        <template #title>
          <span class="truncate">{{ pageName ?? title }}</span>
        </template>

        <template #leading>
          <UDashboardSidebarCollapse class="hidden lg:flex" />
        </template>

        <template #right>
          <span
            v-if="pageName"
            class="text-xs text-muted truncate"
          >{{ title }}</span>
        </template>
      </UDashboardNavbar>
    </template>

    <template #body>
      <slot v-if="ownBar" />
      <div
        v-else
        class="w-full"
        :class="[maxWidth, fill && 'flex-1 min-h-0 flex flex-col']"
      >
        <slot />
      </div>
    </template>
  </UDashboardPanel>
</template>
