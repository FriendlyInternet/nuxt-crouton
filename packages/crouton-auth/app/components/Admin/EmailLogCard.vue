<script lang="ts">
/**
 * Shared display config for the auth email log (#5339) — one source for the
 * phone card (this component) and the table cells in Admin/EmailLogs.vue.
 */
export interface EmailLogRow {
  id?: string
  emailType: string
  recipientEmail: string
  status: string
  sentAt: string | null
  createdAt: string | null
  error?: string | null
  /** Server-derived problem flag (#3508) */
  problem?: boolean
  problemReason?: 'failed' | 'bounced' | 'complained' | 'no-answer' | null
}

// (#3509) all seven delivery statuses; `sent` is blue = sent, waiting for the provider
export const STATUS_ORDER = ['sent', 'delivered', 'delayed', 'pending', 'failed', 'bounced', 'complained']

export const statusConfig: Record<string, { color: string, icon: string, label: string }> = {
  sent: { color: 'info', icon: 'i-lucide-send', label: 'emailLogs.statusSent' },
  delivered: { color: 'success', icon: 'i-lucide-check-circle', label: 'emailLogs.statusDelivered' },
  delayed: { color: 'warning', icon: 'i-lucide-hourglass', label: 'emailLogs.statusDelayed' },
  pending: { color: 'warning', icon: 'i-lucide-clock', label: 'emailLogs.statusPending' },
  failed: { color: 'error', icon: 'i-lucide-x-circle', label: 'emailLogs.statusFailed' },
  bounced: { color: 'error', icon: 'i-lucide-mail-x', label: 'emailLogs.statusBounced' },
  complained: { color: 'error', icon: 'i-lucide-flag', label: 'emailLogs.statusComplained' }
}

const unknownStatus = { color: 'neutral', icon: 'i-lucide-circle', label: 'emailLogs.statusUnknown' }

const typeConfig: Record<string, { icon: string, label: string }> = {
  'verification': { icon: 'i-lucide-mail-check', label: 'emailLogs.typeVerification' },
  'password-reset': { icon: 'i-lucide-key-round', label: 'emailLogs.typePasswordReset' },
  'invitation': { icon: 'i-lucide-user-plus', label: 'emailLogs.typeInvitation' },
  'magic-link': { icon: 'i-lucide-wand-2', label: 'emailLogs.typeMagicLink' }
}

const unknownType = { icon: 'i-lucide-mail', label: 'emailLogs.typeUnknown' }

// Problem reason → label. A problem row always shows a reason (never shown as healthy).
const reasonKeys: Record<string, string> = {
  'no-answer': 'emailLogs.reasonNoAnswer',
  'bounced': 'emailLogs.reasonBounced',
  'complained': 'emailLogs.reasonComplained',
  'failed': 'emailLogs.reasonFailed'
}

export function formatDate(date: string | Date | null | undefined) {
  if (!date) return '—'
  return new Date(date).toLocaleString()
}

export function statusOf(row: EmailLogRow) {
  return statusConfig[row.status] ?? unknownStatus
}

export function typeOf(row: EmailLogRow) {
  return typeConfig[row.emailType] ?? unknownType
}

export function reasonKey(row: EmailLogRow) {
  return reasonKeys[row.problemReason ?? ''] ?? 'emailLogs.reasonFailed'
}

/** Injection key: EmailLogs.vue provides its error-modal opener to the cards */
export const EMAIL_LOG_SHOW_ERROR = 'crouton-auth:emailLogShowError'
</script>

<script setup lang="ts">
/**
 * Admin Email Log Card
 *
 * One auth email log entry as a phone-sized card (#5339): type + time, the
 * full address (wraps, never truncated), status badge and — for a problem
 * row — the red edge, tint and reason. Rendered by `CroutonCollection`'s
 * list layout inside AdminEmailLogs.
 *
 * @example
 * ```vue
 * <CroutonCollection stateless layout="mobile-friendly" :rows="logs" :card-component="AdminEmailLogCard" collection="" />
 * ```
 */
import { computed, inject } from 'vue'

interface Props {
  /** The email log row */
  item: EmailLogRow
  /** Layout the collection renders the card in */
  layout?: string
  /** Collection name (empty for the stateless email log) */
  collection?: string
  /** Stateless mode flag passed by CroutonCollection */
  stateless?: boolean
  /** Card size passed by CroutonCollection */
  size?: string
}

const props = defineProps<Props>()

const { t } = useT()

const showError = inject<((error: string | null | undefined) => void) | null>(EMAIL_LOG_SHOW_ERROR, null)

const status = computed(() => statusOf(props.item))
const type = computed(() => typeOf(props.item))
</script>

<template>
  <div
    data-email-card
    :data-problem="item.problem ? '' : undefined"
    class="flex flex-col gap-1.5"
    :class="item.problem ? 'bg-error/5 shadow-[inset_3px_0_0_var(--ui-error)] -mx-4 px-4 sm:-mx-6 sm:px-6 -my-3 py-3' : ''"
  >
    <div class="flex items-center justify-between gap-2">
      <div class="flex items-center gap-2 min-w-0">
        <UIcon
          :name="type.icon"
          class="size-4 text-muted shrink-0"
        />
        <span class="text-sm font-medium truncate">{{ t(type.label) }}</span>
      </div>
      <span class="text-xs text-muted shrink-0">{{ formatDate(item.sentAt ?? item.createdAt) }}</span>
    </div>

    <p class="font-mono text-sm break-all">
      {{ item.recipientEmail }}
    </p>

    <div class="flex items-center gap-2">
      <UBadge
        :color="(status.color as any)"
        variant="subtle"
      >
        <UIcon
          :name="status.icon"
          class="size-3 mr-1"
        />
        {{ t(status.label) }}
      </UBadge>
      <UButton
        v-if="item.error"
        icon="i-lucide-alert-triangle"
        variant="ghost"
        color="error"
        size="xs"
        :aria-label="t('emailLogs.errorDetails')"
        @click="showError?.(item.error)"
      />
    </div>

    <p
      v-if="item.problem"
      data-problem-reason
      class="text-xs text-error"
    >
      {{ t(reasonKey(item)) }}
    </p>
  </div>
</template>
