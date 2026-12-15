<script setup lang="ts">
/**
 * CroutonStatusBar — timed messages and page notices at the bottom-left of admin pages (#5193).
 *
 * Shows what the user pill used to grow into: a status-feed message (success, error with
 * Retry, …) or a mounted `<CroutonPillNotice>` (e.g. "Unsaved changes" with Save, its menu
 * items under ⋮). Exists only while there is something to say, and only in apps with the
 * pill (crouton-auth as a layer, `hasStatusPill`); there it is the page-notice host, so the
 * pill on admin pages runs with `:floating-status="false"`. Errors get a close button.
 *
 * The admin layouts mount it in `#teleports` after the pill, so it draws on top of every
 * slide-over and modal (#5077) — except while the account sheet is open
 * (`useState('crouton-account-sheet-open')`, mirrored by the pill).
 *
 * @example
 * ```vue
 * <Teleport to="#teleports">
 *   <CroutonUserPill placement="fixed" on-top :floating-status="false" />
 *   <CroutonStatusBar />
 * </Teleport>
 * ```
 */
import { computed } from 'vue'
import type { PillNoticeAction } from '../utils/pill-notice'
import { useCroutonPillNotice, useCroutonPillHost } from '../composables/useCroutonPillNotice'
import { useCroutonStatus } from '../composables/useCroutonStatus'
import { hasStatusPill } from '../composables/useNotify'

const { t } = useT()
const { current, dismiss } = useCroutonStatus()
const { shown, menuGroups } = useCroutonPillNotice({ retry: { label: t('common.retry'), onClick: retry } })

// Only apps with the pill route messages to the feed; elsewhere notices stay in place (UAlert)
const pill = hasStatusPill(useAppConfig() as { crouton?: { status?: string } })
useCroutonPillHost(() => pill)

// The pill mirrors the account sheet's open state here: the bar then steps under the sheet (#5077)
const accountSheetOpen = useState<boolean>('crouton-account-sheet-open', () => false)

const TYPE_SURFACE: Record<string, string> = {
  success: 'bg-default bg-linear-to-r from-success/10 to-success/10 border-success/30 text-success',
  info: 'bg-default bg-linear-to-r from-info/10 to-info/10 border-info/30 text-info',
  // Warning text in yellow is unreadable on the pale tint (#4612): only the border/tint is yellow
  warning: 'bg-default bg-linear-to-r from-warning/15 to-warning/15 border-warning text-highlighted',
  error: 'bg-default bg-linear-to-r from-error/10 to-error/10 border-error/30 text-error',
  primary: 'bg-default bg-linear-to-r from-primary/10 to-primary/10 border-primary/30 text-primary',
  neutral: 'bg-muted border-default text-default'
}

const surface = computed(() => TYPE_SURFACE[shown.value?.color ?? 'neutral'])
// A page notice (not a timed message) is showing: on a phone the bar spans the width (#4612)
const pageNoticeOpen = computed(() => !!shown.value && !current.value)
const layer = computed(() => (accountSheetOpen.value ? 'pointer-events-auto' : 'z-50 pointer-events-auto'))

// An error never expires on its own: it always gets a close button, after Retry when there is one
const actions = computed<PillNoticeAction[]>(() => {
  const base = shown.value?.actions ?? []
  const msg = current.value
  if (msg?.type !== 'error') return base
  return [...base, {
    icon: 'i-lucide-x',
    color: 'neutral',
    variant: 'ghost',
    size: 'sm',
    square: true,
    'aria-label': t('common.close'),
    onClick: () => dismiss(msg.id)
  } as PillNoticeAction]
})

function retry() {
  const s = current.value
  if (!s) return
  s.retry?.()
  dismiss(s.id)
}
</script>

<template>
  <!-- Bottom offsets match the pill's (UserPill.vue, utils/pillSpace.ts): the bar sits in its corner (#5077, #4571) -->
  <div
    v-if="pill && shown"
    data-testid="status-bar"
    aria-live="polite"
    class="fixed left-3 bottom-[max(0px,calc(env(safe-area-inset-bottom)_-_1.25rem))] sm:bottom-[max(0.75rem,calc(env(safe-area-inset-bottom)_-_1.25rem))] flex h-11 items-center rounded-full border transition-colors duration-300"
    :class="[layer, surface, pageNoticeOpen ? 'max-sm:right-3 sm:max-w-[min(320px,calc(100vw-1.5rem))]' : 'max-w-[min(320px,calc(100vw-1.5rem))]']"
    @pointerdown.stop
  >
    <CroutonPillNotice
      hosted
      :title="shown.title"
      :icon="shown.icon"
      :color="shown.color"
      :actions="actions"
      class="pl-3 pr-1"
    >
      <div v-if="shown.hasSlot" id="crouton-pill-notice-slot" />
    </CroutonPillNotice>
    <UDropdownMenu
      v-if="menuGroups.length"
      :items="menuGroups"
      :content="{ align: 'start', side: 'top' }"
      :ui="{ content: 'z-[60]' }"
    >
      <UButton
        color="neutral"
        variant="ghost"
        icon="i-lucide-ellipsis-vertical"
        size="sm"
        class="mr-1 shrink-0"
        :aria-label="t('table.actions')"
      />
    </UDropdownMenu>
  </div>
</template>
