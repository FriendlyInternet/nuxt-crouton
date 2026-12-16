<script setup lang="ts">
/**
 * Admin Email Logs Component
 *
 * Shows auth email log history with stats, filtering, and error details.
 * On a phone each email is an AdminEmailLogCard; from lg it is a table (#5339).
 * Scoped to the current team's member emails.
 *
 * @example
 * ```vue
 * <AdminEmailLogs />
 * <!-- Page draws its own CroutonPageHeader and calls logs.refresh() -->
 * <AdminEmailLogs ref="logs" hide-header />
 * ```
 */
import { provide } from 'vue'
import EmailLogCard, {
  EMAIL_LOG_SHOW_ERROR,
  STATUS_ORDER,
  formatDate,
  reasonKey,
  statusConfig,
  statusOf,
  typeOf,
  type EmailLogRow
} from './EmailLogCard.vue'

interface Props {
  /** Hide the heading + refresh row (the page draws its own CroutonPageHeader); the description stays (#4929) */
  hideHeader?: boolean
}

withDefaults(defineProps<Props>(), {
  hideHeader: false
})

const { t } = useT()
const { teamSlug } = useTeamContext()

interface EmailLogStats {
  total: number
  /** Accepted by the receiving mail server — never a problem (#3508) */
  delivered: number
  /** Rows the server flags as a problem (#3508) */
  problem: number
}

// Filters — 'all' rather than '': reka's ComboboxItem refuses an empty-string value (#5339)
const ALL = 'all'
const selectedType = ref<string>(ALL)
const selectedStatus = ref<string>(ALL)

// Error detail modal
const showErrorModal = ref(false)
const selectedError = ref('')

// Build query params ('all' is left out, so the default call stays unfiltered)
const queryParams = computed(() => {
  const params: Record<string, string> = {}
  if (selectedType.value && selectedType.value !== ALL) params.type = selectedType.value
  if (selectedStatus.value === 'problems') params.problem = 'true'
  else if (selectedStatus.value && selectedStatus.value !== ALL) params.status = selectedStatus.value
  return params
})

// Fetch stats
const { data: stats, refresh: refreshStats } = useFetch<EmailLogStats>(
  () => `/api/teams/${teamSlug.value}/email-logs/stats`,
  { key: `auth-email-stats-${teamSlug.value}` }
)

// Fetch logs
const { data: logsData, pending, refresh: refreshLogs } = useFetch(
  () => `/api/teams/${teamSlug.value}/email-logs`,
  {
    key: `auth-email-logs-${teamSlug.value}`,
    query: queryParams
  }
)

const logs = computed<EmailLogRow[]>(() => {
  const d = logsData.value as { items?: EmailLogRow[] } | EmailLogRow[] | null | undefined
  if (!d) return []
  return Array.isArray(d) ? d : (d.items ?? [])
})

const isEmpty = computed(() => !pending.value && logs.value.length === 0)

// Refresh on filter change
watch([selectedType, selectedStatus], () => {
  refreshLogs()
})

function refresh() {
  refreshStats()
  refreshLogs()
}

defineExpose({ refresh, pending })

const problemCount = computed(() => stats.value?.problem ?? 0)

// Cards add up (#5339): Totaal = Afgeleverd + Onderweg + Problemen — `delivered` is never a problem
const inTransit = computed(() => Math.max(0, (stats.value?.total ?? 0) - (stats.value?.delivered ?? 0) - (stats.value?.problem ?? 0)))

// Highlight problem rows in the table: CroutonTable passes no row `meta` to UTable,
// so each cell tints itself; the first cell also draws the 3px red left edge (inset, no width shift)
function problemCellClass(row: EmailLogRow, first = false) {
  if (!row.problem) return ''
  return first ? 'bg-error/5 -m-4 p-4 shadow-[inset_3px_0_0_var(--ui-error)]' : 'bg-error/5 -m-4 p-4'
}

const typeOptions = [
  { label: t('emailLogs.allTypes'), value: ALL },
  { label: t('emailLogs.typeVerification'), value: 'verification' },
  { label: t('emailLogs.typePasswordReset'), value: 'password-reset' },
  { label: t('emailLogs.typeInvitation'), value: 'invitation' },
  { label: t('emailLogs.typeMagicLink'), value: 'magic-link' }
]

const statusOptions = [
  { label: t('emailLogs.allStatuses'), value: ALL },
  { label: t('emailLogs.problemsOnly'), value: 'problems', icon: 'i-lucide-alert-triangle' },
  ...STATUS_ORDER.map(s => ({ label: t(statusConfig[s]!.label), value: s }))
]

// Table columns
const columns = [
  { accessorKey: 'emailType', header: t('emailLogs.type') },
  { accessorKey: 'recipientEmail', header: t('emailLogs.recipient') },
  { accessorKey: 'status', header: t('emailLogs.status') },
  { accessorKey: 'sentAt', header: t('emailLogs.sentAt') },
  { accessorKey: 'createdAt', header: t('emailLogs.createdAt') }
]

// The collection list (phone) hides every default column it would otherwise add
const hideDefaultColumns = { select: true, createdAt: true, updatedAt: true, createdBy: true, updatedBy: true, presence: true, actions: true }

function showError(error: string | null | undefined) {
  selectedError.value = error ?? ''
  showErrorModal.value = true
}

// The phone cards' ⚠ button opens the same modal (#5339)
provide(EMAIL_LOG_SHOW_ERROR, showError)
</script>

<template>
  <div class="space-y-6">
    <!-- Header -->
    <div class="flex items-center justify-between">
      <div>
        <h3
          v-if="!hideHeader"
          class="text-lg font-semibold"
        >
          {{ t('emailLogs.title') }}
        </h3>
        <p
          class="text-sm text-muted"
          :class="{ 'mt-1': !hideHeader }"
        >
          {{ t('emailLogs.description') }}
        </p>
        <UButton
          v-if="problemCount > 0"
          data-problem-count
          color="error"
          variant="soft"
          size="xs"
          icon="i-lucide-alert-triangle"
          class="mt-2"
          @click="selectedStatus = 'problems'"
        >
          {{ t('emailLogs.problemCount', { count: problemCount }) }}
        </UButton>
      </div>
      <UButton
        v-if="!hideHeader"
        icon="i-lucide-refresh-cw"
        variant="ghost"
        :loading="pending"
        @click="refresh"
      />
    </div>

    <!-- Stats Cards: Totaal = Afgeleverd + Onderweg + Problemen (#5339) -->
    <div
      v-if="stats"
      class="grid grid-cols-2 gap-4 sm:grid-cols-4"
    >
      <UCard>
        <div class="text-center">
          <p
            data-stat="total"
            class="text-2xl font-bold"
          >
            {{ stats.total }}
          </p>
          <p class="text-sm text-muted">
            {{ t('emailLogs.cardTotal') }}
          </p>
        </div>
      </UCard>
      <UCard>
        <div class="text-center">
          <p
            data-stat="delivered"
            class="text-2xl font-bold text-success"
          >
            {{ stats.delivered ?? 0 }}
          </p>
          <p class="text-sm text-muted">
            {{ t('emailLogs.statusDelivered') }}
          </p>
        </div>
      </UCard>
      <UCard>
        <div class="text-center">
          <p
            data-stat="inTransit"
            class="text-2xl font-bold text-info"
          >
            {{ inTransit }}
          </p>
          <p class="text-sm text-muted">
            {{ t('emailLogs.cardInTransit') }}
          </p>
        </div>
      </UCard>
      <UCard>
        <div class="text-center">
          <p
            data-stat="problem"
            class="text-2xl font-bold text-error"
          >
            {{ problemCount }}
          </p>
          <p class="text-sm text-muted">
            {{ t('emailLogs.cardProblems') }}
          </p>
        </div>
      </UCard>
    </div>

    <!-- Filters -->
    <div class="grid grid-cols-2 gap-3 sm:flex sm:flex-wrap">
      <USelectMenu
        v-model="selectedType"
        :items="typeOptions"
        value-key="value"
        class="w-full sm:w-48"
      />
      <USelectMenu
        v-model="selectedStatus"
        :items="statusOptions"
        value-key="value"
        class="w-full sm:w-48"
      />
    </div>

    <!-- Logs: cards on a phone, a table from lg (#5339) -->
    <CroutonCollection
      v-if="logs.length > 0"
      stateless
      collection=""
      layout="mobile-friendly"
      :rows="logs"
      :columns="columns"
      :card-component="EmailLogCard"
      :hide-default-columns="hideDefaultColumns"
    >
      <template #emailType-cell="{ row }">
        <div
          data-problem-cell
          class="flex items-center gap-2"
          :class="problemCellClass(row.original, true)"
        >
          <UIcon
            :name="typeOf(row.original).icon"
            class="size-4 text-muted"
          />
          <span>{{ t(typeOf(row.original).label) }}</span>
        </div>
      </template>

      <template #recipientEmail-cell="{ row }">
        <div
          data-problem-cell
          :class="problemCellClass(row.original)"
        >
          <span class="font-mono text-sm">{{ row.original.recipientEmail }}</span>
        </div>
      </template>

      <template #status-cell="{ row }">
        <div
          data-problem-cell
          class="flex flex-col gap-1"
          :class="problemCellClass(row.original)"
        >
          <div class="flex items-center gap-2">
            <UBadge
              :color="(statusOf(row.original).color as any)"
              variant="subtle"
            >
              <UIcon
                :name="statusOf(row.original).icon"
                class="size-3 mr-1"
              />
              {{ t(statusOf(row.original).label) }}
            </UBadge>
            <UButton
              v-if="row.original.error"
              icon="i-lucide-alert-triangle"
              variant="ghost"
              color="error"
              size="xs"
              :aria-label="t('emailLogs.errorDetails')"
              @click="showError(row.original.error)"
            />
          </div>
          <p
            v-if="row.original.problem"
            data-problem-reason
            class="text-xs text-error"
          >
            {{ t(reasonKey(row.original)) }}
          </p>
        </div>
      </template>

      <template #sentAt-cell="{ row }">
        <div
          data-problem-cell
          :class="problemCellClass(row.original)"
        >
          <span class="text-sm text-muted">{{ formatDate(row.original.sentAt) }}</span>
        </div>
      </template>

      <template #createdAt-cell="{ row }">
        <div
          data-problem-cell
          :class="problemCellClass(row.original)"
        >
          <span class="text-sm text-muted">{{ formatDate(row.original.createdAt) }}</span>
        </div>
      </template>
    </CroutonCollection>

    <!-- Empty State -->
    <div
      v-if="isEmpty"
      class="text-center py-12"
    >
      <UIcon
        name="i-lucide-mail-x"
        class="size-12 text-muted-foreground mx-auto mb-3"
      />
      <p class="text-muted">
        {{ t('emailLogs.noLogs') }}
      </p>
    </div>

    <!-- Error Detail Modal -->
    <UModal v-model:open="showErrorModal">
      <template #content="{ close }">
        <div class="p-6">
          <h3 class="text-lg font-semibold mb-4">
            {{ t('emailLogs.errorDetails') }}
          </h3>
          <pre class="bg-muted/40 rounded-lg p-4 text-sm overflow-auto max-h-64 whitespace-pre-wrap">{{ selectedError }}</pre>
          <div class="flex justify-end mt-4">
            <UButton
              variant="ghost"
              @click="close"
            >
              {{ t('common.close') }}
            </UButton>
          </div>
        </div>
      </template>
    </UModal>
  </div>
</template>
