<script setup lang="ts">
import { computed, watch, useTemplateRef } from 'vue'
import type { LocationData } from '../types/booking'
import { ALL_LOCATIONS, locationMenuItems } from '../utils/location-tabs'
import type { LocationMenuItem } from '../utils/location-tabs'

/**
 * One sideways-scrolling row of location tabs (#4471), shared by the bookings
 * panel and the booking form. Optional "All" first, an admin "⋯" menu after the
 * row (never a tab, so never the active one): one line per location (opens its
 * edit form), then Add location (#4832). With one location no tabs show — only
 * the "⋯" when `canAdd`.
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
}

const props = withDefaults(defineProps<Props>(), {
  showAll: false,
  canAdd: false,
  isDisabled: undefined,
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

// The "⋯" menu (#4832): every location (same list on "All" or a location), then Add
const menuItems = computed(() => locationMenuItems({
  locations: props.locations,
  title: getLocationTitle,
  t: key => t(key),
  onEdit: location => emit('edit', location),
  onAdd: () => emit('add'),
}))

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
</script>

<template>
  <div v-if="locations.length > 1 || canAdd" class="flex items-center gap-1">
    <div v-if="locations.length > 1" ref="tabsWrap" class="min-w-0 flex-1">
      <UTabs
        :items="items"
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
    <UDropdownMenu v-if="canAdd" :items="menuItems" class="shrink-0 ms-auto">
      <UButton
        icon="i-lucide-ellipsis"
        size="xs"
        variant="ghost"
        color="neutral"
        class="shrink-0 ms-auto"
        :aria-label="t('bookings.filters.locationMenu')"
      />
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
