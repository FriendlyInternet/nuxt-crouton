<script setup lang="ts">
import type { DateValue } from '@internationalized/date'
import { CalendarDate, getLocalTimeZone, today } from '@internationalized/date'

/**
 * CroutonCalendarMonth
 *
 * Swipeable month grid. Fixed header + weekday row, with a 3-panel
 * (prev · current · next) `UCalendar` track under it so the neighbour month is
 * under the finger while dragging (#2531). Day content is supplied through the
 * `#day` slot; `neighbour` is true for the prev/next panels so consumers can
 * render a cheaper cell there.
 */
const emit = defineEmits<{
  select: [value: Date]
  /** The label was tapped (it shows today); the consumer can also select it (#4516) */
  today: []
}>()

const props = defineProps<{
  /** Change it when the cells' height really changes (e.g. a filter hides indicator rows) so the held strip height is measured again (#4516) */
  holdKey?: string | number
}>()

// The month being shown (any date in it)
const date = defineModel<Date>('date', { required: true })

defineSlots<{
  'day'(props: { day: DateValue, jsDate: Date, neighbour: boolean }): any
  /** Left end of the label row (e.g. a month ↔ week toggle) */
  'header-start'?(): any
  /** Right end of the label row (e.g. a close button) */
  'header-end'?(): any
}>()

const { t } = useT()
const { locale } = useI18n()

const now = today(getLocalTimeZone())
const selected = ref<DateValue | undefined>(new CalendarDate(now.year, now.month, 1))
const placeholder = computed<DateValue>(() => new CalendarDate(date.value.getFullYear(), date.value.getMonth() + 1, 1))
const swipeEl = ref<HTMLElement | null>(null)
// Keep the strip's height for good, so the page doesn't jump on a swipe (#3924);
// measured again when holdKey changes (#4516)
useHoldHeight(swipeEl, () => props.holdKey)

const isSameMonth = (a: { year: number, month: number }, b: { year: number, month: number }) =>
  a.year === b.year && a.month === b.month

const trackEl = ref<HTMLElement | null>(null)
const { slide } = useSlideSwipe(swipeEl, {
  track: trackEl,
  onNext: () => showMonth(placeholder.value.add({ months: 1 })),
  onPrev: () => showMonth(placeholder.value.subtract({ months: 1 })),
})

// Panels are keyed by the month they show, not by position: after a step the
// two staying panels keep their DOM (and UCalendar's month-keyed table) and
// only one new panel is built (#3917). `offset` still drives inert/neighbour.
const panels = computed(() => [-1, 0, 1].map((offset) => {
  const p = placeholder.value.add({ months: offset })
  return {
    offset,
    key: `${p.year}-${p.month}`,
    placeholder: p,
    // Reka moves a calendar's own month to its model-value's month, so only the
    // panel that actually shows the selected month may receive it (#2651).
    modelValue: selected.value && isSameMonth(selected.value, p)
      ? selected.value
      : undefined,
  }
}))

const monthLabel = computed(() =>
  new Intl.DateTimeFormat(locale.value, { month: 'long', year: 'numeric' })
    .format(placeholder.value.toDate(getLocalTimeZone())),
)

// Monday-first weekday labels (week-starts-on is 1)
const weekdays = computed(() => {
  const fmt = new Intl.DateTimeFormat(locale.value, { weekday: 'short' })
  // 2024-01-01 is a Monday
  return Array.from({ length: 7 }, (_, i) => fmt.format(new Date(2024, 0, 1 + i)))
})

function showMonth(d: DateValue) {
  date.value = d.toDate(getLocalTimeZone())
}

function goToToday() {
  date.value = new Date()
}

function onLabelClick() {
  goToToday()
  emit('today')
}

// Day activation comes through UCalendar's own cellTrigger (a real <button>,
// so mouse AND keyboard land here) — never through handlers on the #day slot
// content. Param typed to UCalendar's emit union; this calendar is single-date.
function onActivate(value: any) {
  const single: DateValue | undefined
    = value && !Array.isArray(value) && typeof value.toDate === 'function' ? value : undefined
  selected.value = single
  // Tapping a greyed neighbour-month day selects it and slides to that month.
  if (single && !isSameMonth(single, placeholder.value)) {
    showMonth(single)
  }
  if (single) emit('select', single.toDate(getLocalTimeZone()))
}
</script>

<template>
  <div class="flex flex-col w-full touch-pan-y">
    <!-- Label row; #header-start / #header-end sit at the edges, the label stays centred (#4516) -->
    <!-- min-h-9: same row height as Week.vue, so the edge controls don't jump on fold (#4586) -->
    <div class="grid grid-cols-[1fr_auto_1fr] items-center min-h-9">
      <div class="flex justify-start">
        <slot name="header-start" />
      </div>
      <div class="flex items-center gap-1">
        <UButton
          icon="i-lucide-chevrons-left"
          variant="ghost"
          color="neutral"
          size="sm"
          :aria-label="t('calendar.month.previousMonth')"
          @click="slide('prev')"
        />
        <UButton
          variant="ghost"
          color="neutral"
          class="font-medium"
          :aria-label="t('calendar.month.today')"
          @click="onLabelClick"
        >
          {{ monthLabel }}
        </UButton>
        <UButton
          icon="i-lucide-chevrons-right"
          variant="ghost"
          color="neutral"
          size="sm"
          :aria-label="t('calendar.month.nextMonth')"
          @click="slide('next')"
        />
      </div>
      <div class="flex justify-end">
        <slot name="header-end" />
      </div>
    </div>
    <div class="grid grid-cols-7 px-1 pt-1" aria-hidden="true">
      <span v-for="wd in weekdays" :key="wd" class="text-center text-xs text-muted">{{ wd }}</span>
    </div>
    <div ref="swipeEl" class="w-full overflow-hidden touch-pan-y">
      <div class="flex" ref="trackEl" style="transform: translateX(-100%)">
        <div
          v-for="panel in panels"
          :key="panel.key"
          class="w-full shrink-0"
          :inert="panel.offset !== 0 || undefined"
          :aria-hidden="panel.offset !== 0 || undefined"
        >
          <UCalendar
            :placeholder="(panel.placeholder as any)"
            :model-value="(panel.modelValue as any)"
            size="sm"
            :week-starts-on="1"
            :ui="{
              root: 'w-full',
              header: 'hidden',
              body: 'p-1 pt-0',
              grid: 'w-full',
              gridWeekDaysRow: 'hidden',
              cell: 'w-full text-center p-0.5',
              cellTrigger: 'w-full h-full p-0 rounded-md data-[selected]:bg-transparent data-[selected]:text-inherit hover:bg-transparent focus:bg-transparent',
            }"
            class="[&_table]:w-full [&_table]:table-fixed"
            @update:model-value="onActivate"
          >
            <template #day="{ day }">
              <slot
                name="day"
                :day="day"
                :js-date="day.toDate(getLocalTimeZone())"
                :neighbour="panel.offset !== 0"
              />
            </template>
          </UCalendar>
        </div>
      </div>
    </div>
  </div>
</template>
