import { createDevModeState, type DevModeState } from '../overlay/devMode'

/**
 * Dev mode + reviewer state for a staging review build (#5307) — one module
 * singleton shared by every feedback plugin (like `useFeedbackTools`).
 *
 * `feedback.client.ts` calls `initDevMode` once; before that, `useDevMode()`
 * returns a state with `stagingReview: false`, so tools behave as on a PR
 * preview. The reviewer answer lives only in memory — never in storage — so it is
 * never reused for another user.
 */
const inert = (): DevModeState => createDevModeState({ stagingReview: false, getStorage: () => null })

let current: DevModeState = inert()

export function initDevMode(opts: { stagingReview: boolean }): DevModeState {
  current = createDevModeState({
    stagingReview: opts.stagingReview,
    getStorage: () => window.localStorage,
    fetchFn: window.fetch.bind(window)
  })
  return current
}

export function useDevMode(): DevModeState {
  return current
}

/** Back to the inert state (HMR / test isolation). */
export function resetDevMode(): void {
  current = inert()
}
