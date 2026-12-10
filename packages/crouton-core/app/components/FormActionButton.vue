<!-- CroutonFormActionButton — the form's submit button. Inside a record-form side panel or
     modal (a dialog with a `[data-crouton-form-actions]` target) an update/create button
     moves itself into the header as a small 💾 button that submits its form through `form=`.
     Everywhere else — and always for delete — it renders in place, as before. -->
<template>
  <template v-if="!teleportTo">
    <UButton
      v-bind="$attrs"
      :loading="loading !== 'notLoading'"
      :disabled="loading !== 'notLoading'"
      size="lg"
      block
      :color="action === 'delete' ? 'error' : 'primary'"
      :variant="hasValidationErrors ? 'outline' : 'solid'"
      :class="{ 'opacity-50 cursor-not-allowed': hasValidationErrors && loading === 'notLoading' }"
      type="submit"
    >
      <div class="flex items-center gap-2">
        <UIcon
          v-if="hasValidationErrors && loading === 'notLoading'"
          name="i-lucide-triangle-alert"
          class="size-5"
        />
        <span>{{ formTitle(action, collection) }}</span>
      </div>
    </UButton>
    <!-- Hook used once on mount to find the surrounding form and header target -->
    <span
      ref="anchor"
      hidden
    />
  </template>
  <Teleport
    v-else
    :to="teleportTo"
  >
    <UButton
      type="submit"
      :form="formId"
      size="xs"
      :icon="hasValidationErrors && loading === 'notLoading' ? 'i-lucide-triangle-alert' : 'i-lucide-save'"
      color="primary"
      :variant="hasValidationErrors ? 'outline' : 'solid'"
      :aria-label="headerLabel"
      :loading="loading !== 'notLoading'"
      :disabled="loading !== 'notLoading'"
    >
      <span class="hidden sm:inline">{{ headerLabel }}</span>
    </UButton>
  </Teleport>
</template>

<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'

defineOptions({ inheritAttrs: false })

const props = defineProps<{
  action: string
  collection: string
  items?: any[]
  loading?: string
  hasValidationErrors?: boolean
}>()

const { formTitle } = useCollectionFormLabel()
const { t } = useT()

const anchor = ref<HTMLElement | null>(null)
const teleportTo = ref<HTMLElement | null>(null)
const formId = ref<string | undefined>(undefined)

const headerLabel = computed(() => props.action === 'create' ? t('common.create') : t('common.save'))

onMounted(() => {
  if (props.action === 'delete') return
  const target = anchor.value
    ?.closest('[role="dialog"][data-slot="content"]')
    ?.querySelector<HTMLElement>('[data-crouton-form-actions]')
  const form = anchor.value?.closest('form')
  if (target && form?.id) {
    formId.value = form.id
    teleportTo.value = target
  }
})
</script>
