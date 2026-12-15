<script setup lang="ts">
/**
 * Unsaved card (#5025) — sits on top of the page editor's History panel while something is
 * unsaved: what changed since the last save (field + locale, « old » → « new » for title,
 * slug and SEO title), with Save and Reset to last save.
 *
 * @example
 * <CroutonPagesEditorUnsavedCard
 *   :changes="unsavedChanges"
 *   :is-saving="isSaving"
 *   @save="formRef?.submit()"
 *   @reset-to-save="showThrowAwayConfirm = true"
 * />
 */
import type { PageUnsavedChange } from '../../utils/page-unsaved'

interface Props {
  /** The unsaved changes (`listPageUnsavedChanges`) */
  changes: PageUnsavedChange[]
  /** Whether the save action is in progress */
  isSaving?: boolean
}

withDefaults(defineProps<Props>(), { isSaving: false })

const emit = defineEmits<{
  'save': []
  'reset-to-save': []
}>()

const { t } = useT()
const { locale } = useI18n()

// "version du 9 déc. 18:02 restaurée" (#5070) — same format as the restore confirm
function restoredDate(value: string | number): string {
  return new Date(value).toLocaleString(locale.value, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })
}

// Field → label key; most fields have a `pages.fields.<field>` label
const FIELD_LABEL_KEYS: Record<string, string> = {
  parentId: 'pages.fields.parent',
  hideNav: 'pages.editor.chromeHideNav',
  hideAuthControls: 'pages.editor.chromeHideAuth',
}
function fieldLabel(field: string): string {
  return t(FIELD_LABEL_KEYS[field] ?? `pages.fields.${field}`)
}
</script>

<template>
  <div class="rounded-lg border border-primary p-3 space-y-2" data-review="history-unsaved-card">
    <div>
      <p class="text-sm font-medium">{{ t('pages.editor.unsavedChangesTitle') }}</p>
      <p class="text-xs text-muted">{{ t('pages.editor.unsavedChangesNow') }}</p>
    </div>
    <ul class="space-y-1 text-sm">
      <li
        v-for="change in changes"
        :key="`${change.field}-${change.locale ?? ''}`"
        class="flex flex-wrap items-center gap-1.5"
      >
        <span>{{ fieldLabel(change.field) }}</span>
        <UBadge v-if="change.locale" size="xs" variant="subtle" color="neutral">
          {{ change.locale.toUpperCase() }}
        </UBadge>
        <span v-if="change.restoredAt !== undefined" class="text-muted" data-review="history-unsaved-restored">
          {{ t('pages.editor.restoredVersionLine', { date: restoredDate(change.restoredAt) }) }}
        </span>
        <span v-if="change.to !== undefined" class="text-muted break-all">
          « {{ change.from }} » → « {{ change.to }} »
        </span>
      </li>
    </ul>
    <div class="flex flex-wrap gap-2 pt-1">
      <UButton size="sm" color="primary" icon="i-lucide-save" :loading="isSaving" @click="emit('save')">
        {{ t('common.save') }}
      </UButton>
      <UButton size="sm" color="error" variant="ghost" icon="i-lucide-undo-2" @click="emit('reset-to-save')">
        {{ t('pages.editor.resetToLastSave') }}
      </UButton>
    </div>
  </div>
</template>
