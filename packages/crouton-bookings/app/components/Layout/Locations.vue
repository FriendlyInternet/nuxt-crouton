<script setup lang="ts">
/**
 * CroutonBookingsLayoutLocations — the locations picker as an atomic layout block
 * (#924), fed by the `bookings` layout store (#3651).
 *
 * Props in, events out: it shows `locations`, marks `selectedLocations`, and a
 * click emits `toggle-location` with the id — the store turns that into the
 * shared location filter the list follows.
 *
 * Setting `look` (#5256): `list` (default) is the selectable list below; `tabs`
 * is the Panel's tab row (`CroutonBookingsLocationTabs`: « Tous » + coloured dots,
 * the ⋯ add/edit menu for admins, the admin no-locations prompt) and emits
 * `update:locations` (tab id, or `null` for « Tous ») / `add-location` /
 * `edit-location`; the tabs that don't fit go into the ⋯ menu (`overflow="menu"`, whole
 * tabs only — #5256 phone round). Not `style` (Vue parses a `style` attribute as CSS) and not
 * `variant` (the layout renderer writes its own `variant` into every leaf's config).
 *
 * Deliberately a lightweight selectable LIST rather than the native
 * `CroutonBookingsPanelMap` (#924 gap-report note): the map needs per-location
 * geo coordinates + a live maplibre instance, and the native map's value comes
 * from being wired to Panel's flyTo / focus-on-map orchestration — none of which
 * survives as a standalone pane. The list is the robust atomic equivalent. The
 * map version is `bookings-map` (`Layout/Map.vue`, #4948): it shares this
 * block's `toggle-location` wiring.
 */
import { computed } from 'vue'
import type { LocationData } from '../../types/booking'
import { tabValueFor } from '../../utils/location-tabs'

const props = withDefaults(defineProps<{
  locations?: LocationData[]
  selectedLocations?: string[]
  /** Setting: `list` (selectable rows) or `tabs` (the Panel's tab row). */
  look?: 'list' | 'tabs' | string
  /** May manage locations: the tabs' ⋯ menu and the no-locations prompt. */
  canManageLocations?: boolean
}>(), {
  locations: () => [],
  selectedLocations: () => [],
  look: 'list',
  canManageLocations: false,
})

const emit = defineEmits<{
  'toggle-location': [id: string]
  'update:locations': [value: string | null]
  'add-location': []
  'edit-location': [location: LocationData]
}>()

const { t } = useT()

/** Location titles may be a plain string or an i18n object ({ en, nl, ... }). */
function locName(loc: { title?: unknown }): string {
  const title = loc.title
  if (typeof title === 'string') return title
  if (title && typeof title === 'object') {
    const o = title as Record<string, string>
    return o.en ?? o.nl ?? Object.values(o)[0] ?? ''
  }
  return ''
}

function isSelected(id: string): boolean {
  return props.selectedLocations.includes(id)
}

const rowClass = (id: string) => isSelected(id)
  ? 'bg-primary/10 border-primary text-highlighted'
  : 'border-default hover:bg-elevated/60'

/** `tabs` look: the tab row when there are locations, else (admins only) the add prompt. */
const tabsView = computed(() => {
  if (props.look !== 'tabs') return null
  if (props.locations.length) return 'tabs'
  return props.canManageLocations ? 'prompt' : 'empty'
})
</script>

<template>
  <div v-if="tabsView" class="@container min-w-0">
    <CroutonBookingsLocationTabs
      v-if="tabsView === 'tabs'"
      :locations="locations"
      :model-value="tabValueFor(selectedLocations)"
      show-all
      overflow="menu"
      :can-add="canManageLocations"
      @update:model-value="emit('update:locations', $event)"
      @add="emit('add-location')"
      @edit="emit('edit-location', $event)"
    />
    <!-- Admin "no locations yet" prompt, as the Panel shows it (#4516) -->
    <CroutonBookingsPanelFilters
      v-else-if="tabsView === 'prompt'"
      :locations="locations"
      :selected-locations="[]"
      :can-manage-locations="true"
      @add-location="emit('add-location')"
    />
  </div>
  <div v-else class="@container h-full overflow-auto p-2 @md:p-3 space-y-1.5">
    <p
      v-if="!locations.length"
      class="text-sm text-muted text-center p-4"
    >
      {{ t('bookings.panel.noLocations') }}
    </p>
    <button
      v-for="loc in locations"
      :key="loc.id"
      type="button"
      :aria-pressed="isSelected(loc.id)"
      class="w-full flex items-center gap-2 rounded-lg border px-3 py-2 text-left transition-colors"
      :class="rowClass(loc.id)"
      @click="emit('toggle-location', loc.id)"
    >
      <UIcon name="i-lucide-map-pin" class="size-4 shrink-0 text-muted" />
      <span class="text-sm font-medium truncate">{{ locName(loc) }}</span>
      <UIcon
        v-if="isSelected(loc.id)"
        name="i-lucide-check"
        class="size-4 shrink-0 ms-auto text-primary"
      />
    </button>
  </div>
</template>
