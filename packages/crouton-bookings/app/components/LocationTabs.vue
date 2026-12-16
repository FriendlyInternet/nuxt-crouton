<script setup lang="ts">
import { computed, nextTick, onMounted, ref, watch, useTemplateRef } from 'vue'
import type { LocationData } from '../types/booking'
import { ALL_LOCATIONS, fitTabs, locationMenuItems } from '../utils/location-tabs'
import type { LocationMenuItem } from '../utils/location-tabs'

/**
 * One sideways-scrolling row of location tabs (#4471), shared by the bookings
 * panel and the booking form. Optional "All" first, an admin "⋯" menu after the
 * row (never a tab, so never the active one): one line per location (opens its
 * edit form), then Add location (#4832). With one location no tabs show — only
 * the "⋯" when `canAdd`.
 *
 * `overflow` (#5256): `scroll` (default) scrolls the row sideways; `menu` shows only
 * the WHOLE tabs that fit the row (the selected one always among them) and puts the
 * rest at the top of the "⋯" menu, which then shows for everyone. Each tab's width
 * comes from an invisible copy of the full row.
 */
interface Props {
  locations: LocationData[]
  /** Selected location id; `null` = All */
  modelValue: string | null
  /** Put an "All" tab first (value `null`) */
  showAll?: boolean
  /** May manage locations: show the "⋯" menu after the row (emits `edit` / `add`) */
  canAdd?: boolean
  /** Locations that can't be picked (dimmed, disabled) */
  isDisabled?: (id: string) => boolean
  /** Too many tabs: `scroll` sideways, or `menu` — whole tabs only, the rest in the "⋯" menu */
  overflow?: 'scroll' | 'menu'
}

const props = withDefaults(defineProps<Props>(), {
  showAll: false,
  canAdd: false,
  isDisabled: undefined,
  overflow: 'scroll',
})

const emit = defineEmits<{
  'update:modelValue': [value: string | null]
  add: []
  edit: [location: LocationData]
}>()

const { t } = useT()
const { locale } = useI18n()

// Localized location title with fallbacks
function getLocationTitle(location: LocationData): string {
  const translations = location.translations as Record<string, { title?: string }> | undefined
  return translations?.[locale.value]?.title
    || translations?.en?.title
    || location.title
    || t('bookings.untitled')
}

interface LocationTab {
  value: string
  label: string
  disabled?: boolean
  /** The coloured dot; the "All" tab has none */
  color?: string
  ui?: { trigger: string }
}

const items = computed<LocationTab[]>(() => {
  const tabs = props.locations.map((l): LocationTab => {
    const disabled = props.isDisabled?.(l.id) ?? false
    return {
      value: l.id,
      label: getLocationTitle(l),
      disabled,
      color: disabled ? '#9ca3af' : (l.color || '#3b82f6'),
      ui: { trigger: disabled ? 'opacity-40' : '' },
    }
  })
  return props.showAll
    ? [{ value: ALL_LOCATIONS, label: t('bookings.filters.all') }, ...tabs]
    : tabs
})

// `overflow: 'menu'`: the values of the tabs that fit (null = all of them, until measured)
const fitting = ref<string[] | null>(null)
const shownItems = computed(() => fitting.value ? items.value.filter(i => fitting.value!.includes(i.value)) : items.value)
const hiddenItems = computed(() => fitting.value ? items.value.filter(i => !fitting.value!.includes(i.value)) : [])

// The "⋯" menu (#4832): the tabs that did not fit (pick one), then every location (opens its edit form), then Add
const menuItems = computed(() => {
  const picks: LocationMenuItem[] = hiddenItems.value.map(i => ({
    label: i.label,
    dot: i.color,
    slot: 'pick' as const,
    onSelect: () => onUpdate(i.value),
  }))
  const admin = props.canAdd
    ? locationMenuItems({
        locations: props.locations,
        title: getLocationTitle,
        t: key => t(key),
        onEdit: location => emit('edit', location),
        onAdd: () => emit('add'),
      })
    : []
  return picks.length ? [picks, ...admin] : admin
})
const showMenu = computed(() => props.canAdd || hiddenItems.value.length > 0)
// With one location no tabs show (only the "⋯" when `canAdd`); the measuring copy only for `overflow: 'menu'`
const showTabs = computed(() => props.locations.length > 1)
const showRow = computed(() => showTabs.value || props.canAdd)
const showMeasure = computed(() => props.overflow === 'menu' && showTabs.value)

// Nuxt UI types a named item slot's `item` as `never` (our `slot` isn't in its generic), so read the dot through the known item shape
function dotOf(item: unknown): string | undefined {
  return (item as LocationMenuItem).dot
}

const boundValue = computed(() => props.modelValue ?? (props.showAll ? ALL_LOCATIONS : undefined))

function onUpdate(v: string | number) {
  emit('update:modelValue', v === ALL_LOCATIONS ? null : String(v))
}

// The selected tab is brought into view (as CroutonTabsPanel does)
const tabsWrap = useTemplateRef<HTMLElement>('tabsWrap')
function revealActiveTab() {
  const active = tabsWrap.value?.querySelector<HTMLElement>('[data-state="active"]')
    ?? tabsWrap.value?.querySelector<HTMLElement>('[aria-selected="true"]')
  active?.scrollIntoView({ inline: 'nearest', block: 'nearest' })
}
useResizeObserver(tabsWrap, revealActiveTab)
watch(() => props.modelValue, revealActiveTab, { flush: 'post' })

// `overflow: 'menu'`: which whole tabs fit the row, beside the "⋯" button
const row = useTemplateRef<HTMLElement>('row')
const measureRow = useTemplateRef<HTMLElement>('measureRow')
/** The "⋯" button (an xs icon button, 24px) plus the row's gap (4px) */
const MENU_ROOM = 28
function fit() {
  if (props.overflow !== 'menu' || !row.value || !measureRow.value) return
  const tabs = [...measureRow.value.querySelectorAll<HTMLElement>('[role="tab"]')]
  const list = tabs[0]?.parentElement
  const width = row.value.clientWidth
  if (!list || !width || tabs.length !== items.value.length) {
    fitting.value = null
    return
  }
  const left = list.getBoundingClientRect().left
  const edges = tabs.map(tab => tab.getBoundingClientRect().right - left)
  const values = fitTabs({
    values: items.value.map(i => i.value),
    edges,
    width,
    menuWidth: MENU_ROOM,
    alwaysMenu: props.canAdd,
    active: boundValue.value,
  })
  fitting.value = values.length === items.value.length ? null : values
}
if (props.overflow === 'menu') {
  useResizeObserver(row, fit)
  useResizeObserver(measureRow, fit)
  onMounted(fit)
  watch([items, boundValue], () => nextTick(fit))
}
</script>

<template>
  <div v-if="showRow" ref="row" class="relative flex items-center gap-1">
    <div v-if="showTabs" ref="tabsWrap" class="min-w-0 flex-1">
      <UTabs
        :items="shownItems"
        :model-value="boundValue"
        :content="false"
        variant="link"
        size="sm"
        :ui="{ list: SCROLL_ROW_X + ' border-b-0', indicator: 'bottom-0', trigger: 'min-w-fit' }"
        @update:model-value="onUpdate"
      >
        <template #leading="{ item }">
          <span
            v-if="item.color"
            class="w-2 h-2 rounded-full shrink-0"
            :style="{ backgroundColor: item.color }"
          />
        </template>
      </UTabs>
    </div>
    <!-- overflow: 'menu' — an invisible copy of the full row, only to measure each tab's width -->
    <div
      v-if="showMeasure"
      ref="measureRow"
      class="invisible absolute start-0 top-0 h-0 w-max overflow-hidden pointer-events-none"
      aria-hidden="true"
      inert
      data-measure
    >
      <UTabs
        :items="items"
        :model-value="boundValue"
        :content="false"
        variant="link"
        size="sm"
        :ui="{ list: 'w-max border-b-0', indicator: 'bottom-0', trigger: 'min-w-fit' }"
      >
        <template #leading="{ item }">
          <span
            v-if="item.color"
            class="w-2 h-2 rounded-full shrink-0"
          />
        </template>
      </UTabs>
    </div>
    <UDropdownMenu v-if="showMenu" :items="menuItems" class="shrink-0 ms-auto">
      <UButton
        icon="i-lucide-ellipsis"
        size="xs"
        variant="ghost"
        color="neutral"
        class="shrink-0 ms-auto"
        :aria-label="t('bookings.filters.locationMenu')"
      />
      <!-- a hidden tab's dot (« All » has none, so its dot stays transparent) -->
      <template #pick-leading="{ item }">
        <span class="size-5 shrink-0 flex items-center justify-center">
          <span
            class="w-2 h-2 rounded-full"
            :style="{ backgroundColor: dotOf(item) }"
          />
        </span>
      </template>
      <template #location-leading="{ item }">
        <span class="size-5 shrink-0 flex items-center justify-center">
          <span
            class="w-2 h-2 rounded-full"
            :style="{ backgroundColor: dotOf(item) }"
          />
        </span>
      </template>
      <template #location-trailing>
        <UIcon name="i-lucide-pencil" class="size-4 shrink-0 text-muted" />
      </template>
    </UDropdownMenu>
  </div>
</template>
