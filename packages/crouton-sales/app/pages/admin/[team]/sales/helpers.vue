<script setup lang="ts">
/**
 * Active Helpers — team-wide view of all currently logged-in helpers
 *
 * Data comes from scopedAccessToken (crouton-auth), not a sales collection.
 * Each row is an active scoped-access session with `role='helper'`.
 *
 * @route /admin/[team]/sales/helpers
 */
definePageMeta({ middleware: ['auth'], pageHeader: true })

const { t } = useT()
const route = useRoute()
const teamParam = computed(() => route.params.team as string)

interface ActiveHelper {
  id: string
  displayName: string
  role: string
  resourceId: string
  eventTitle: string | null
  expiresAt: string
  lastActiveAt: string | null
}

const { data: helpers, pending, refresh } = await useFetch<ActiveHelper[]>(
  () => `/api/crouton-sales/teams/${teamParam.value}/active-helpers`,
  { default: () => [] }
)

const columns = [
  { accessorKey: 'displayName', header: t('sales.helpers.helper') },
  { accessorKey: 'eventTitle', header: t('sales.helpers.event') },
  { accessorKey: 'lastActiveAt', header: t('sales.helpers.lastActive') },
  { accessorKey: 'expiresAt', header: t('sales.helpers.expires') }
]

// One bar (#5041): Refresh sits in the page bar (no color → drawn outline).
const headerActions = computed(() => [{
  label: t('sales.common.refresh'),
  icon: 'i-lucide-refresh-cw',
  loading: pending.value,
  onClick: () => refresh()
}])
</script>

<template>
  <div>
    <CroutonPageHeader :title="t('sales.sidebar.helpers')" :actions="headerActions" />
    <div class="space-y-4 p-4 sm:p-6">
      <p class="text-sm text-muted">{{ t('sales.helpers.description') }}</p>

      <UTable
        :data="helpers || []"
        :columns="columns"
        :loading="pending"
      >
        <template #lastActiveAt-cell="{ row }">
          <span class="text-sm text-muted">
            {{ row.original.lastActiveAt ? new Date(row.original.lastActiveAt).toLocaleString() : '—' }}
          </span>
        </template>
        <template #expiresAt-cell="{ row }">
          <span class="text-sm text-muted">
            {{ new Date(row.original.expiresAt).toLocaleString() }}
          </span>
        </template>
        <template #empty>
          <div class="p-12 text-center text-muted">
            <UIcon name="i-lucide-users" class="text-4xl mb-2" />
            <p>{{ t('sales.workspace.noHelpers') }}</p>
          </div>
        </template>
      </UTable>
    </div>
  </div>
</template>
