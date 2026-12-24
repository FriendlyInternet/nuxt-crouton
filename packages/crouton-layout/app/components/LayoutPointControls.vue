<script setup lang="ts">
/**
 * CroutonLayoutPointControls (#5642) — the line under the layout editor's preview: what a
 * change does here (`text`), and at a breakpoint point a number field that moves it
 * (`move`, on Enter / blur / − / +) and « Remove this breakpoint » (`remove`).
 *
 * When a typed value did not move the point (the host's `point` is unchanged after `move`)
 * the field remounts, so it shows the point again.
 */
import { nextTick, ref } from 'vue'

const props = defineProps<{
  /** What a change does here (`useLayoutWidthEdit().panelText`). */
  text: string
  /** The point the slider is on, or null (no field, no remove button). */
  point: number | null
}>()
const emit = defineEmits<{ move: [value: number], remove: [] }>()

const { t } = useT()

/** Re-mounts the number field when a typed value did not move the point, so it shows the point again. */
const inputKey = ref(0)
/** The number field: move the point here. An unchanged value moves nothing. */
async function onMovePoint(value: number | null | undefined) {
  if (props.point == null || value == null || Number.isNaN(value)) return
  const before = props.point
  emit('move', value)
  await nextTick()
  if (props.point === before) inputKey.value++
}
</script>

<template>
  <div class="flex flex-wrap items-center gap-2">
    <span
      class="text-xs text-muted"
      data-testid="bp-panel-text"
    >{{ text }}</span>
    <div
      v-if="point != null"
      class="ml-auto flex items-center gap-2"
    >
      <!-- runtime-cost-ok: inputKey bumps only when a typed value did not move the point; the field must remount to show the point again -->
      <UInputNumber
        :key="inputKey"
        :model-value="point"
        :min="320"
        :max="959"
        :step="1"
        size="xs"
        class="w-28"
        :aria-label="t('layout.editor.pointWidth')"
        data-testid="bp-point-width"
        @update:model-value="onMovePoint"
      />
      <UButton
        icon="i-lucide-trash-2"
        :label="t('layout.editor.removePoint')"
        size="xs"
        color="neutral"
        variant="ghost"
        data-testid="bp-remove-point"
        @click="emit('remove')"
      />
    </div>
  </div>
</template>
