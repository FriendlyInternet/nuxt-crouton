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
 * `edit-location`; too many tabs scroll sideways, as on the Panel (#4471). Not `style` (Vue parses a `style` attribute as CSS) and not
 * `variant` (the layout renderer writes its own `variant` into every leaf's config).
 *
 * Deliberately a lightweight selectable LIST rather than the native
 * `CroutonBookingsPanelMap` (#924 gap-report note): the map needs per-location
 * geo coordinates + a live maplibre instance, and the native map's value comes
 * from being wired to Panel's flyTo / focus-on-map orchestration — none of which
 * survives as a standalone pane. The list is the robust atomic equivalent. The
 * map version is `bookings-map` (`Layout/Map.vue`, #4948): it shares this
 * block's `toggle-location` wiring.
 *
 * `loading` (#5256, owner 16 Dec "for all things loading"): while the store still loads,
 * both looks show 3 skeletons (pill tabs / rows) — never the empty prompt, which only
 * shows once loading finished with zero locations.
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
  /** The store is still loading: skeletons instead of the empty state. */
  loading?: boolean
}>(), {
  locations: () => [],
  selectedLocations: () => [],
  look: 'list',
  canManageLocations: false,
  loading: false,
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

/**
 * What the block shows — one flat choice, so the template stays a single branch list:
 * `tabs` look → `tabs-loading` (3 pill skeletons) / `tabs` / `prompt` (admins) / `none`;
 * `list` look → `list-loading` (3 skeleton rows) / `list-empty` / `rows`.
 * Skeletons only while loading with no locations yet — never the empty state (#5256).
 */
const view = computed(() => {
  const has = props.locations.length > 0
  if (props.look === 'tabs') {
    if (has) return 'tabs'
    if (props.loading) return 'tabs-loading'
    return props.canManageLocations ? 'prompt' : 'none'
  }
  if (has) return 'rows'
  return props.loading ? 'list-loading' : 'list-empty'
})
/** The wrapper: a bare container for the tab row, a scrolling column for the list (no outer padding: the layout's gap gives it, #5907). */
const rootClass = computed(() => props.look === 'tabs'
  ? '@container min-w-0 [&_:focus-visible]:-outline-offset-3'
  : '@container h-full overflow-auto space-y-1.5 [&_:focus-visible]:-outline-offset-3')
</script>

<template>
  <div :class="rootClass">
    <!-- Still loading: 3 pill tabs, never the empty prompt (#5256) -->
    <div v-if="view === 'tabs-loading'" class="flex items-center gap-2 py-1" data-loading>
      <USkeleton v-for="i in 3" :key="i" class="h-7 w-20 rounded-full" />
    </div>
    <CroutonBookingsLocationTabs
      v-else-if="view === 'tabs'"
      :locations="locations"
      :model-value="tabValueFor(selectedLocations)"
      show-all
      :can-add="canManageLocations"
      @update:model-value="emit('update:locations', $event)"
      @add="emit('add-location')"
      @edit="emit('edit-location', $event)"
    />
    <!-- Admin "no locations yet" prompt, as the Panel shows it (#4516) -->
    <CroutonBookingsPanelFilters
      v-else-if="view === 'prompt'"
      :locations="locations"
      :selected-locations="[]"
      :can-manage-locations="true"
      @add-location="emit('add-location')"
    />
    <!-- Still loading: 3 skeleton rows, never "no locations" (#5256) -->
    <template v-else-if="view === 'list-loading'">
      <USkeleton v-for="i in 3" :key="i" class="h-9 w-full rounded-lg" data-loading />
    </template>
    <p v-else-if="view === 'list-empty'" class="text-sm text-muted text-center p-4">
      {{ t('bookings.panel.noLocations') }}
    </p>
    <template v-else-if="view === 'rows'">
      <UButton
        v-for="loc in locations"
        :key="loc.id"
        type="button"
        variant="ghost"
        color="neutral"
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
      </UButton>
    </template>
  </div>
</template>
