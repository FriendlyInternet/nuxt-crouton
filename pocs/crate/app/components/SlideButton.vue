<script setup lang="ts">
// Slide-over button (#5804): tap = tap, a sideways slide reports the position
// across the button (0..1). The rule lives in ~/utils/slide-gesture.ts.
// VueUse's usePointerSwipe was checked first: its 50 px default threshold, no
// across-the-button position and no tap suppression don't fit, so pointer
// events are wired here with useEventListener + setPointerCapture.
import { createSlideGesture, type SlideEvent } from '~/utils/slide-gesture'

const props = withDefaults(defineProps<{
  label: string
  progress?: number
  segments?: number
}>(), { progress: 0, segments: 1 })

const emit = defineEmits<{
  tap: []
  slide: [position: number]
  'slide-end': []
}>()

const root = ref<HTMLElement | null>(null)
const sliding = ref(false)
const gesture = createSlideGesture({ threshold: 10 })

function dispatch(events: SlideEvent[]) {
  for (const e of events) {
    if (e.type === 'slide-start') sliding.value = true
    else if (e.type === 'position') emit('slide', e.value)
    else if (e.type === 'slide-end') {
      sliding.value = false
      emit('slide-end')
    }
    else if (e.type === 'tap') emit('tap')
  }
}

useEventListener(root, 'pointerdown', (e: PointerEvent) => {
  if (e.button !== 0 || !root.value) return
  const rect = root.value.getBoundingClientRect()
  root.value.setPointerCapture(e.pointerId)
  dispatch(gesture.down(e.clientX, e.clientY, rect.width, rect.left))
})
useEventListener(root, 'pointermove', (e: PointerEvent) => dispatch(gesture.move(e.clientX, e.clientY)))
useEventListener(root, 'pointerup', () => dispatch(gesture.up()))
useEventListener(root, 'pointercancel', () => dispatch(gesture.cancel()))

// Keyboard activation (Enter/Space) arrives as a click with detail 0.
function onClick(e: MouseEvent) {
  if (e.detail === 0) emit('tap')
}

const fill = computed(() => `${Math.min(1, Math.max(0, props.progress)) * 100}%`)
const marks = computed(() => Array.from({ length: Math.max(0, props.segments - 1) }, (_, i) => `${((i + 1) / props.segments) * 100}%`))
</script>

<template>
  <div
    ref="root"
    class="slide-button relative select-none"
    style="touch-action: pan-y"
  >
    <UButton
      block
      size="xl"
      color="neutral"
      variant="subtle"
      class="relative overflow-hidden"
      :aria-label="label"
      @click="onClick"
    >
      <div
        class="absolute inset-y-0 left-0 bg-primary/30 pointer-events-none"
        :style="{ width: fill }"
      />
      <div
        v-for="left in marks"
        :key="left"
        class="absolute inset-y-2 w-px bg-default/40 pointer-events-none"
        :style="{ left }"
      />
      <span class="relative truncate">{{ label }}</span>
    </UButton>
  </div>
</template>
