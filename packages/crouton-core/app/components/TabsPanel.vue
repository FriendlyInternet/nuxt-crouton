<script setup lang="ts">
/**
 * CroutonTabsPanel — the shared shell for a tabbed admin section (Team, Bookings,
 * Sales…): ONE top bar holding the sidebar toggle, the section title and the
 * section's tabs, with the active tab's page below it (#2380).
 *
 * - Phone (below sm): a 48px bar with the menu button and the active tab's name (falls back to the title); the section title sits small on the right. No tab row — the menu lists every page.
 * - sm and up: title + tabs on the same row; tabs keep their full labels and swipe sideways when they don't fit.
 * - The body adds NO padding. Pages own their gutter and use `p-4 sm:p-6`
 *   (CroutonCollectionViewer already does) so content lines up with the top
 *   bar's own 16/24px inset.
 *
 * Usage (in a section's parent route):
 *   <CroutonTabsPanel :title="t('bookings.admin.sectionTitle')" :tabs="tabs">
 *     <NuxtPage />
 *   </CroutonTabsPanel>
 */
import type { NavigationMenuItem } from '@nuxt/ui'
import { CROUTON_TABS_PANEL_KEY } from '../types/table'

// Pages inside already have the sidebar toggle in this bar — TableHeader drops its own (#4636)
provide(CROUTON_TABS_PANEL_KEY, true)

// On a phone the active tab can sit off-screen (e.g. the last tab) — bring it into view.
// The row's width is only final after layout, so react to its size (first observation
// included) rather than to mount, plus to each route change once it has rendered.
const tabsEl = useTemplateRef<HTMLElement>('tabsEl')
const route = useRoute()

function revealActiveTab() {
  const active = tabsEl.value?.querySelector<HTMLElement>('[aria-current="page"]')
  active?.scrollIntoView({ inline: 'nearest', block: 'nearest' })
}

useResizeObserver(tabsEl, revealActiveTab)
watch(() => route.path, revealActiveTab, { flush: 'post' })

const props = withDefaults(defineProps<{
  /** Section name — the bar title at `sm`+; on phones shown small on the right next to the active page's name. */
  title: string
  /** The section's tabs (usually `{ label, icon, to }`, `exact` on the index tab), flat or grouped. */
  tabs: NavigationMenuItem[] | NavigationMenuItem[][]
  /** Max width of the content column (left-aligned, so it shares the bar's edge). */
  maxWidth?: string
  /** Opt-in: bound the body to the panel height (page owns its scrolling) instead of scrolling the whole body. */
  fill?: boolean
}>(), {
  maxWidth: 'max-w-5xl',
  fill: false
})

// Phone title: the tab row is hidden below sm, so the bar names the page instead (#4677)
const pageName = computed(() => activeTabLabel(props.tabs, route.path))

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
    <template #header>
      <UDashboardNavbar
        :ui="{ left: 'flex-1 self-stretch', title: 'min-w-0 sm:shrink-0 sm:me-2' }"
      >
        <template #title>
          <span class="sm:hidden truncate">{{ pageName ?? title }}</span>
          <span class="max-sm:hidden">{{ title }}</span>
        </template>

        <template #leading>
          <UDashboardSidebarCollapse class="hidden lg:flex" />
        </template>

        <template #trailing>
          <!-- Full bar height so the active underline sits on the bar's bottom edge.
               Scrolls sideways only — SCROLL_ROW_X (app/utils/scroll-row.ts, #2399/#4330). -->
          <div
            ref="tabsEl"
            class="max-sm:hidden flex-1 min-w-0 self-stretch [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
            :class="SCROLL_ROW_X"
          >
            <UNavigationMenu
              :items="tabs"
              orientation="horizontal"
              highlight
              highlight-color="primary"
              class="h-full min-w-max"
              :ui="{
                root: '[&>div]:h-full',
                list: 'h-full',
                item: 'h-full py-0',
                // the hover pill keeps its normal height inside the full-height link
                link: 'h-full py-0 before:inset-y-3 after:bottom-0 after:h-0.5'
              }"
            />
          </div>
        </template>

        <template #right>
          <span
            v-if="pageName"
            class="sm:hidden text-xs text-muted truncate"
          >{{ title }}</span>
        </template>
      </UDashboardNavbar>
    </template>

    <template #body>
      <div
        class="w-full"
        :class="[maxWidth, fill && 'flex-1 min-h-0 flex flex-col']"
      >
        <slot />
      </div>
    </template>
  </UDashboardPanel>
</template>
