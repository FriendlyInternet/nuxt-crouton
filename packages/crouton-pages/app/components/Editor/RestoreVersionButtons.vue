<script setup lang="ts">
/**
 * « Restaurer cette version » buttons (#5070) — one per kept text copy of a History entry
 * (`metadata.versions`), with the language badge when the entry kept more than one.
 *
 * @example
 * <CroutonPagesEditorRestoreVersionButtons
 *   :versions="[['fr', 'v1']]"
 *   @restore="openRestoreConfirm"
 * />
 */
interface Props {
  /** `[locale, versionId]` pairs of the entry's kept copies */
  versions: Array<[string, string]>
}

defineProps<Props>()

const emit = defineEmits<{
  restore: [versionId: string]
}>()

const { t } = useT()
</script>

<template>
  <div v-if="versions.length" class="flex flex-wrap gap-1">
    <UButton
      v-for="[versionLocale, versionId] in versions"
      :key="versionId"
      size="xs"
      variant="ghost"
      color="neutral"
      icon="i-lucide-undo-2"
      data-review="history-restore-version"
      @click="emit('restore', versionId)"
    >
      {{ t('pages.editor.restoreVersion') }}
      <UBadge v-if="versions.length > 1" size="xs" variant="subtle" color="neutral">
        {{ versionLocale.toUpperCase() }}
      </UBadge>
    </UButton>
  </div>
</template>
