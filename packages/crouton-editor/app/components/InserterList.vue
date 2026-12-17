<script setup lang="ts">
/**
 * The grouped block list inside CroutonEditorBlocks' phone sheet (#4614).
 * Presentational only: CroutonEditorBlocks owns the search, grouping and insert.
 *
 * With `holdable` (#5188), a ~400 ms press on a tile emits `hold(item, pointerEvent)`
 * instead of `choose`, so the parent can hand the finger over to a drag. Off by default:
 * a short tap always chooses.
 */
import { ref } from 'vue'
import { onLongPress } from '@vueuse/core'
import type { BlockInserterGroup, BlockSuggestionItem } from '../utils/block-inserter'

const props = defineProps<{
  groups: BlockInserterGroup[]
  emptyLabel: string
  holdable?: boolean
}>()

const emit = defineEmits<{
  choose: [item: BlockSuggestionItem]
  hold: [item: BlockSuggestionItem, event: PointerEvent]
}>()

const listEl = ref<HTMLElement | null>(null)
// A long press must never also choose: the click that follows it is swallowed.
let pressWasLong = false

// #5418 diagnostic — remove in Part 2: one readable console line per tap event
function dbgLog(event: string, extra: Record<string, unknown> = {}) { // #5418 diagnostic — remove in Part 2
  try { // #5418 diagnostic — remove in Part 2
    console.info('[layout-write #5418] ' + JSON.stringify({ t: Math.round(performance.now()), event, ...extra })) // #5418 diagnostic — remove in Part 2
  } catch { /* never break the sheet */ } // #5418 diagnostic — remove in Part 2
} // #5418 diagnostic — remove in Part 2
function dbgPointer(event: string, e: Event) { // #5418 diagnostic — remove in Part 2
  const p = e as PointerEvent // #5418 diagnostic — remove in Part 2
  const command = (e.target as Element | null)?.closest?.<HTMLElement>('[data-inserter-command]')?.dataset.inserterCommand // #5418 diagnostic — remove in Part 2
  dbgLog(event, { pointerType: p.pointerType, command, clientX: p.clientX, clientY: p.clientY, isTrusted: e.isTrusted }) // #5418 diagnostic — remove in Part 2
} // #5418 diagnostic — remove in Part 2

onLongPress(listEl, (e) => {
  dbgLog('long-press', { holdable: !!props.holdable }) // #5418 diagnostic — remove in Part 2
  if (!props.holdable) return
  const command = (e.target as Element | null)?.closest<HTMLElement>('[data-inserter-command]')?.dataset.inserterCommand
  const item = props.groups.flatMap(g => g.items).find(i => i.command === command)
  if (!item) return
  pressWasLong = true
  emit('hold', item, e)
}, {
  delay: 400,
  distanceThreshold: 8,
  onMouseUp: (_duration, _distance, isLong) => {
    dbgLog('press-end', { duration: _duration, distance: _distance, isLong }) // #5418 diagnostic — remove in Part 2
    if (isLong && props.holdable) pressWasLong = true
  },
})

function onPointerDown(e: PointerEvent) {
  dbgPointer('pointerdown', e) // #5418 diagnostic — remove in Part 2
  pressWasLong = false
}

function onTileClick(item: BlockSuggestionItem) {
  dbgLog('tile-click', { command: item.command, swallowed: pressWasLong }) // #5418 diagnostic — remove in Part 2
  if (pressWasLong) {
    pressWasLong = false
    return
  }
  emit('choose', item)
}
</script>

<template>
  <div
    ref="listEl"
    class="contents"
    @pointerdown="onPointerDown"
    @pointerup="dbgPointer('pointerup', $event) /* #5418 diagnostic — remove in Part 2 */"
    @pointercancel="dbgPointer('pointercancel', $event) /* #5418 diagnostic — remove in Part 2 */"
    @click.capture="dbgPointer('click', $event) /* #5418 diagnostic — remove in Part 2 */"
  >
    <div
      v-for="group in groups"
      :key="group.category"
      role="group"
      :aria-label="group.category"
    >
      <p class="px-1 pt-2 pb-1 text-xs font-medium uppercase tracking-wider text-muted">
        {{ group.category }}
      </p>
      <UButton
        v-for="item in group.items"
        :key="item.command"
        color="neutral"
        variant="ghost"
        block
        class="min-h-11 justify-start gap-3 px-1 py-2 text-start"
        :class="holdable ? 'select-none [-webkit-touch-callout:none]' : ''"
        :data-inserter-command="item.command"
        @click="onTileClick(item)"
        @contextmenu="holdable && $event.preventDefault()"
      >
        <span class="size-9 shrink-0 flex items-center justify-center rounded-lg border border-default bg-elevated">
          <UIcon
            :name="item.icon || 'i-lucide-square'"
            class="size-5 text-muted"
          />
        </span>
        <span class="min-w-0">
          <span class="block text-sm text-highlighted">{{ item.label }}</span>
          <span
            v-if="item.description"
            class="block text-xs text-muted"
          >{{ item.description }}</span>
        </span>
      </UButton>
    </div>
    <p
      v-if="groups.length === 0"
      class="py-6 text-center text-sm text-muted"
    >
      {{ emptyLabel }}
    </p>
  </div>
</template>
