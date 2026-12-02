<script setup lang="ts">
/**
 * CroutonPageHeader — the one page bar for admin pages (#4749): sidebar button,
 * page name (+ optional muted meta), and the page's buttons on the right.
 *
 * - From `sm` every action is a button with icon + label; below `sm` they are
 *   icon-only (aria-label = label). Past 3 actions the phone keeps the first 2
 *   and puts the rest behind a ⋯ menu.
 * - One ☰ per page: inside a CroutonTabsPanel section bar (which has its own ☰)
 *   it draws no sidebar button — unless the route has `pageHeader: true` meta,
 *   in which case the section bar is not drawn and this bar owns the ☰. A
 *   `#leading` slot replaces the default button.
 * - Sticky at the top of the scroller at every width (`sticky top-0` from lg,
 *   `data-crouton-sticky-top` for phone page scrolling, #4594).
 *
 * Usage:
 *   <CroutonPageHeader :title="t('teams.members')" :meta="count" :actions="actions">
 *     <template #controls>…layout switch…</template>
 *   </CroutonPageHeader>
 */
import { computed, useSlots } from 'vue'
import type { PageHeaderAction } from '../types/table'
import { useInTabsPanel } from '../composables/useTabsPanel'

const props = withDefaults(defineProps<{
  /** Page name, shown on the left. */
  title: string
  /** Optional short muted text after the title (e.g. "1 lid"). */
  meta?: string
  /** Optional section name, shown small and muted on the right. */
  section?: string
  /** The page's buttons, shown on the right. */
  actions?: PageHeaderAction[]
}>(), {
  meta: '',
  section: '',
  actions: () => []
})

const { t } = useT()
const slots = useSlots()
const route = useRoute()
const inTabsPanel = useInTabsPanel()

// The section bar above already has the ☰ — unless this page asked to draw its own bar (#4749)
const noSidebarButton = computed(() => inTabsPanel && !route.meta?.pageHeader)
// The navbar's built-in ☰ (below lg) — off when there is no sidebar button or #leading supplies one
const navbarToggle = computed(() => !noSidebarButton.value && !slots.leading)

// Phone: up to 3 icon buttons; past 3, the first 2 + a ⋯ menu
const phoneInline = computed(() => props.actions.length > 3 ? props.actions.slice(0, 2) : props.actions)
const phoneMenuItems = computed(() =>
  props.actions.length > 3
    ? props.actions.slice(2).map(a => ({ label: a.label, icon: a.icon, disabled: a.disabled, onSelect: a.onClick }))
    : []
)
const moreLabel = computed(() => t('common.more') || 'More')
</script>

<template>
  <UDashboardNavbar
    data-crouton-sticky-top
    class="sticky top-0 z-10 bg-default"
    :toggle="navbarToggle"
    :ui="{ left: 'min-w-0' }"
  >
    <template #left>
      <slot name="leading">
        <UDashboardSidebarCollapse
          v-if="!noSidebarButton"
          class="hidden lg:flex"
        />
      </slot>
      <h1 class="truncate font-semibold text-highlighted">
        {{ title }}
      </h1>
      <span
        v-if="meta"
        class="text-sm text-muted shrink-0"
      >· {{ meta }}</span>
    </template>

    <template #right>
      <span
        v-if="section"
        class="text-xs text-muted truncate hidden sm:inline"
      >{{ section }}</span>

      <slot name="controls" />

      <!-- From sm: icon + label -->
      <UButton
        v-for="a in actions"
        :key="`desktop-${a.label}`"
        :icon="a.icon"
        :color="a.color ?? 'neutral'"
        :variant="a.color ? 'solid' : 'outline'"
        :disabled="a.disabled"
        :loading="a.loading"
        class="hidden sm:inline-flex"
        @click="a.onClick()"
      >
        {{ a.label }}
      </UButton>

      <!-- Below sm: icons only, ⋯ past 3 -->
      <div
        v-if="actions.length"
        class="flex sm:hidden items-center gap-1"
      >
        <UButton
          v-for="a in phoneInline"
          :key="`phone-${a.label}`"
          :icon="a.icon"
          :color="a.color ?? 'neutral'"
          :variant="a.color ? 'solid' : 'outline'"
          :disabled="a.disabled"
          :loading="a.loading"
          :aria-label="a.label"
          size="sm"
          class="sm:hidden"
          @click="a.onClick()"
        />
        <UDropdownMenu
          v-if="phoneMenuItems.length"
          :items="phoneMenuItems"
          :content="{ align: 'end' }"
        >
          <UButton
            icon="i-lucide-ellipsis"
            color="neutral"
            variant="ghost"
            size="sm"
            :aria-label="moreLabel"
          />
        </UDropdownMenu>
      </div>
    </template>
  </UDashboardNavbar>
</template>
