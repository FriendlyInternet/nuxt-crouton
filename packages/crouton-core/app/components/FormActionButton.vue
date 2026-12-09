<template>
  <UButton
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
</template>

<script setup lang="ts">
const { formTitle } = useCollectionFormLabel()

defineProps<{
  action: string
  collection: string
  items?: any[]
  loading?: string
  hasValidationErrors?: boolean
}>()
</script>
