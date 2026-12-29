<script setup lang="ts">
/**
 * e2e surface page (#5966) for e2e/session-expiry.smoke.spec.ts (T12): the same
 * saves as /session-expiry-check, on a page that asks before leaving with
 * unsaved changes (`useLeaveGuard`). When the login ends, the login window must
 * open over the page — the "unsaved changes" question must not come first.
 * A save that answers 200 marks the typed text as saved.
 */
definePageMeta({
  layout: false
})

const route = useRoute()
const team = computed(() => String(route.params.team))
const url = computed(() => `/api/teams/${team.value}/main-items`)

const text = ref('')
const saved = ref('')
const result = ref('')
const hasChanges = computed(() => text.value !== saved.value)

function statusOf(err: unknown): string {
  const e = err as { statusCode?: number, status?: number, response?: { status?: number } }
  return String(e?.response?.status ?? e?.statusCode ?? e?.status ?? 'error')
}

async function saveWithFetch() {
  result.value = 'pending'
  try {
    await $fetch(url.value)
    saved.value = text.value
    result.value = '200'
  }
  catch (err) {
    result.value = statusOf(err)
  }
}

const { execute, status, error } = useFetch(url, { immediate: false, watch: false, server: false })

async function saveWithUseFetch() {
  result.value = 'pending'
  await execute()
  if (status.value === 'success') saved.value = text.value
  result.value = status.value === 'success' ? '200' : statusOf(error.value)
}

useLeaveGuard({ hasChanges, save: saveWithFetch, label: 'Session expiry check' })
</script>

<template>
  <div class="p-6 space-y-4 max-w-md">
    <h1 class="text-lg font-semibold">
      Session expiry check (unsaved changes guard)
    </h1>
    <UInput
      v-model="text"
      data-testid="se-input"
      placeholder="Type something"
    />
    <div class="flex flex-wrap gap-2">
      <UButton
        label="Save with $fetch"
        @click="saveWithFetch"
      />
      <UButton
        label="Save with useFetch"
        @click="saveWithUseFetch"
      />
    </div>
    <p data-testid="se-result">
      {{ result }}
    </p>
  </div>
</template>
