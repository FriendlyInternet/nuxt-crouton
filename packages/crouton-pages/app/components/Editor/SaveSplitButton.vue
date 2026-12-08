<script setup lang="ts">
/**
 * Save split button (#4743) — the edit-mode Save in the editor toolbar.
 *
 * A dot + solid while the live copy is unsaved; quiet (neutral outline) but
 * still clickable when nothing is unsaved. The arrow opens:
 * "Not saved yet" · Save · Reset to last save.
 *
 * @example
 * <CroutonPagesEditorSaveSplitButton
 *   :unsaved="unsaved"
 *   :is-saving="isSaving"
 *   @save="save"
 *   @reset-to-save="resetToSave"
 * />
 */
interface Props {
  /** Whether the save action is in progress */
  isSaving: boolean
  /** The live copy differs from the saved page: a dot on Save + a loud Save */
  unsaved?: boolean
}

const props = withDefaults(defineProps<Props>(), {
  unsaved: false
})

const emit = defineEmits<{
  'save': []
  'reset-to-save': []
}>()

const { t } = useT()

// "Not saved yet" heading (only while unsaved), Save, and "Reset to last save"
// (disabled when there is nothing to reset).
const saveMenuItems = computed(() => {
  const items: any[] = []
  if (props.unsaved) items.push({ type: 'label', label: t('pages.editor.notSavedYet') })
  items.push(
    { label: t('common.save'), icon: 'i-lucide-save', onSelect: () => emit('save') },
    { label: t('pages.editor.resetToLastSave'), icon: 'i-lucide-undo-2', color: 'error', disabled: !props.unsaved, onSelect: () => emit('reset-to-save') }
  )
  return [items]
})
</script>

<template>
  <UFieldGroup class="shrink-0" size="xs">
    <UChip :show="unsaved" color="warning" size="md" inset data-review="editor-not-saved">
      <UButton
        type="submit"
        :variant="unsaved ? 'solid' : 'outline'"
        :color="unsaved ? 'primary' : 'neutral'"
        icon="i-lucide-save"
        :loading="isSaving"
        :aria-label="t('common.save')"
      >
        <span class="hidden @md:inline">{{ t('common.save') }}</span>
      </UButton>
    </UChip>
    <UDropdownMenu :items="saveMenuItems" :content="{ align: 'end' }">
      <UButton
        type="button"
        :variant="unsaved ? 'solid' : 'outline'"
        :color="unsaved ? 'primary' : 'neutral'"
        icon="i-lucide-chevron-down"
        :aria-label="t('common.more', 'More')"
        data-review="editor-save-menu"
      />
    </UDropdownMenu>
  </UFieldGroup>
</template>
