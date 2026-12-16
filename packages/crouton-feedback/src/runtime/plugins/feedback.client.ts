import { computed, watch } from 'vue'
import { defineNuxtPlugin, useRuntimeConfig } from 'nuxt/app'
import { useFeedbackTools } from '../composables/useFeedbackTools'
import { initDevMode } from '../composables/useDevMode'
import { buildDeveloperMenuItem, type DevModeMenu } from '../overlay/developerMenu'
import type { DevModeState } from '../overlay/devMode'
import type { Router } from 'vue-router'
import FeedbackLauncher from '../components/FeedbackLauncher.vue'
import { mountOverlayInBody } from '../overlay/mount'
import { installModalPassthrough } from '../overlay/modalPassthrough'

/**
 * Mounts the unified feedback-tools launcher.
 *
 * The module only adds this plugin when feedback tools are enabled for the build
 * (local dev, or `NUXT_PUBLIC_CROUTON_FEEDBACK=true`); we double-check at runtime
 * so production ships nothing.
 *
 * The launcher is appended to `<body>` after mount and rendered with the host
 * app's context, so the global Nuxt UI components inside the SFC resolve —
 * without the host app having to place anything in its layout.
 */
/**
 * Staging review build (#5307): tools, launcher, log sending and `?walk=` run only while
 * dev mode is on AND the server says the signed-in user is a reviewer. Init here, before
 * the tool plugins (added after this one) read `useDevMode()`.
 */
function setUpDevMode(router: Router): DevModeState {
  const stagingReview = useRuntimeConfig().public.croutonFeedbackStagingReview === true
  const state = initDevMode({ stagingReview })
  if (!stagingReview) return state
  void state.refreshReviewer()
  // crouton-feedback can't import crouton-auth: a page change (incl. the sign-in /
  // sign-out redirect) is the signal to ask again.
  router.afterEach(() => { void state.refreshReviewer() })
  return state
}

/** The dev-mode bits the Developer row needs; undefined off a staging review build. */
function devModeMenu(state: DevModeState): DevModeMenu | undefined {
  if (!state.stagingReview) return undefined
  return { reviewer: state.reviewer.value, on: state.devMode.value, set: state.setDevMode }
}

export default defineNuxtPlugin((nuxtApp) => {
  if (!import.meta.client) return

  const enabled = import.meta.dev || useRuntimeConfig().public.croutonFeedback
  if (!enabled) return

  const devMode = setUpDevMode(nuxtApp.$router as Router)

  // The "Developer" row in crouton-auth's initials menu (#4686). Provided at the top level
  // (not in `app:mounted`): the UserPill renders before the app mounts. Tools register in
  // their own plugins, possibly later — `tools` is reactive, so the computed fills in.
  const { tools, isActive, toggle, deactivateAll } = useFeedbackTools()
  nuxtApp.provide('croutonUserPillExtras', computed(() => {
    const item = buildDeveloperMenuItem(tools.value, isActive, toggle, devModeMenu(devMode))
    return item ? [[item]] : []
  }))
  // Switching off (or losing reviewer status) closes every open tool, Console included.
  watch(devMode.allowed, (v) => {
    if (!v) deactivateAll()
  })

  nuxtApp.hook('app:mounted', () => {
    mountOverlayInBody(FeedbackLauncher, nuxtApp.vueApp._context, '__feedback_launcher_root')
    // Keep our UI tappable/focusable over an open modal without dismissing it (#4616).
    installModalPassthrough()
  })
})
