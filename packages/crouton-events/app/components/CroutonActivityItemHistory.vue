<script setup lang="ts">
/**
 * One item's change history (#4935) — the Activité log filtered to a single record.
 * Newest first, with a language badge per line (`metadata.locales`). With `line-changes`
 * a line can name what its save changed instead (#5798). Tapping a line opens its detail. A user without `activity:view` (403) sees a quiet empty state,
 * not an error.
 *
 * @example
 * <CroutonActivityItemHistory collection-name="pagesPages" :item-id="page.id" />
 */
import type { ActivityLineChange, CroutonEvent } from '../types/events'

const props = defineProps<{
  /** The collection the item belongs to, as logged (e.g. `pagesPages`) */
  collectionName: string
  /** The item's id */
  itemId: string
  /** Passed to the timeline: a line's changes, which replace its title and field count (#5798) */
  lineChanges?: (event: CroutonEvent) => ActivityLineChange[] | null | undefined
}>()

defineSlots<{
  /** Passed to the timeline: rendered under each line (#5070) */
  'item-actions'?: (props: { event: CroutonEvent }) => any
}>()

const { t } = useI18n()

const { data, pending, error, refresh } = useCroutonEvents(() => ({
  filters: { collectionName: props.collectionName, itemId: props.itemId }
}))

const events = computed(() => (data.value as CroutonEvent[] | null | undefined) || [])
const forbidden = computed(() => error.value?.statusCode === 403)

const selected = ref<CroutonEvent | null>(null)
const showDetail = ref(false)

function open(event: CroutonEvent) {
  selected.value = event
  showDetail.value = true
}

defineExpose({ refresh })
</script>

<template>
  <div class="crouton-activity-item-history flex flex-col gap-4">
    <UEmpty
      v-if="forbidden"
      icon="i-lucide-lock"
      :title="t('events.history.forbidden')"
      variant="naked"
    />

    <UAlert
      v-else-if="error"
      color="error"
      variant="subtle"
      icon="i-lucide-circle-alert"
      :title="t('events.log.error')"
      :description="error.message"
      :actions="[{ label: t('events.log.retry'), color: 'error', variant: 'outline', onClick: () => refresh() }]"
    />

    <CroutonActivityTimeline
      v-else
      :events="events"
      :loading="pending"
      :empty-message="t('events.history.empty')"
      show-locales
      :line-changes="lineChanges"
      @event-click="open"
    >
      <template v-if="$slots['item-actions']" #item-actions="{ event }">
        <slot name="item-actions" :event="event" />
      </template>
    </CroutonActivityTimeline>

    <CroutonEventDetail
      v-if="selected"
      v-model="showDetail"
      :event="selected"
    />
  </div>
</template>
