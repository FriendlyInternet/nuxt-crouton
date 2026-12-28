<script setup lang="ts">
/**
 * e2e surface page (#5966) for e2e/session-expiry.smoke.spec.ts. Each button makes
 * one call and writes its status into `se-result`:
 *   - "Save with $fetch"   — the auto-imported `$fetch` on a team endpoint
 *   - "Save with useFetch" — `useFetch` on the same endpoint
 *   - "Helper call"        — a 401 from a refused helper token (session still valid)
 * No `auth` middleware, so a visitor who never signed in can open it too (T10).
 */
definePageMeta({
  layout: false
})

const route = useRoute()
const team = computed(() => String(route.params.team))
const url = computed(() => `/api/teams/${team.value}/main-items`)

const text = ref('')
const result = ref('')

function statusOf(err: unknown): string {
  const e = err as { statusCode?: number, status?: number, response?: { status?: number } }
  return String(e?.response?.status ?? e?.statusCode ?? e?.status ?? 'error')
}

async function saveWithFetch() {
  result.value = 'pending'
  try {
    await $fetch(url.value)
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
  result.value = status.value === 'success' ? '200' : statusOf(error.value)
}

async function helperCall() {
  result.value = 'pending'
  try {
    await $fetch('/api/e2e/scoped-check', { headers: { 'x-scoped-token': 'bogus' } })
    result.value = '200'
  }
  catch (err) {
    result.value = statusOf(err)
  }
}
</script>

<template>
  <div class="p-6 space-y-4 max-w-md">
    <h1 class="text-lg font-semibold">
      Session expiry check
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
      <UButton
        label="Helper call"
        @click="helperCall"
      />
    </div>
    <p data-testid="se-result">
      {{ result }}
    </p>
  </div>
</template>
