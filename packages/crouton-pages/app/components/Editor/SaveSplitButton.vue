<script setup lang="ts">
/**
 * Save split button (#4743, #5025) — the edit-mode Save in the editor toolbar on a site
 * WITHOUT Activité (crouton-events). With Activité the toolbar shows a History icon
 * (carrying the "not saved yet" dot) and a plain Save instead, so this is not used there.
 *
 * A dot + solid while the page has unsaved changes — the only "not saved yet" place on
 * such a site; quiet (neutral outline) but still clickable when nothing is unsaved. The
 * arrow opens one item: Reset to last save (disabled when there is nothing to reset).
 *
 * @example
 * <CroutonPagesEditorSaveSplitButton
 *   :unsaved="unsaved"
 *   :is-saving="isSaving"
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
  'reset-to-save': []
}>()

const { t } = useT()

const saveMenuItems = computed(() => [[
  { label: t('pages.editor.resetToLastSave'), icon: 'i-lucide-undo-2', color: 'error' as const, disabled: !props.unsaved, onSelect: () => emit('reset-to-save') }
]])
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
