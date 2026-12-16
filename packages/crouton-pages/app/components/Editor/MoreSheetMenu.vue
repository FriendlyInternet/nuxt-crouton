<script setup lang="ts">
/**
 * PageEditor ⋯ sheet — the menu screen (#5196)
 *
 * The first screen of the phone ⋯ bottom sheet in the editor toolbar:
 * status (with a line saying what it means) · visibility (each option with who
 * sees it) · actions · delete. Rows are built by `CroutonPagesEditorToolbar`;
 * a tap emits `pick` with the row and the toolbar decides whether the sheet closes.
 *
 * @example
 * <CroutonPagesEditorMoreSheetMenu
 *   :status="status"
 *   :status-buttons="sheetStatusButtons"
 *   :visibility-rows="sheetVisibilityRows"
 *   :action-rows="sheetActionRows"
 *   @pick="pick"
 * />
 */
interface MoreSheetRow {
  key: string
  label: string
  icon: string
  color: any
  variant: any
  class?: string
  hint?: string
  trailingIcon?: string
  disabled?: boolean
  closes?: boolean
  onSelect: () => void
}

defineProps<{
  /** Current page status — picks the line under the status buttons */
  status: string
  statusButtons: MoreSheetRow[]
  visibilityRows: MoreSheetRow[]
  actionRows: MoreSheetRow[]
}>()

const emit = defineEmits<{
  pick: [row: MoreSheetRow]
}>()

const { t } = useT()
</script>

<template>
  <!-- Status — the line below follows the choice -->
  <div class="flex flex-col gap-1.5">
    <p class="text-xs font-medium text-muted">{{ t('pages.moreSheet.status') }}</p>
    <UFieldGroup class="w-full">
      <UButton
        v-for="b in statusButtons"
        :key="b.key"
        class="flex-1 justify-center"
        size="sm"
        :variant="b.variant"
        :color="b.color"
        :icon="b.icon"
        :data-review="`editor-more-status-${b.key}`"
        @click="emit('pick', b)"
      >
        {{ b.label }}
      </UButton>
    </UFieldGroup>
    <p class="text-xs text-muted" data-review="editor-more-status-hint">{{ t(`pages.statusHint.${status}`) }}</p>
  </div>

  <!-- Visibility — each option with who sees it -->
  <div class="flex flex-col gap-0.5">
    <p class="text-xs font-medium text-muted">{{ t('pages.moreSheet.visibility') }}</p>
    <UButton
      v-for="row in visibilityRows"
      :key="row.key"
      block
      class="justify-start"
      :variant="row.variant"
      :color="row.color"
      :icon="row.icon"
      :trailing-icon="row.trailingIcon"
      :data-review="`editor-more-${row.key}`"
      @click="emit('pick', row)"
    >
      <span class="flex min-w-0 flex-1 flex-col items-start text-left">
        <span>{{ row.label }}</span>
        <span class="text-xs font-normal text-muted" :data-review="`editor-more-${row.key}-hint`">{{ row.hint }}</span>
      </span>
    </UButton>
  </div>

  <!-- Actions · delete (the first Delete tap only asks) -->
  <div class="flex flex-col gap-0.5">
    <p class="text-xs font-medium text-muted">{{ t('pages.moreSheet.actions') }}</p>
    <UButton
      v-for="row in actionRows"
      :key="row.key"
      block
      :class="['justify-start', row.class]"
      :variant="row.variant"
      :color="row.color"
      :icon="row.icon"
      :trailing-icon="row.trailingIcon"
      :disabled="row.disabled"
      :data-review="`editor-more-${row.key}`"
      @click="emit('pick', row)"
    >
      {{ row.label }}
    </UButton>
  </div>
</template>
