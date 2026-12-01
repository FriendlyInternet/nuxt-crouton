<script setup lang="ts">
/**
 * Connections — connect Claude to the status app (#4715), after velo's Assistants page.
 *
 * Shows the address to paste (`<origin>/mcp`), short help, and the owner's connected
 * apps (better-auth's `oauth2/get-consents` returns only the caller's). "Revoke"
 * deletes that one consent, after which /mcp refuses the connection's tokens.
 */
// velo's helpers, used in place rather than copied (one copy; tested in apps/velo/tests/claudeConnections.test.ts).
import type { ClaudeConnection, Fetcher, OAuthConsentRow } from '../../../../apps/velo/app/utils/claudeConnections'
import { fetchClientNames, revokeClaudeConnection, toClaudeConnections } from '../../../../apps/velo/app/utils/claudeConnections'

definePageMeta({ middleware: 'auth' })

const toast = useToast()

const mcpUrl = computed(() => `${useRequestURL().origin}/mcp`)

async function copyUrl() {
  try {
    await navigator.clipboard.writeText(mcpUrl.value)
    toast.add({ title: 'Address copied', color: 'success' })
  }
  catch {
    // clipboard blocked (insecure context / permissions) — the field stays selectable
  }
}

const fetcher = $fetch as unknown as Fetcher
const rows = ref<ClaudeConnection[]>([])
const revoking = ref<string | null>(null)

const { data: consents, error, status } = useFetch<OAuthConsentRow[]>('/api/auth/oauth2/get-consents', { server: false })

watch(consents, async (list) => {
  const items = list ?? []
  const names = await fetchClientNames(items.map(c => c.clientId), fetcher)
  rows.value = toClaudeConnections(items, names)
}, { immediate: true })

const loading = computed(() => status.value === 'pending' || status.value === 'idle')

function formatDate(iso: string) {
  return new Date(iso).toLocaleDateString()
}

async function revoke(id: string) {
  revoking.value = id
  try {
    rows.value = await revokeClaudeConnection(rows.value, id, fetcher)
  }
  catch {
    toast.add({ title: 'Could not revoke this connection.', color: 'error' })
  }
  finally {
    revoking.value = null
  }
}
</script>

<template>
  <UContainer class="@container py-4 sm:py-6">
    <h1 class="mb-4 text-xl font-semibold">Connections</h1>

    <div class="max-w-2xl w-full flex flex-col gap-6">
      <UFormField label="Address for Claude">
        <UInput
          :model-value="mcpUrl"
          readonly
          class="w-full"
          data-testid="connections-url"
          :ui="{ trailing: 'pe-1' }"
        >
          <template #trailing>
            <UButton
              icon="i-lucide-copy"
              color="neutral"
              variant="link"
              size="sm"
              aria-label="Copy"
              data-testid="connections-copy"
              @click="copyUrl"
            />
          </template>
        </UInput>
      </UFormField>

      <div class="flex flex-col gap-1">
        <p class="text-sm text-muted">
          In Claude: Settings → Connectors → Add custom connector, paste this address, keep the defaults.
        </p>
        <p class="text-sm text-muted">
          You sign in with your emailed link and allow it once.
        </p>
      </div>

      <section class="flex flex-col gap-3">
        <h2 class="text-base font-semibold text-highlighted">
          Connected apps
        </h2>

        <UAlert
          v-if="error"
          color="error"
          variant="subtle"
          icon="i-lucide-circle-alert"
          title="Could not load the connections."
        />
        <USkeleton v-else-if="loading" class="h-12 w-full" />
        <UAlert
          v-else-if="rows.length === 0"
          color="neutral"
          variant="subtle"
          icon="i-lucide-plug-zap"
          title="No connected apps yet."
          data-testid="connections-empty"
        />
        <ul v-else class="flex flex-col divide-y divide-default rounded-md border border-default">
          <li
            v-for="row in rows"
            :key="row.id"
            class="flex items-center justify-between gap-3 p-3"
            data-testid="connections-row"
          >
            <div class="min-w-0">
              <p class="truncate font-medium text-highlighted">
                {{ row.name }}
              </p>
              <p class="text-sm text-muted">
                Connected on {{ formatDate(row.createdAt) }}
              </p>
            </div>
            <UButton
              color="error"
              variant="soft"
              label="Revoke"
              :loading="revoking === row.id"
              :disabled="revoking !== null && revoking !== row.id"
              @click="revoke(row.id)"
            />
          </li>
        </ul>
      </section>
    </div>
  </UContainer>
</template>
