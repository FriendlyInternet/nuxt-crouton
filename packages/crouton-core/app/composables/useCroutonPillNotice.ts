/**
 * Page notices for the user pill's slide-out (#4612).
 *
 * A page mounts `<CroutonPillNotice>`; while mounted it is registered here and the
 * host shows it (no timer) — the status bar on admin pages, the pill elsewhere. Timed status messages show over it for their normal
 * life, then it comes back. Registration and hosting happen in the browser only
 * (`onMounted`), so nothing leaks from the server render into the payload.
 */
import { computed, onMounted, onUnmounted, watch, type WatchStopHandle } from 'vue'
import { pickPillNotice, pillNoticeMenuGroups, statusToNotice, type PillNoticeData } from '../utils/pill-notice'
import { useCroutonStatus } from './useCroutonStatus'

interface NoticeEntry {
  id: string
  get: () => PillNoticeData
}

function noticeEntries() {
  return useState<NoticeEntry[]>('crouton-pill-notices', () => [])
}

function hostCount() {
  return useState<number>('crouton-pill-hosts', () => 0)
}

export interface PillNoticeOptions {
  /** Label for the retry action on an error message; `onClick` defaults to retry-then-dismiss the current message */
  retry?: { label: string, onClick?: () => void }
}

export function useCroutonPillNotice(options: PillNoticeOptions = {}) {
  const entries = noticeEntries()
  const hosts = hostCount()
  const { current, dismiss } = useCroutonStatus()

  /** Run the current message's retry, then remove the message (shared by the pill and the status bar). */
  function retryCurrent() {
    const s = current.value
    if (!s) return
    s.retry?.()
    dismiss(s.id)
  }
  const retry = options.retry ? { label: options.retry.label, onClick: options.retry.onClick ?? retryCurrent } : undefined

  /** Mounted page notices, oldest first. Getters keep props (loading/disabled) live. */
  const pageNotices = computed<PillNoticeData[]>(() => entries.value.map(e => e.get()))
  const hostActive = computed(() => hosts.value > 0)
  const menuGroups = computed(() => pillNoticeMenuGroups(pageNotices.value))
  const shown = computed<PillNoticeData | undefined>(() => pickPillNotice(
    current.value ? statusToNotice(current.value, retry) : undefined,
    pageNotices.value
  ))

  /** Add a page notice; returns the function that removes it. Call in the browser only. */
  function register(id: string, get: () => PillNoticeData): () => void {
    entries.value = [...entries.value.filter(e => e.id !== id), { id, get }]
    return () => { entries.value = entries.value.filter(e => e.id !== id) }
  }

  return { pageNotices, hostActive, menuGroups, shown, register }
}

/**
 * Each host calls this once (the status bar on admin pages, the pill elsewhere):
 * while `when()` is true (and only in the browser) it counts as a host, so page
 * notices show in it instead of in place. Only one host is active at a time.
 */
export function useCroutonPillHost(when: () => boolean) {
  const hosts = hostCount()
  let held = false
  let stop: WatchStopHandle | undefined

  const take = () => { if (!held) { held = true; hosts.value++ } }
  const release = () => { if (held) { held = false; hosts.value = Math.max(0, hosts.value - 1) } }

  // Not a setup-time immediate watch: that would run during server rendering and leak a host count
  onMounted(() => {
    stop = watch(when, on => (on ? take() : release()), { immediate: true })
  })
  onUnmounted(() => {
    stop?.()
    release()
  })
}
