<script setup lang="ts">
/**
 * CroutonPagesDraftBar — the « Brouillon » bar PublicPage.vue shows above a
 * draft (#5383). Only callers with `pages:edit` ever receive a draft from the
 * page route, so the bar needs no permission check of its own.
 *
 * - Modifier emits `edit` (the host opens the inline editor).
 * - Publier asks first; the confirm PATCHes `{ status: 'published' }` and
 *   emits `published`. On failure a toast says so and the bar stays.
 */
import { ref } from 'vue'

const props = defineProps<{
  teamId: string
  pageId: string
}>()

const emit = defineEmits<{
  edit: []
  published: []
}>()

const { t } = useT()
const toast = useToast()

const confirmOpen = ref(false)
const publishing = ref(false)

async function publish() {
  publishing.value = true
  try {
    await $fetch(`/api/teams/${props.teamId}/pages-pages/${props.pageId}`, {
      method: 'PATCH',
      body: { status: 'published' }
    })
    confirmOpen.value = false
    emit('published')
  } catch {
    toast.add({ color: 'error', title: t('pages.draftBar.publishFailed') })
  } finally {
    publishing.value = false
  }
}
</script>

<template>
  <div>
    <UAlert
      color="warning"
      variant="subtle"
      icon="i-lucide-file-pen"
      data-review="page-draft-bar"
      :title="t('pages.status.draft')"
      :description="t('pages.statusHint.draft')"
    >
      <template #actions>
        <UButton
          color="neutral"
          variant="outline"
          size="sm"
          icon="i-lucide-pencil"
          data-review="page-draft-edit"
          @click="emit('edit')"
        >
          {{ t('pages.admin.editPage') }}
        </UButton>
        <UButton
          color="primary"
          size="sm"
          icon="i-lucide-globe"
          data-review="page-draft-publish"
          @click="confirmOpen = true"
        >
          {{ t('pages.draftBar.publish') }}
        </UButton>
      </template>
    </UAlert>

    <UModal
      v-model:open="confirmOpen"
      :title="t('pages.draftBar.confirmTitle')"
      :description="t('pages.draftBar.confirmBody')"
    >
      <template #footer>
        <div class="flex justify-end gap-2 w-full">
          <UButton
            color="neutral"
            variant="ghost"
            data-review="page-draft-publish-cancel"
            @click="confirmOpen = false"
          >
            {{ t('common.cancel') }}
          </UButton>
          <UButton
            color="primary"
            :loading="publishing"
            data-review="page-draft-publish-confirm"
            @click="publish"
          >
            {{ t('pages.draftBar.confirmButton') }}
          </UButton>
        </div>
      </template>
    </UModal>
  </div>
</template>
