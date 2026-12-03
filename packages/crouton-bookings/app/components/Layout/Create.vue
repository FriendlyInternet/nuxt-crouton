<script setup lang="ts">
/**
 * CroutonBookingsLayoutCreate — the New booking card as an atomic layout block
 * (`bookings-create`, #2562), fed by the `bookings` layout store.
 *
 * Props in, events out: a day picker (core `CroutonCalendar` picker) until a day
 * is chosen, then `BookingCreateCard` for that day. In preview mode it shows only
 * a note. `attach`/`detach` let the store count it. One form per copy: it shows
 * where it was opened (list or card); a calendar `create` tap: card, else list,
 * else pop-up (#4879).
 */
import { onBeforeUnmount, onMounted } from 'vue'

withDefaults(defineProps<{
  creatingAt?: Date | null
  activeLocationFilter?: string[]
  isDateUnavailable?: ((date: Date) => boolean) | null
  readOnly?: boolean
}>(), {
  creatingAt: null,
  activeLocationFilter: () => [],
  isDateUnavailable: null,
  readOnly: false,
})

const emit = defineEmits<{
  newBooking: [date: Date]
  created: []
  cancel: []
  attach: []
  detach: []
}>()

const { t } = useT()

function onPick(d: Date | null | undefined) {
  if (d) emit('newBooking', d)
}

onMounted(() => emit('attach'))
onBeforeUnmount(() => emit('detach'))
</script>

<template>
  <div class="@container h-full overflow-auto p-2 @md:p-3">
    <p v-if="readOnly" class="text-sm text-muted">
      {{ t('bookings.createCard.readOnly') }}
    </p>
    <CroutonBookingsBookingCreateCard
      v-else-if="creatingAt"
      :date="creatingAt"
      :active-location-filter="activeLocationFilter"
      @created="emit('created')"
      @cancel="emit('cancel')"
    />
    <div v-else class="flex flex-col gap-2">
      <h3 class="text-sm font-medium text-highlighted">
        {{ t('bookings.calendar.newBooking') }}
      </h3>
      <CroutonCalendar
        picker
        :date="null"
        :is-date-disabled="isDateUnavailable ?? undefined"
        :placeholder="t('bookings.createCard.pickDay')"
        @update:date="onPick"
      />
    </div>
  </div>
</template>
