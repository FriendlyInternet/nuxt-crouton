import { computed, ref, type ComputedRef, type Ref } from 'vue'

/**
 * Dev mode on a staging review build (#5307). Pure (storage and fetch injected),
 * so it is unit-tested without a browser.
 *
 * The rule: `allowed = !stagingReview || (devMode && reviewer)`. On PR previews and
 * local dev (`stagingReview` false) it is always true — everything as before.
 *
 * Lives in `overlay/` because the build (`build.config.ts`) only packs the folders
 * it lists — a file directly in `src/runtime/` would be missing from `dist/`.
 */

export const DEV_MODE_KEY = 'crouton-dev-mode'
export const REVIEWER_ENDPOINT = '/api/_feedback/reviewer'

type StorageLike = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>
/** A function, so even touching `window.localStorage` (throws in some private modes) is guarded. */
export type GetStorage = () => StorageLike | null | undefined
type FetchLike = (url: string, init?: RequestInit) => Promise<{ ok: boolean, json: () => Promise<unknown> }>

/** Dev mode as stored; any failure → off. */
export function readDevMode(getStorage: GetStorage): boolean {
  try {
    return getStorage()?.getItem(DEV_MODE_KEY) === '1'
  }
  catch {
    return false
  }
}

/** Store dev mode; any failure is swallowed. */
export function writeDevMode(getStorage: GetStorage, on: boolean): void {
  try {
    const s = getStorage()
    if (on) s?.setItem(DEV_MODE_KEY, '1')
    else s?.removeItem(DEV_MODE_KEY)
  }
  catch {
    // storage unavailable — dev mode lasts for this page only
  }
}

/** The one rule: may tools, the launcher, log sending and `?walk=` run? */
export function reviewGate(s: { stagingReview: boolean, devMode: boolean, reviewer: boolean }): boolean {
  return !s.stagingReview || (s.devMode && s.reviewer === true)
}

/** Ask the server whether the signed-in user is a reviewer; any failure → false. */
export async function fetchReviewer(fetchFn: FetchLike): Promise<boolean> {
  try {
    const res = await fetchFn(REVIEWER_ENDPOINT, { credentials: 'same-origin' })
    if (!res.ok) return false
    const body = await res.json() as { reviewer?: unknown } | null
    return body?.reviewer === true
  }
  catch {
    return false
  }
}

export interface DevModeState {
  stagingReview: boolean
  devMode: Ref<boolean>
  reviewer: Ref<boolean>
  allowed: ComputedRef<boolean>
  /** Dev mode as it was when the page loaded (decides whether the log backlog is sent). */
  devModeAtLoad: boolean
  setDevMode: (on: boolean) => void
  refreshReviewer: () => Promise<void>
}

export function createDevModeState(opts: {
  stagingReview: boolean
  getStorage: GetStorage
  fetchFn?: FetchLike
}): DevModeState {
  const devModeAtLoad = readDevMode(opts.getStorage)
  const devMode = ref(devModeAtLoad)
  const reviewer = ref(false)
  const allowed = computed(() => reviewGate({ stagingReview: opts.stagingReview, devMode: devMode.value, reviewer: reviewer.value }))
  let seq = 0

  const setDevMode = (on: boolean) => {
    writeDevMode(opts.getStorage, on)
    devMode.value = on
  }

  const refreshReviewer = async () => {
    if (!opts.stagingReview || !opts.fetchFn) return
    const mine = ++seq
    const answer = await fetchReviewer(opts.fetchFn)
    // Only the latest question's answer counts — a slow older one never overwrites it.
    if (mine === seq) reviewer.value = answer
  }

  return { stagingReview: opts.stagingReview, devMode, reviewer, allowed, devModeAtLoad, setDevMode, refreshReviewer }
}
