<script setup lang="ts">
/**
 * Settings pane body — the one place the tabbed SettingsTab is mounted.
 *
 * Every settings surface (the Shell's splitter pane, its narrow slideover and
 * the standalone PaneHost) renders this below its PaneHeader. No outer padding:
 * SettingsTab's tabbed scroll box brings its own padding + --crouton-panel-pad
 * so the tab strip bleeds. The save API SettingsTab registers is re-emitted so
 * the host can drive the Save button in its pane header.
 */
import type { Ref } from 'vue'
import type { SalesEvent } from '../../../collections/events/types'

defineProps<{ event: SalesEvent }>()

const emit = defineEmits<{
  register: [api: { save: () => Promise<void>, dirty: Ref<boolean>, saving: Ref<boolean> } | null]
}>()

const { t } = useT()
</script>

<template>
  <div class="flex-1 min-h-0">
    <Suspense>
      <SalesEventWorkspaceSettingsTab :event="event" hide-save-bar tabbed @register="emit('register', $event)" />
      <template #fallback>
        <div class="p-6 text-center text-muted">{{ t('sales.common.loading') }}</div>
      </template>
    </Suspense>
  </div>
</template>
