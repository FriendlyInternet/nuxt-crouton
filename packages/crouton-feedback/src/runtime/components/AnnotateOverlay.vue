<script setup lang="ts">
import { ref, watch } from 'vue'
import { useToast, useRuntimeConfig } from '#imports'
import { useAnnotate } from '../composables/useAnnotate'
import { DEFAULT_NOTE_TARGET, NOTE_TARGET_ITEMS, noteTargetHint, targetToSend } from '../overlay/noteTarget'
import type { NoteTarget } from '../overlay/noteTarget'

/**
 * Annotate overlay — the highlight outline + comment panel for the Annotate
 * tool. Built on Nuxt UI 4 (UTextarea/UButton); the pure capture helpers
 * (overlay/capture.ts) are reused unchanged. Mounted into the host app's context
 * by `plugins/tools/annotate.client.ts`. Messages go through the host app's
 * `useToast()` — a hand-built toast's classes aren't in any app's Tailwind scan (#5375).
 */
const { selecting, hover, panel, sending, closePanel, send } = useAnnotate()
// Called here, in setup: useToast() uses inject(), which does not work after an await.
const toast = useToast()

// Only a per-PR preview build shows the This PR / New ticket switch (#5433).
const preview = useRuntimeConfig().public.croutonFeedbackPreview === true

const text = ref('')
const choice = ref<NoteTarget>(DEFAULT_NOTE_TARGET)
watch(panel, (p) => {
  if (p) {
    text.value = ''
    choice.value = DEFAULT_NOTE_TARGET
  }
})

function onSend(): void {
  if (text.value.trim()) send(text.value, t => toast.add(t), targetToSend(preview, choice.value))
}
</script>

<template>
  <div data-feedback-overlay>
    <!-- hover / selected highlight -->
    <div
      v-if="(selecting || panel) && hover"
      class="pointer-events-none fixed rounded-sm bg-primary/10 ring-2 ring-primary transition-all duration-75"
      :style="{ left: `${hover.x}px`, top: `${hover.y}px`, width: `${hover.width}px`, height: `${hover.height}px`, zIndex: 2147483640 }"
    />

    <!-- comment panel -->
    <div
      v-if="panel"
      class="fixed w-72"
      :style="{ left: `${panel.left}px`, top: `${panel.top}px`, zIndex: 2147483647 }"
    >
      <div class="rounded-xl bg-default p-3 shadow-xl ring ring-default">
        <p class="mb-2 text-xs text-muted">
          Comment · <code class="break-all text-primary">{{ panel.file }}</code>
        </p>
        <UTextarea
          v-model="text"
          :rows="3"
          autofocus
          autoresize
          placeholder="What should change here?"
          class="w-full"
        />
        <div v-if="preview" class="mt-2">
          <UTabs v-model="choice" :items="NOTE_TARGET_ITEMS" size="xs" :content="false" class="w-full" />
          <p class="mt-1 text-xs text-muted">
            {{ noteTargetHint(choice) }}
          </p>
        </div>
        <div class="mt-2 flex justify-end gap-2">
          <UButton color="neutral" variant="ghost" size="sm" :disabled="sending" @click="closePanel">
            Cancel
          </UButton>
          <UButton color="primary" size="sm" :loading="sending" @click="onSend">
            Send
          </UButton>
        </div>
      </div>
    </div>
  </div>
</template>
