<script setup lang="ts">
/**
 * CroutonLayoutEditSavedBlock (#6122) — a saved block's own editor, full screen.
 *
 * Opened by « Modifier le bloc » in a saved block's settings (`Layout.vue`, mounted beside
 * the settings sheet). The body is `CroutonLayout` with `savedBlockId`: one arrangement for
 * all widths, no folding, the team's other saved blocks in its list.
 *
 * - On open: the block's current tree (`followSavedBlocks`, so a saved block inside it is
 *   up to date too), cleaned by `sanitizeLayoutTree`; the same value is the start value.
 * - « Enregistrer »: `PUT /api/teams/<team>/crouton-layouts/<blockId>` with `{ tree }`
 *   (#6070), then `refresh()` of the shared saved list (the page's box follows, #6081),
 *   then close. Off while nothing changed, the box is empty, or a save runs. An error shows
 *   the toast and keeps the editor and the edits.
 * - « Annuler » / Esc: `confirmLeave()` of `useLeaveGuard` (`routeGuard: false`); `open` is
 *   controlled, so a refused leave keeps it open.
 *
 * The page is never touched: this component emits only `update:open`. Internal — not in
 * the manifest, like `CroutonLayoutSaveAsBlock`.
 */
import { computed, ref, watch } from 'vue'
import type { LayoutTree } from '@fyit/crouton-core/app/types/layout'
import { sanitizeLayoutTree } from '@fyit/crouton-core/app/utils/layout-tree'
import { followSavedBlocks } from '../utils/layout-saved-blocks'
import { useSavedLayoutBlocks } from '../composables/useSavedLayoutBlocks'

const props = defineProps<{
  /** The saved block being edited (`saved-block-…`). */
  blockId: string
  /** Whether the editor is open (v-model:open). */
  open: boolean
}>()

const emit = defineEmits<{ 'update:open': [boolean] }>()

const { t } = useT()
const { getTeamId } = useTeamContext()
const { rows, refresh } = useSavedLayoutBlocks()
const { blocks } = useCroutonLayoutBlocks()

const row = computed(() => rows.value.find(r => r.id === props.blockId))
const name = computed(() => row.value?.name ?? t('layout.block.savedBlock'))

/** A plain, cleaned copy (`sanitizeLayoutTree` rebuilds nodes in its own key order, so JSON compares). */
const clean = (tree: LayoutTree | null | undefined): LayoutTree | null =>
  tree ? sanitizeLayoutTree(JSON.parse(JSON.stringify(tree))) : null

const start = ref<LayoutTree | null>(null)
const tree = ref<LayoutTree | null>(null)
const saving = ref(false)

/** Load the block's current tree every time the editor opens, so a discarded edit never lingers. */
function load() {
  const r = row.value
  start.value = r ? clean(followSavedBlocks(r.tree, rows.value, blocks.value)) : null
  tree.value = clean(start.value)
}
watch(() => props.open, (isOpen) => {
  if (isOpen) load()
}, { immediate: true })

/** Only ever true while open, so the browser's "leave site?" warning goes with the editor. */
const hasChanges = computed(() =>
  props.open && JSON.stringify(clean(tree.value)) !== JSON.stringify(start.value),
)
const canSave = computed(() => hasChanges.value && !!tree.value?.root && !saving.value)

async function save() {
  if (!tree.value?.root) return
  saving.value = true
  try {
    await $fetch(`/api/teams/${getTeamId()}/crouton-layouts/${props.blockId}`, {
      method: 'PUT',
      body: { tree: tree.value },
      credentials: 'include',
    })
    await refresh()
    start.value = clean(tree.value)
    emit('update:open', false)
  }
  catch {
    useToast().add({ title: t('layout.saveBlock.error'), color: 'error', icon: 'i-lucide-circle-alert' })
  }
  finally {
    saving.value = false
  }
}

const { confirmLeave } = useLeaveGuard({
  hasChanges,
  save,
  discard: () => {
    tree.value = clean(start.value)
  },
  label: () => name.value,
  routeGuard: false,
})

/** « Annuler », Esc, a tap outside: ask first when something changed. */
async function close() {
  if (await confirmLeave()) emit('update:open', false)
}
function onOpen(v: boolean) {
  if (!v) close()
}
</script>

<template>
  <UModal
    :open="open"
    fullscreen
    :title="name"
    :ui="{ content: 'bg-default' }"
    @update:open="onOpen"
  >
    <template #content>
      <div
        data-testid="edit-saved-block"
        class="flex h-full flex-col pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)]"
      >
        <div class="flex items-center gap-2 border-b border-default px-3 py-2">
          <UButton
            variant="ghost"
            color="neutral"
            size="sm"
            data-testid="edit-saved-block-cancel"
            @click="close"
          >
            {{ t('layout.saveBlock.cancel') }}
          </UButton>
          <div class="min-w-0 flex-1 text-center">
            <p class="truncate text-sm font-medium" data-testid="edit-saved-block-name">
              {{ name }}
            </p>
            <p class="truncate text-xs text-muted">
              {{ t('layout.block.savedBlock') }}
            </p>
          </div>
          <UButton
            color="primary"
            size="sm"
            data-testid="edit-saved-block-save"
            :disabled="!canSave"
            :loading="saving"
            @click="save"
          >
            {{ t('layout.saveBlock.save') }}
          </UButton>
        </div>
        <UAlert
          color="info"
          variant="soft"
          icon="i-lucide-info"
          class="rounded-none"
          :description="t('layout.block.editBlockLine')"
        />
        <div class="min-h-0 flex-1">
          <CroutonLayout v-model="tree" :saved-block-id="blockId" />
        </div>
      </div>
    </template>
  </UModal>
</template>
