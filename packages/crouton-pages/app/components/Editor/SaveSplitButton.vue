<script setup lang="ts">
/**
 * Save split button (#4743) — the edit-mode Save in the editor toolbar.
 *
 * A dot + solid while the page has unsaved changes; quiet (neutral outline) but
 * still clickable when nothing is unsaved. The arrow opens:
 * "Not saved yet" · Save · Reset to last save — and, when Activité (crouton-events)
 * is installed, a last group with History (#4935). The split button only shows
 * for a saved page (update mode), so History never appears for a new page.
 *
 * @example
 * <CroutonPagesEditorSaveSplitButton
 *   :unsaved="unsaved"
 *   :is-saving="isSaving"
 *   @save="save"
 *   @reset-to-save="resetToSave"
 *   @show-history="showHistory = true"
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
  'show-history': []
}>()

const { t } = useT()

// History reads the Activité log, so it is only offered when that app is installed
const showHistory = useCroutonApps().hasApp('events')

// "Not saved yet" heading (only while unsaved), Save, and "Reset to last save"
// (disabled when there is nothing to reset).
const saveMenuItems = computed(() => {
  const items: any[] = []
  if (props.unsaved) items.push({ type: 'label', label: t('pages.editor.notSavedYet') })
  items.push(
    { label: t('common.save'), icon: 'i-lucide-save', onSelect: () => emit('save') },
    { label: t('pages.editor.resetToLastSave'), icon: 'i-lucide-undo-2', color: 'error', disabled: !props.unsaved, onSelect: () => emit('reset-to-save') }
  )
  if (!showHistory) return [items]
  // A second group: the dropdown draws the separator above History
  return [items, [{ label: t('pages.editor.history'), icon: 'i-lucide-history', onSelect: () => emit('show-history') }]]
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
