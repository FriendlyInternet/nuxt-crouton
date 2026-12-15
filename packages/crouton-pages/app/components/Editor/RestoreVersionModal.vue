<script setup lang="ts">
/**
 * « Restaurer cette version ? » confirm (#5070). Shows the kept copy's language, date and
 * the copy rendered like the « Aperçu » tab (read-only, scrolls inside the confirm; TipTap
 * JSON and HTML content alike) with Annuler / Restaurer; a gone copy or one equal to the saved text gets a
 * plain message and no Restaurer. The parent loads the copy and does the restore.
 *
 * @example
 * <CroutonPagesEditorRestoreVersionModal
 *   v-model:open="showRestoreConfirm"
 *   :state="restoreState"
 *   :version="restoreTarget"
 *   @confirm="confirmRestore"
 * />
 */
import type { KeptVersion, RestoreConfirmState } from '../../utils/page-restore'
import { contentPreviewPage } from '../../utils/preview-frame'

interface Props {
  /** What the confirm shows: loading, gone, already-saved or ready */
  state: RestoreConfirmState
  /** The loaded copy (ready / already-saved) */
  version?: KeptVersion | null
}

const props = withDefaults(defineProps<Props>(), { version: null })

/** The copy as the « Aperçu » tab renders it */
const previewPage = computed(() => contentPreviewPage(props.version?.content))

const open = defineModel<boolean>('open', { default: false })

const emit = defineEmits<{
  confirm: []
}>()

const { t } = useT()
const { locale } = useI18n()

const MESSAGE_KEYS: Partial<Record<RestoreConfirmState, string>> = {
  'gone': 'pages.editor.restoreVersionGone',
  'already-saved': 'pages.editor.restoreVersionAlreadySaved',
}

function formatDate(value: string | number): string {
  return new Date(value).toLocaleString(locale.value, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })
}
</script>

<template>
  <UModal v-model:open="open" :title="t('pages.editor.restoreVersionTitle')">
    <template #body>
      <div v-if="state === 'loading'" class="space-y-2">
        <USkeleton class="h-4 w-1/3" />
        <USkeleton class="h-12 w-full" />
      </div>
      <p v-else-if="MESSAGE_KEYS[state]" class="text-sm text-muted" :data-review="`history-restore-${state}`">
        {{ t(MESSAGE_KEYS[state]!) }}
      </p>
      <div v-else-if="version" class="space-y-2">
        <div class="flex flex-wrap items-center gap-1.5 text-sm">
          <UBadge size="xs" variant="subtle" color="neutral">
            {{ version.locale.toUpperCase() }}
          </UBadge>
          <span class="text-muted">{{ formatDate(version.createdAt) }}</span>
        </div>
        <div
          class="h-[50vh] max-h-[50vh] border border-default rounded-lg overflow-hidden flex flex-col"
          data-review="history-restore-preview"
        >
          <CroutonPagesEditorPreviewFrame :page="previewPage" :locale="version.locale" class="h-full" />
        </div>
      </div>
    </template>
    <template #footer>
      <div class="flex w-full justify-end gap-2">
        <UButton color="neutral" variant="ghost" @click="open = false">
          {{ t('common.cancel') }}
        </UButton>
        <UButton
          v-if="state === 'ready'"
          color="primary"
          icon="i-lucide-undo-2"
          data-review="history-restore-confirm"
          @click="emit('confirm')"
        >
          {{ t('pages.editor.restoreVersionAction') }}
        </UButton>
      </div>
    </template>
  </UModal>
</template>
