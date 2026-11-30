<script setup lang="ts">
import type { DateValue } from '@internationalized/date'
import { CalendarDate, today, getLocalTimeZone } from '@internationalized/date'
import { isSameDay } from '@fyit/crouton-core/shared/utils/date'

interface Props {
  modelValue?: Date | null
  weekStartsOn?: 0 | 1 // 0 = Sunday, 1 = Monday
  size?: 'sm' | 'md' | 'lg'
  variant?: 'default' | 'beams' | 'bars'
  /** The selected day */
  selectedDate?: Date | null
  /** Date shown as the active one (e.g. being created/edited) */
  activeDate?: Date | null
  /** Function to check if a date is disabled by schedule rules */
  isDateDisabled?: ((date: Date) => boolean) | null
  /** Change it when the cells' height really changes (e.g. a filter hides indicator rows) so the held strip height is measured again (#4516) */
  holdKey?: string | number
}

const { t } = useT()

const props = withDefaults(defineProps<Props>(), {
  modelValue: null,
  weekStartsOn: 1, // Monday default
  size: 'md',
  variant: 'default',
  selectedDate: null,
  activeDate: null,
  isDateDisabled: null,
  holdKey: undefined,
})

const emit = defineEmits<{
  'select': [value: Date | null]
  /** The label was tapped (it shows today); the consumer can also select it (#4516) */
  'today': []
}>()

const { locale } = useI18n()

// The week being shown (any date in it)
const date = defineModel<Date>('date', { required: true })
const referenceDate = computed(() => new CalendarDate(date.value.getFullYear(), date.value.getMonth() + 1, date.value.getDate()))

// Compute the start of the week, `offset` weeks away from the reference date
function weekStartFor(offset: number) {
  const base = referenceDate.value.add({ weeks: offset })
  const dayOfWeek = base.toDate(getLocalTimeZone()).getDay()
  const diff = props.weekStartsOn === 1
    ? (dayOfWeek === 0 ? -6 : 1 - dayOfWeek) // Monday start
    : -dayOfWeek // Sunday start
  return base.add({ days: diff })
}

const weekStart = computed(() => weekStartFor(0))

// Generate array of 7 days for the week `offset` weeks away
function daysFor(offset: number) {
  const days = []
  for (let i = 0; i < 7; i++) {
    const date = weekStartFor(offset).add({ days: i })
    days.push({
      date,
      day: date.day,
      weekday: new Intl.DateTimeFormat(locale.value, { weekday: 'short' }).format(date.toDate(getLocalTimeZone())),
      weekdayShort: new Intl.DateTimeFormat(locale.value, { weekday: 'narrow' }).format(date.toDate(getLocalTimeZone())),
      jsDate: date.toDate(getLocalTimeZone()),
    })
  }
  return days
}

// prev · current · next — the neighbours peek in while dragging (#2515)
// Keyed by week start, not position, so a step keeps the two staying weeks'
// day cells and builds only one new week (#3917).
const panels = computed(() => [-1, 0, 1].map(offset => ({ offset, key: weekStartFor(offset).toString(), days: daysFor(offset) })))

// Format week label for header (like "December 2025")
const weekLabel = computed(() => {
  const start = weekStart.value
  const end = start.add({ days: 6 })
  const startDate = start.toDate(getLocalTimeZone())
  const endDate = end.toDate(getLocalTimeZone())

  const monthYear = new Intl.DateTimeFormat(locale.value, { month: 'long', year: 'numeric' })

  // If same month, show "December 2025"
  if (start.month === end.month) {
    return monthYear.format(startDate)
  }
  // If different months, show "Dec - Jan 2025" or "Dec 2024 - Jan 2025"
  const startMonth = new Intl.DateTimeFormat(locale.value, { month: 'short' }).format(startDate)
  const endMonthYear = new Intl.DateTimeFormat(locale.value, { month: 'short', year: 'numeric' }).format(endDate)
  return `${startMonth} - ${endMonthYear}`
})

// Navigation
function showWeek(d: DateValue) {
  date.value = d.toDate(getLocalTimeZone())
}

const prevWeek = () => showWeek(referenceDate.value.subtract({ weeks: 1 }))
const nextWeek = () => showWeek(referenceDate.value.add({ weeks: 1 }))

// Horizontal swipe on the strip: the panels follow the finger, then slide to
// the next/previous week or spring back. Vertical drags pass through to the
// page (touch-action: pan-y) (#2485, #2515)
const swipeEl = ref<HTMLElement | null>(null)
// Keep the strip's height for good, so the page doesn't jump on a swipe (#3924);
// measured again when holdKey changes (#4516)
useHoldHeight(swipeEl, () => props.holdKey)
const trackEl = ref<HTMLElement | null>(null)
const { slide } = useSlideSwipe(swipeEl, {
  track: trackEl,
  onNext: nextWeek,
  onPrev: prevWeek,
})

function goToToday() {
  date.value = new Date()
}

function onLabelClick() {
  goToToday()
  emit('today')
}

function isToday(day: { date: DateValue }): boolean {
  const todayDate = today(getLocalTimeZone())
  return day.date.compare(todayDate) === 0
}

function isHighlighted(day: { jsDate: Date }): boolean {
  return !!props.selectedDate && isSameDay(day.jsDate, props.selectedDate)
}

// Check if a date is the creating date
function isActiveDate(day: { jsDate: Date }): boolean {
  return !!props.activeDate && isSameDay(day.jsDate, props.activeDate)
}

function isDayDisabled(day: { jsDate: Date }): boolean {
  return props.isDateDisabled?.(day.jsDate) ?? false
}

function onDayClick(day: { date: DateValue, jsDate: Date }) {
  // Click toggles date selection
  emit('select', day.jsDate)
}

// Size classes
const sizeClasses = computed(() => {
  switch (props.size) {
    case 'sm':
      return {
        header: 'text-sm',
        weekday: 'text-xs',
        day: 'text-lg',
        cell: 'py-2',
      }
    case 'md':
      return {
        header: 'text-base',
        weekday: 'text-xs',
        day: 'text-xl',
        cell: 'py-3',
      }
    case 'lg':
    default:
      return {
        header: 'text-lg',
        weekday: 'text-sm',
        day: 'text-2xl',
        cell: 'py-4',
      }
  }
})
</script>

<template>
  <div class="flex flex-col touch-pan-y">
    <!-- Header: Nav + Month Label (calendar style); #header-start / #header-end sit at the edges (#4516) -->
    <!-- min-h-9: same row height as Month.vue, so the edge controls don't jump on fold (#4586) -->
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
          :aria-label="t('calendar.week.previousWeek')"
          @click="slide('prev')"
        />
        <UButton
          variant="ghost"
          color="neutral"
          :class="['font-medium', sizeClasses.header]"
          :title="t('calendar.week.today')"
          @click="onLabelClick"
        >
          {{ weekLabel }}
        </UButton>
        <UButton
          icon="i-lucide-chevrons-right"
          variant="ghost"
          color="neutral"
          size="sm"
          :aria-label="t('calendar.week.nextWeek')"
          @click="slide('next')"
        />
      </div>
      <div class="flex justify-end">
        <slot name="header-end" />
      </div>
    </div>

    <!-- Days Grid -->
    <div ref="swipeEl" class="overflow-hidden touch-pan-y pb-5 -mb-5">
    <div class="flex" ref="trackEl" style="transform: translateX(-100%)">
    <div
      v-for="panel in panels"
      :key="panel.key"
      class="grid grid-cols-7 gap-2 min-w-full shrink-0"
      :inert="panel.offset !== 0 || undefined"
      :aria-hidden="panel.offset !== 0 || undefined"
    >
      <!-- Wrapper keeps the day-action slot a SIBLING of the clickable day
           cell — a role="button" cell containing a real <button> is a nested
           interactive control (axe serious). -->
      <div
        v-for="day in panel.days"
        :key="day.date.toString()"
        class="group relative"
      >
      <div
        class="flex flex-col items-center cursor-pointer rounded-lg transition-all duration-150 px-1"
        :class="[
          sizeClasses.cell,
          isDayDisabled(day)
            ? 'opacity-40'
            : 'hover:bg-elevated',
          isActiveDate(day)
            ? 'bg-elevated shadow-md'
            : isHighlighted(day) && 'bg-elevated shadow-sm',
        ]"
        role="button"
        :tabindex="isDayDisabled(day) ? -1 : 0"
        @click="onDayClick(day)"
        @keydown.enter.prevent="onDayClick(day)"
        @keydown.space.prevent="onDayClick(day)"
      >
        <!-- Weekday label -->
        <span :class="['text-muted uppercase tracking-wider font-medium', sizeClasses.weekday]">
          {{ day.weekdayShort }}
        </span>

        <!-- Day number -->
        <span
          :class="[
            'font-medium transition-colors',
            sizeClasses.day,
            isDayDisabled(day)
              ? 'text-muted line-through'
              : isToday(day) ? 'text-primary' : 'text-default',
          ]"
        >
          {{ day.day }}
        </span>

        <!-- Slot for indicators -->
        <slot name="day" :day="day.date" :js-date="day.jsDate">
          <div class="mt-1 min-h-[8px]" />
        </slot>
      </div>

        <!-- Per-day action (e.g. hover add tab); sibling of the clickable cell so no
             interactive control nests inside the role="button" cell -->
        <slot name="day-action" :day="day.date" :js-date="day.jsDate" :weekday="day.weekdayShort" :day-number="day.day" />
      </div>
    </div>
    </div>
    </div>
  </div>
</template>
