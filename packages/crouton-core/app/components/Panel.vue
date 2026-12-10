<!-- CroutonPanel — the shared side panel (#4988); record forms (Form.vue, #5047) and
     folded blocks both use it. Stacks by open order (no inline z-index, no step-down). -->
<template>
  <USlideover
    v-model:open="open"
    :title="title"
    :description="description"
    :side="side"
    :portal="portal"
    :close="false"
    :ui="panelUi"
    :class="[
      `crouton-slideover-level-${level}`,
      expanded ? 'crouton-slideover-expanded' : ''
    ]"
    @after:leave="emit('after:leave')"
  >
    <template #actions>
      <div class="flex items-center gap-2 ml-auto">
        <slot name="actions" />

        <UButton
          :icon="expanded ? 'i-lucide-minimize-2' : 'i-lucide-maximize-2'"
          variant="ghost"
          color="neutral"
          size="xs"
          class="hidden md:inline-flex"
          :title="expanded ? t('form.collapse') : t('form.expand')"
          @click.stop="expanded = !expanded"
        />

        <!-- Main action (Form.vue puts Save here), between Expand and ✕ -->
        <slot name="primary" />

        <UButton
          icon="i-lucide-x"
          variant="ghost"
          color="neutral"
          size="xs"
          :title="t('form.close')"
          @click.stop="open = false"
        />
      </div>
    </template>

    <template #body>
      <slot name="body" />
    </template>
  </USlideover>
</template>

<script setup lang="ts">
const open = defineModel<boolean>('open')
const expanded = defineModel<boolean>('expanded', { default: false })

const props = withDefaults(defineProps<{
  /** Panel title in the header. */
  title: string
  /** Optional description under the title (screen-reader only on phones). */
  description?: string
  /** Side the panel slides in from (default right). */
  side?: 'top' | 'right' | 'bottom' | 'left'
  /** Position in the panel stack; sets the `crouton-slideover-level-N` class. */
  level?: number
  /** Where the panel teleports to (default true = page body). */
  portal?: boolean | string | HTMLElement
}>(), {
  description: undefined,
  side: 'right',
  level: 0,
  portal: true
})

const emit = defineEmits<{
  'after:leave': []
}>()

const { t } = useT()

// Body padding: always give the sm: value, or Nuxt UI's own `sm:p-6` survives the merge.
// `--crouton-panel-pad` mirrors it so `CroutonSubBar flush` can bleed to the panel edges.
const baseTransition = 'transition-[width,max-width,left,right] duration-[400ms] ease-in-out'
const header = 'flex items-center gap-1.5 px-4 py-2 sm:p-4 sm:px-6 sm:min-h-16 border-b border-gray-200 dark:border-gray-700'
// Phones: the description repeats the title — keep it for screen readers only
const descriptionUi = 'sr-only sm:not-sr-only'

// Right/collapsed and expanded classes record forms have always used
const panelUi = computed(() => {
  if (expanded.value) {
    return {
      content: `fixed inset-0 w-screen max-w-none ${baseTransition}`,
      overlay: 'fixed inset-0 bg-gray-900/80 backdrop-blur-sm transition-opacity duration-300',
      body: `flex-1 overflow-y-auto p-4 sm:p-4 [--crouton-panel-pad:1rem] sm:[--crouton-panel-pad:1rem] ${baseTransition}`,
      header,
      description: descriptionUi
    }
  }
  const inner = {
    body: `flex-1 overflow-y-auto p-3 sm:p-4 [--crouton-panel-pad:0.75rem] sm:[--crouton-panel-pad:1rem] ${baseTransition}`,
    header,
    description: descriptionUi
  }
  if (props.side === 'right') {
    return { content: `fixed right-0 inset-y-0 w-full max-w-2xl ${baseTransition}`, ...inner }
  }
  // Other sides keep USlideover's own side classes
  return inner
})
</script>
