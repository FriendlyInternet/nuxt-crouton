<script setup lang="ts">
/**
 * Editor UnsavedBar (#4743)
 *
 * A bottom bar on the editor screen itself, shown while the live copy differs
 * from the saved content — so Throw away + Save are visible on a phone too
 * (the user pill is not). The parent decides when to show it and what the
 * buttons do.
 *
 * @example
 * <CroutonPagesEditorUnsavedBar
 *   v-if="isUnsaved"
 *   :is-saving="isSaving"
 *   @throw-away="showThrowAwayConfirm = true"
 *   @save="handleSubmit()"
 * />
 */
const props = withDefaults(defineProps<{
  isSaving?: boolean
}>(), {
  isSaving: false,
})

const emit = defineEmits<{
  'throw-away': []
  'save': []
}>()

const { t } = useT()

const unsavedActions = computed(() => [
  { label: t('pages.editor.throwAway'), color: 'neutral' as const, variant: 'outline' as const, loading: false, review: 'editor-throw-away', onClick: () => { emit('throw-away') } },
  { label: t('common.save'), color: 'neutral' as const, variant: 'solid' as const, loading: props.isSaving, review: 'editor-unsaved-save', onClick: () => { emit('save') } }
])
</script>

<template>
  <div
    class="shrink-0 flex flex-wrap items-center gap-2 border-t border-warning/40 bg-warning/10 px-3 py-2 pb-[max(0.5rem,env(safe-area-inset-bottom))]"
    role="status"
    data-review="editor-unsaved-bar"
  >
    <UIcon name="i-lucide-circle-alert" class="size-4 shrink-0 text-warning" aria-hidden="true" />
    <span class="min-w-0 flex-1 text-sm font-medium">{{ t('pages.editor.unsavedTitle') }}</span>
    <div class="flex shrink-0 items-center gap-2 ms-auto">
      <UButton
        v-for="(a, i) in unsavedActions"
        :key="i"
        type="button"
        size="sm"
        :label="a.label"
        :color="a.color"
        :variant="a.variant"
        :loading="a.loading"
        :data-review="a.review"
        @click="a.onClick"
      />
    </div>
  </div>
</template>
