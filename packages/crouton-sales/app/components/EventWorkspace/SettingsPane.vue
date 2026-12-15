<script setup lang="ts">
/**
 * The settings pane: PaneHeader (title · Save · ✕, no icon) over the tabbed
 * SettingsTab. One source for all three hosts — the Shell's desktop pane, its
 * phone slide-over and PaneHost — so they can't drift.
 *
 * SettingsTab hands its `{ save, dirty, saving }` API up via `register` once
 * its async setup resolves (a template ref binds before an async-setup
 * component's exposed object attaches, #1321); the header Save is driven by it.
 *
 * Two root nodes (header + body) on purpose: they slot straight into the
 * host's flex column, like the other panes' header + body.
 */
import type { Ref } from 'vue'
import type { SalesEvent } from '../../../collections/events/types'

defineProps<{ event: SalesEvent }>()
const emit = defineEmits<{ close: [] }>()

const { t } = useT()

const settingsTab = shallowRef<{ save: () => Promise<void>, dirty: Ref<boolean>, saving: Ref<boolean> } | null>(null)
const dirty = computed(() => settingsTab.value?.dirty.value ?? false)
const saving = computed(() => settingsTab.value?.saving.value ?? false)
</script>

<template>
  <SalesEventWorkspacePaneHeader :title="t('sales.events.settings')" @close="emit('close')">
    <SalesEventWorkspaceSettingsSaveButton :dirty="dirty" :saving="saving" @save="settingsTab?.save()" />
  </SalesEventWorkspacePaneHeader>
  <!-- No outer padding: SettingsTab's tabbed scroll box brings its own
       padding + --crouton-panel-pad so its tab strip bleeds to the edges. -->
  <div class="flex-1 min-h-0">
    <Suspense>
      <SalesEventWorkspaceSettingsTab :event="event" hide-save-bar tabbed @register="settingsTab = $event" />
      <template #fallback>
        <div class="p-6 text-center text-muted">{{ t('sales.common.loading') }}</div>
      </template>
    </Suspense>
  </div>
</template>
