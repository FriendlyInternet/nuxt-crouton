<script setup lang="ts">
/**
 * CroutonLeaveConfirm — "you have unsaved changes" before leaving a screen (#5244).
 *
 * Opened only by `useLeaveGuard()` through Nuxt UI's `useOverlay()`, never mounted
 * by hand. A bottom sheet below `lg`, a centred modal at `lg`+. Answers through
 * `close`: 'save' (save and continue), 'discard' (leave without saving), 'stay'.
 *
 * No `open` prop / `update:open` emit is declared, so OverlayProvider's
 * `v-model:open` falls through to the root UModal/UDrawer. Every other way of
 * closing (Escape, tap outside, swiping the sheet down) arrives as
 * `update:open(false)` and answers 'stay' — the drawer never emits
 * `after:leave`, so without this the question would hang.
 */
import { useMediaQuery } from '@vueuse/core'
import type { LeaveAnswer } from '../composables/useLeaveGuard'

defineProps<{
  /** The screen being left, shown above the question */
  label: string
}>()

const emit = defineEmits<{
  close: [answer: LeaveAnswer]
}>()

const { t } = useT()
const wide = useMediaQuery('(min-width: 1024px)')

function answer(value: LeaveAnswer) {
  emit('close', value)
}

// A button already answered; a later close finds no waiting promise, so this is harmless
function onOpenChange(open: boolean) {
  if (!open) emit('close', 'stay')
}
</script>

<template>
  <UModal
    v-if="wide"
    :title="t('confirmation.unsavedChanges')"
    @update:open="onOpenChange"
  >
    <template #body>
      <p class="text-sm text-muted">
        {{ label }}
      </p>
      <p class="mt-1 text-sm text-default">
        {{ t('confirmation.leaveConfirm') }}
      </p>
    </template>
    <template #footer>
      <div class="flex w-full flex-row-reverse flex-wrap gap-2">
        <UButton
          color="primary"
          :label="t('confirmation.saveAndContinue')"
          data-answer="save"
          @click="answer('save')"
        />
        <UButton
          color="neutral"
          variant="outline"
          :label="t('confirmation.leaveWithoutSaving')"
          data-answer="discard"
          @click="answer('discard')"
        />
        <UButton
          color="neutral"
          variant="ghost"
          :label="t('confirmation.stay')"
          data-answer="stay"
          @click="answer('stay')"
        />
      </div>
    </template>
  </UModal>
  <UDrawer
    v-else
    direction="bottom"
    :title="t('confirmation.unsavedChanges')"
    @update:open="onOpenChange"
  >
    <template #body>
      <p class="text-sm text-muted">
        {{ label }}
      </p>
      <p class="mt-1 text-sm text-default">
        {{ t('confirmation.leaveConfirm') }}
      </p>
      <div class="mt-4 flex flex-col gap-2">
        <UButton
          block
          color="primary"
          :label="t('confirmation.saveAndContinue')"
          data-answer="save"
          @click="answer('save')"
        />
        <UButton
          block
          color="neutral"
          variant="outline"
          :label="t('confirmation.leaveWithoutSaving')"
          data-answer="discard"
          @click="answer('discard')"
        />
        <UButton
          block
          color="neutral"
          variant="ghost"
          :label="t('confirmation.stay')"
          data-answer="stay"
          @click="answer('stay')"
        />
      </div>
    </template>
  </UDrawer>
</template>
