<script setup lang="ts">
/**
 * CroutonUserPill
 *
 * One pill for account + status: who you are (member / PIN visitor / signed out)
 * and what just happened (the crouton-core status feed). Menu content comes from
 * useUserMenuItems() — not re-implemented here.
 *
 * @example
 * ```vue
 * <CroutonUserPill />
 * <CroutonUserPill placement="inline" :extra-items="[{ label: 'Manage site', to: '/admin' }]" />
 * <CroutonUserPill placement="fixed" on-top :floating-status="false" /> <!-- admin layouts, next to <CroutonStatusBar /> -->
 * ```
 *
 * `floatingStatus` (default true): false turns off only the pill's own message display, its
 * page-notice hosting and the notice menu group — the unread dot, badge and Récent stay. The
 * admin layouts pass false and show messages in crouton-core's `CroutonStatusBar` (#5193).
 */
import type { DropdownMenuItem } from '@nuxt/ui'

interface Props {
  /** Show the status feed inside the pill */
  showStatus?: boolean
  /** auto = avatar-only under `sm` */
  compact?: 'auto' | 'always' | 'never'
  /** fixed = bottom-left overlay; inline = sits in the parent's flex row */
  placement?: 'fixed' | 'inline'
  /** Extra menu items (e.g. "Manage site"), rendered above sign out */
  extraItems?: DropdownMenuItem[]
  /** fixed only, mounted in #teleports: draw above every slide-over, drawer and modal */
  onTop?: boolean
  /** Show messages and page notices in the pill itself; false when a CroutonStatusBar shows them (admin layouts, #5193) */
  floatingStatus?: boolean
}

const props = withDefaults(defineProps<Props>(), {
  showStatus: true,
  compact: 'auto',
  placement: 'fixed',
  extraItems: () => [],
  onTop: false,
  floatingStatus: true
})

const { t } = useT()
const route = useRoute()
const { user, userInitials, dropdownItems, preferenceItems } = useUserMenuItems()
const { currentTeam, currentRole } = useTeam()
// "See all" activity opens the activity page: `activity:view` (#4105); browser-only (cached public pages)
const canViewActivity = useCan('activity:view', { server: false })
const { current, recent, unread, markAllSeen, dismiss, refreshTeamEvents } = useCroutonStatus()
// Timed messages + page notices (`<CroutonPillNotice>`, #4612); retry is the error message's action
const { shown, menuGroups } = useCroutonPillNotice({ retry: { label: t('userPill.retry'), onClick: retry } })
const { hasApp } = useCroutonApps()
const { teamSlug } = useTeamContext()
// While the account panel is open the pill drops its z-50 and sits under that sheet (#5077)
const { isOpen: accountPanelOpen } = useAccountSettingsModal()
// Mirrored for crouton-core's CroutonStatusBar, which can't read the crouton-auth modal (#5193); browser-only
const accountSheetOpen = useState<boolean>('crouton-account-sheet-open', () => false)
onMounted(() => {
  watch(accountPanelOpen, (v) => { accountSheetOpen.value = !!v }, { immediate: true })
})

const pageChrome = useState<{ hideNav?: boolean, hideAuthControls?: boolean }>('pageChrome', () => ({}))
const scopedSession = useState<{ displayName: string } | null>('crouton:scoped-session', () => null)

const loginUrl = computed(() => `/auth/login?redirect=${encodeURIComponent(route.fullPath)}&dismissible=1`)

async function logoutScopedSession() {
  await (useNuxtApp().hooks as any).callHook('crouton:scoped-session:logout')
  reloadNuxtApp({ force: true })
}

// Relative time, refreshed while the menu is open
const now = ref(Date.now())
let timer: ReturnType<typeof setInterval> | null = null
onMounted(() => { timer = setInterval(() => { now.value = Date.now() }, 10_000) })
onUnmounted(() => { if (timer) clearInterval(timer) })

function timeAgo(ts: number): string {
  const diff = Math.floor((now.value - ts) / 1000)
  if (diff < 10) return t('userPill.justNow')
  if (diff < 60) return t('statusBar.secondsAgo', { count: diff })
  const mins = Math.floor(diff / 60)
  if (mins < 60) return t('statusBar.minutesAgo', { count: mins })
  return t('statusBar.hoursAgo', { count: Math.floor(mins / 60) })
}

const TYPE_ICON_COLOR: Record<string, string> = {
  success: 'text-success',
  info: 'text-info',
  warning: 'text-warning',
  error: 'text-error'
}

const TYPE_SURFACE: Record<string, string> = {
  success: 'bg-default bg-linear-to-r from-success/10 to-success/10 border-success/30 text-success',
  info: 'bg-default bg-linear-to-r from-info/10 to-info/10 border-info/30 text-info',
  // Warning text in yellow is unreadable on the pale tint (#4612): only the border/tint is yellow
  warning: 'bg-default bg-linear-to-r from-warning/15 to-warning/15 border-warning text-highlighted',
  error: 'bg-default bg-linear-to-r from-error/10 to-error/10 border-error/30 text-error',
  primary: 'bg-default bg-linear-to-r from-primary/10 to-primary/10 border-primary/30 text-primary',
  neutral: 'bg-muted border-default text-default'
}

const TYPE_DOT: Record<string, string> = {
  success: 'bg-success',
  info: 'bg-info',
  warning: 'bg-warning',
  error: 'bg-error',
  primary: 'bg-primary',
  neutral: 'bg-primary'
}

const status = computed(() => (props.showStatus && props.floatingStatus ? shown.value : undefined))
// Page notice menu items (e.g. Undo) only when this pill shows the notice, so they never show twice
const noticeGroups = computed(() => (props.floatingStatus ? menuGroups.value : []))
// A page notice (not a timed message) is showing: on a phone the fixed pill then spans the width (#4612)
const pageNoticeOpen = computed(() => !!status.value && !current.value)
const widePill = computed(() => pageNoticeOpen.value && props.placement === 'fixed')
const surface = computed(() => (status.value ? TYPE_SURFACE[status.value.color ?? 'neutral'] : 'bg-muted border-default text-default'))
const dotClass = computed(() => {
  if (status.value) return TYPE_DOT[status.value.color ?? 'neutral']
  if (props.showStatus && unread.value > 0) return 'bg-warning'
  return 'bg-primary'
})

const showControls = computed(() => !pageChrome.value.hideAuthControls)
const isMember = computed(() => !!user.value)
const isVisitor = computed(() => !isMember.value && !!scopedSession.value)
// Signed-out visitors (and members on pages that hide auth controls) get a small
// round settings button: language + dark mode (+ theme), plus Sign in when allowed.
const showGuest = computed(() => !isVisitor.value && (!isMember.value || !showControls.value))
const visible = computed(() => (isMember.value && showControls.value) || isVisitor.value || showGuest.value)
// Page notices show here only while the slide-out exists (never the guest button) and the pill
// shows messages itself (not with floatingStatus=false, #5193); browser-only
useCroutonPillHost(() => visible.value && !showGuest.value && props.showStatus && props.floatingStatus)

// onTop: the parent mounts the pill in #teleports (admin layouts), where z-50 competes at the
// page's top level, above every Nuxt UI overlay (they carry no z-index) — inside UDashboardGroup
// (fixed) z-50 was capped (#5077)
const teleported = computed(() => props.onTop && props.placement === 'fixed')
const pillLayer = computed(() => {
  if (!teleported.value) return 'z-50'
  // pointer-events-auto undoes a modal's body{pointer-events:none}
  return accountPanelOpen.value ? 'pointer-events-auto' : 'z-50 pointer-events-auto'
})
// Stop the tap reaching an open slide-over/modal's outside-click handler, so it stays open
function onRootPointerdown(e: PointerEvent) {
  if (teleported.value) e.stopPropagation()
}

// A fixed pill sets --crouton-pill-space on :root (fixed values per state, utils/pillSpace.ts),
// so page panels and body-level slide-overs can end above it; server-rendered, no jump
if (props.placement === 'fixed') {
  useHead({
    style: [{ key: 'crouton-pill-space', textContent: () => pillSpaceCss(visible.value ? 'shown' : 'hidden') }]
  })
}

// Extra groups from another package (crouton-feedback's "Developer" row on test builds, #4686).
// While they show, count this pill so the floating glasses button can step aside; browser-only.
const pillExtras = useNuxtApp().$croutonUserPillExtras
const extrasHosts = useState<number>('crouton-user-pill-extras-hosts', () => 0)
let extrasHeld = false
let stopExtrasWatch: (() => void) | undefined
const takeExtras = () => { if (!extrasHeld) { extrasHeld = true; extrasHosts.value++ } }
const releaseExtras = () => { if (extrasHeld) { extrasHeld = false; extrasHosts.value = Math.max(0, extrasHosts.value - 1) } }
onMounted(() => {
  stopExtrasWatch = watch(
    () => visible.value && !showGuest.value && !!pillExtras?.value?.length,
    on => (on ? takeExtras() : releaseExtras()),
    { immediate: true }
  )
})
onUnmounted(() => {
  stopExtrasWatch?.()
  releaseExtras()
})

const displayName = computed(() => (isVisitor.value ? scopedSession.value!.displayName : user.value?.name ?? ''))
const firstName = computed(() => displayName.value.split(' ')[0])
const initial = computed(() => (isVisitor.value ? (displayName.value[0] ?? '?').toUpperCase() : userInitials.value))
const showName = computed(() => props.compact === 'never' ? true : props.compact === 'auto')
const nameClass = computed(() => (props.compact === 'auto' ? 'hidden sm:inline' : ''))

const guestMenuItems = computed<DropdownMenuItem[][]>(() => [
  preferenceItems.value,
  ...(!isMember.value && showControls.value
    ? [[{ label: t('userPill.signIn'), icon: 'i-lucide-log-in', to: loginUrl.value }]]
    : [])
])

const menuItems = computed<DropdownMenuItem[][]>(() => {
  if (isVisitor.value) {
    return insertPillExtras([
      ...noticeGroups.value,
      [{ label: `${displayName.value} · ${t('userPill.helper')}`, avatar: { text: initial.value, alt: displayName.value }, type: 'label' }],
      preferenceItems.value,
      [{ label: t('userPill.signOutHelper'), icon: 'i-lucide-log-out', color: 'error', onSelect: logoutScopedSession }]
    ], pillExtras?.value)
  }

  const subtitle = [currentTeam.value?.name, currentRole.value].filter(Boolean).join(' · ')
  const header: DropdownMenuItem[] = [{
    label: displayName.value,
    description: subtitle || undefined,
    avatar: { src: user.value?.image ?? undefined, alt: displayName.value, text: initial.value },
    type: 'label'
  } as DropdownMenuItem]

  const recentEntries: DropdownMenuItem[] = props.showStatus
    ? recent.value.map(m => ({
        label: m.text,
        icon: m.icon,
        description: m.description ? `${m.description} · ${timeAgo(m.timestamp)}` : timeAgo(m.timestamp),
        class: TYPE_ICON_COLOR[m.type],
        onSelect: (e: Event) => e.preventDefault()
      } as DropdownMenuItem))
    : []

  const seeAll: DropdownMenuItem | null = hasApp('events') && teamSlug.value && canViewActivity.value
    ? { label: t('userPill.seeAll'), icon: 'i-lucide-list', to: `/admin/${teamSlug.value}/activity` } as DropdownMenuItem
    : null

  // Recent entries + "See all" live in one slide-out, like "Langue" (#3986)
  const recentItem = buildRecentMenuItem({ label: t('userPill.recent'), entries: recentEntries, seeAll })

  // First group of dropdownItems is the user header — replaced by ours above
  const [, ...rest] = dropdownItems.value
  const withExtras = props.extraItems.length ? [rest[0] ?? [], props.extraItems, ...rest.slice(1)] : rest
  // Page notice items (e.g. Undo) go first (#4612)
  return insertPillExtras([...noticeGroups.value, header, ...(recentItem ? [[recentItem]] : []), ...withExtras], pillExtras?.value)
})

// Opening marks everything seen, so the in-menu badge shows the count from just before opening
const unreadAtOpen = ref(0)

function onOpenChange(open: boolean) {
  if (!open) return
  refreshTeamEvents()
  unreadAtOpen.value = unread.value
  markAllSeen()
  if (current.value?.type === 'error') dismiss(current.value.id)
}

function retry() {
  const s = current.value
  if (!s) return
  s.retry?.()
  dismiss(s.id)
}
</script>

<template>
  <!-- One pill, seven display states; the branches are display variations, not independent logic -->
  <!-- Bottom gap: the home-indicator inset minus 20px still clears the indicator bar. Phones (below sm) get no floor of our own — Safari's floating bar already adds its gap; sm and up keep the 12px floor. The pill's space comes from pillSpaceCss (utils/pillSpace.ts); keep its numbers in step with the bottom offsets here (#4612, #4571, #5077) -->
  <!-- fallow-ignore-next-line complexity -->
  <div v-if="visible"
    @pointerdown="onRootPointerdown"
    :class="placement === 'fixed'
      ? ['fixed', pillLayer, 'left-3 bottom-[max(0px,calc(env(safe-area-inset-bottom)_-_1.25rem))] sm:bottom-[max(0.75rem,calc(env(safe-area-inset-bottom)_-_1.25rem))]', widePill ? 'max-sm:right-3' : '']
      : 'relative shrink-0'"
  >
    <UDropdownMenu
      v-if="showGuest"
      :items="guestMenuItems"
      :content="placement === 'fixed' ? { align: 'start', side: 'top' } : { align: 'end', side: 'bottom' }"
      :ui="{ content: 'w-64 z-[60]' }"
    >
      <UButton
        color="neutral"
        variant="outline"
        icon="i-lucide-circle-user-round"
        class="size-11 justify-center rounded-full bg-muted"
        :aria-label="t('userPill.accountAndStatus')"
      />
    </UDropdownMenu>

    <div
      v-else
      data-testid="user-pill-bar"
      class="flex h-11 items-center rounded-full border transition-colors duration-300"
      :class="[surface, placement === 'fixed' ? 'flex-row-reverse' : '', widePill ? 'max-sm:w-full' : '']"
    >
      <!-- Status message: widens via max-width; the feed owns the lifetime -->
      <div
        class="overflow-hidden transition-[max-width,opacity] duration-300 ease-out"
        :class="[
          status ? 'max-w-[min(260px,calc(100vw-8rem))] opacity-100' : 'max-w-0 opacity-0',
          widePill ? 'max-sm:max-w-none max-sm:min-w-0 max-sm:flex-1' : ''
        ]"
        aria-live="polite"
      >
        <CroutonPillNotice
          v-if="status"
          hosted
          :title="status.title"
          :icon="status.icon"
          :color="status.color"
          :actions="status.actions"
          :class="placement === 'fixed' ? 'pl-1 pr-3' : 'pl-3 pr-1'"
        >
          <div v-if="status.hasSlot" id="crouton-pill-notice-slot" />
        </CroutonPillNotice>
      </div>

      <UDropdownMenu
        :items="menuItems"
        :content="placement === 'fixed' ? { align: 'start', side: 'top' } : { align: 'end', side: 'bottom' }"
        :ui="{ content: 'w-72 sm:w-80 z-[60]' }"
        @update:open="onOpenChange"
      >
        <template #recent-trailing>
          <UBadge
            v-if="unreadAtOpen > 0"
            :label="String(unreadAtOpen)"
            color="warning"
            variant="subtle"
            size="sm"
          />
          <UIcon name="i-lucide-chevron-right" class="size-5 shrink-0 text-dimmed" />
        </template>
        <button
          type="button"
          data-testid="user-pill"
          class="relative flex h-11 min-w-11 items-center gap-2 rounded-full pl-1.5 pr-1.5 text-default focus-visible:outline-2 focus-visible:outline-primary"
          :class="showName && firstName ? 'sm:pr-3' : ''"
          :aria-label="t('userPill.accountAndStatus')"
        >
          <span class="relative">
            <UAvatar
              :src="isMember ? user?.image ?? undefined : undefined"
              :alt="displayName"
              :text="initial"
              size="md"
            />
            <span
              v-if="!isVisitor"
              class="absolute -bottom-0.5 -right-0.5 size-2.5 rounded-full ring-2 ring-default"
              :class="dotClass"
              aria-hidden="true"
            />
          </span>
          <span v-if="showName && firstName" class="max-w-28 truncate text-sm font-medium" :class="nameClass">
            {{ firstName }}
          </span>
          <UBadge
            v-if="isVisitor && showName"
            color="neutral"
            variant="outline"
            size="sm"
            :class="nameClass"
            :label="t('userPill.helper')"
          />
          <UBadge
            v-if="showStatus && unread > 0 && !status"
            color="warning"
            variant="solid"
            size="sm"
            :class="nameClass"
            :label="String(unread)"
          />
          <UIcon
            v-if="!isVisitor"
            name="i-lucide-chevron-down"
            class="size-4 text-muted"
            :class="nameClass"
          />
        </button>
      </UDropdownMenu>
    </div>
  </div>
</template>
