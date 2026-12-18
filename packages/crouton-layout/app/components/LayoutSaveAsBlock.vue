<script setup lang="ts">
/**
 * CroutonLayoutSaveAsBlock (#5338) — the « Save as block » toolbar button of
 * `CroutonLayout`, with its modal (name, icon, description).
 *
 * POSTs `{ name, icon, description, tree }` to `/api/teams/<team>/crouton-layouts`
 * and emits `saved` with the new block's `{ id, name }`; the editor then turns
 * the box into one nested node pointing at it. On an error it shows a toast and
 * emits nothing, so the box is unchanged.
 *
 * Its own component so the toast and `$fetch` stay out of `CroutonLayout`'s
 * setup (`CroutonLayout` reads the team itself for the saved-blocks list, #5426).
 */
import { computed, reactive, ref } from 'vue'
import type { LayoutTree } from '@fyit/crouton-core/app/types/layout'

const props = defineProps<{
  /** The box to save: `{ renderer: 'panes', root, sources }`, nested settings already lifted. */
  tree: LayoutTree | null
  /** Why saving is not possible right now (shown as the tooltip), or null when it is. */
  disabledReason: string | null
}>()

const emit = defineEmits<{ saved: [{ id: string, name: string }] }>()

const { t } = useT()
const { getTeamId } = useTeamContext()
const toast = useToast()

const DEFAULT_ICON = 'i-lucide-layout-template'
const open = ref(false)
const name = ref('')
const icon = ref(DEFAULT_ICON)
const description = ref('')
const saving = ref(false)
/** UForm's state — the same refs, so the fields' `name` props line up. */
const state = reactive({ name, icon, description })

const canSave = computed(() => !!name.value.trim() && !!props.tree && !saving.value)

function start() {
  if (props.disabledReason) return
  name.value = ''
  icon.value = DEFAULT_ICON
  description.value = ''
  open.value = true
}

async function save() {
  const teamId = getTeamId()
  if (!canSave.value || !teamId) return
  saving.value = true
  try {
    const body = {
      name: name.value.trim(),
      icon: icon.value.trim() || DEFAULT_ICON,
      ...(description.value.trim() ? { description: description.value.trim() } : {}),
      tree: props.tree,
    }
    const res = await $fetch<{ id: string, name: string }>(`/api/teams/${teamId}/crouton-layouts`, {
      method: 'POST',
      body,
      credentials: 'include',
    })
    open.value = false
    emit('saved', { id: res.id, name: res.name })
  }
  catch {
    toast.add({ title: t('layout.saveBlock.error'), color: 'error', icon: 'i-lucide-circle-alert' })
  }
  finally {
    saving.value = false
  }
}
</script>

<template>
  <span class="inline-flex items-center gap-2">
    <UTooltip :text="disabledReason ?? undefined" :disabled="!disabledReason">
      <span>
        <UButton
          size="xs"
          variant="ghost"
          color="neutral"
          icon="i-lucide-package-plus"
          data-testid="save-as-block"
          :disabled="!!disabledReason"
          @click="start"
        >
          {{ t('layout.block.saveAsBlock') }}
        </UButton>
      </span>
    </UTooltip>
    <span v-if="disabledReason" class="text-xs text-muted" data-testid="save-as-block-reason">
      {{ disabledReason }}
    </span>
  </span>

  <UModal v-model:open="open" :title="t('layout.saveBlock.title')">
    <template #content="{ close }">
      <UForm :state="state" class="flex flex-col gap-4 p-5" data-testid="save-block-form" @submit="save">
        <h3 class="text-sm font-semibold">
          {{ t('layout.saveBlock.title') }}
        </h3>
        <UFormField :label="t('layout.saveBlock.name')" name="name" required>
          <UInput v-model="name" data-testid="save-block-name" maxlength="80" class="w-full" autofocus />
        </UFormField>
        <UFormField :label="t('layout.saveBlock.icon')" name="icon">
          <div class="flex items-center gap-2">
            <UInput v-model="icon" data-testid="save-block-icon" maxlength="64" class="w-full" />
            <UIcon :name="icon || DEFAULT_ICON" class="size-5 shrink-0 text-muted" />
          </div>
        </UFormField>
        <UFormField :label="t('layout.saveBlock.description')" name="description">
          <UInput v-model="description" data-testid="save-block-description" maxlength="200" class="w-full" />
        </UFormField>
        <div class="flex justify-end gap-2">
          <UButton variant="ghost" color="neutral" @click="close">
            {{ t('layout.saveBlock.cancel') }}
          </UButton>
          <UButton type="submit" data-testid="save-block-submit" :loading="saving" :disabled="!canSave">
            {{ t('layout.saveBlock.save') }}
          </UButton>
        </div>
      </UForm>
    </template>
  </UModal>
</template>
