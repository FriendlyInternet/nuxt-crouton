<script setup lang="ts">
/**
 * TranslationsUiCard — one translation as a compact phone row: the key (small,
 * monospace, muted) above the translated text, an "overridden" badge when the
 * team has an override, and the edit button on the right (#4641).
 * TranslationsUiList shows it below `lg`; from `lg` up the table columns show.
 */
import { rowDisplayText } from '../composables/uiTranslationRows'
import type { TranslationRow } from '../composables/uiTranslationRows'

const props = defineProps<{
  item: TranslationRow
  /** Language to show the text in (falls back to English) */
  locale?: string
}>()

defineEmits<{
  update: []
  delete: []
}>()

const { t } = useT()

const text = computed(() => rowDisplayText(props.item, props.locale))
</script>

<template>
  <div class="flex items-center gap-3 min-w-0">
    <div class="flex-1 min-w-0">
      <div class="font-mono text-xs text-muted truncate">
        {{ item.keyPath }}
      </div>
      <div class="text-sm text-default truncate">
        {{ text || '—' }}
      </div>
    </div>
    <UBadge
      v-if="item.hasOverride"
      color="success"
      variant="subtle"
      size="sm"
      class="shrink-0"
    >
      {{ t('admin.translations.overridden') }}
    </UBadge>
    <CroutonItemButtonsMini
      update
      :delete="item.hasOverride"
      :item-name="item.keyPath"
      class="shrink-0"
      @update="$emit('update')"
      @delete="$emit('delete')"
    />
  </div>
</template>
