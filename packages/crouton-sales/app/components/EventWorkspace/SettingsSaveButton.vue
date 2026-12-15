<script setup lang="ts">
/**
 * The settings pane's Save, in the pane HEADER before the ✕ — the same place
 * and look as the record forms' header Save (FormActionButton).
 *
 * SettingsTab hands its `{ save, dirty, saving }` API up to whichever host
 * mounts it; all three hosts (desktop pane, phone slide-over, PaneHost) put
 * this button in their PaneHeader. Grey until dirty, green once dirty, spinner
 * while saving; disabled only while saving (an idle grey click saves nothing
 * and just confirms). The label hides on a phone — icon only.
 */
defineProps<{ dirty: boolean, saving: boolean }>()
const emit = defineEmits<{ save: [] }>()

const { t } = useT()
</script>

<template>
  <UButton
    icon="i-lucide-save"
    size="xs"
    :color="dirty ? 'primary' : 'neutral'"
    :variant="dirty ? 'solid' : 'soft'"
    :loading="saving"
    :disabled="saving"
    :aria-label="t('sales.common.save')"
    @click="emit('save')"
  >
    <span class="hidden sm:inline">{{ t('sales.common.save') }}</span>
  </UButton>
</template>
