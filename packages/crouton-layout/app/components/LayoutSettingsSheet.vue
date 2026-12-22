<script setup lang="ts">
/**
 * CroutonLayoutSettingsSheet — where a layout block's settings open (#5546).
 *
 * Outside the layout box, so the box keeps its width:
 *   • below 1024 px a bottom `UDrawer` (half the screen, drag up for full height),
 *   • from 1024 px a right `USlideover`.
 * Both are non-modal with no overlay, and nothing outside closes them
 * (`onInteractOutside` is prevented): a tap in the Blocks tab or on « + » keeps the
 * selected block, so an added block still lands beside it. Esc, ✕ and a flick down
 * still close. While it slides away it keeps the last title.
 *
 * Internal to crouton-layout (not in the manifest).
 */
import { ref, watch } from 'vue'
import { useMediaQuery } from '@vueuse/core'
import type { ButtonProps } from '@nuxt/ui'

const props = defineProps<{
  /** The selected block's name, shown as the sheet's title. */
  title: string
}>()

const open = defineModel<boolean>('open', { default: false })

const { t } = useT()

// Same drawer/desktop switch as crouton-core's LeaveConfirm.vue.
const wide = useMediaQuery('(min-width: 1024px)')

// Keep the last title while the sheet closes: it never shows another block's name.
const shownTitle = ref(props.title)
watch(
  () => [open.value, props.title] as const,
  () => {
    if (open.value && props.title) shownTitle.value = props.title
  },
)

// Starts at half height every time it opens (without a bound snap point the first drag goes the wrong way).
const snap = ref<number | string | null>(0.5)
watch(open, (v) => {
  if (v) snap.value = 0.5
})

// Nothing outside closes the sheet — not a tap, not focus moving out.
const content = { onInteractOutside: (e: Event) => e.preventDefault() }
// The ✕ is the sheet's own; its label is bound onto the button (not in ButtonProps' type).
const close = { 'aria-label': t('layout.block.closeConfig') } as ButtonProps
</script>

<template>
  <USlideover
    v-if="wide"
    v-model:open="open"
    side="right"
    :title="shownTitle"
    :overlay="false"
    :modal="false"
    :content="content"
    :close="close"
    :ui="{ content: 'sm:max-w-sm' }"
  >
    <template #body>
      <slot />
    </template>
  </USlideover>
  <UDrawer
    v-else
    v-model:open="open"
    v-model:active-snap-point="snap"
    direction="bottom"
    :snap-points="[0.5, 1]"
    handle
    :title="shownTitle"
    :overlay="false"
    :modal="false"
    :content="content"
    :close="close"
    :ui="{ content: 'pb-(--crouton-pill-space)' }"
  >
    <template #body>
      <slot />
    </template>
  </UDrawer>
</template>
