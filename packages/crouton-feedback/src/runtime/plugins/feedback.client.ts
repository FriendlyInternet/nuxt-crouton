import { computed } from 'vue'
import { defineNuxtPlugin, useRuntimeConfig } from 'nuxt/app'
import { useFeedbackTools } from '../composables/useFeedbackTools'
import { buildDeveloperMenuItem } from '../overlay/developerMenu'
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
export default defineNuxtPlugin((nuxtApp) => {
  if (!import.meta.client) return

  const enabled = import.meta.dev || useRuntimeConfig().public.croutonFeedback
  if (!enabled) return

  // The "Developer" row in crouton-auth's initials menu (#4686). Provided at the top level
  // (not in `app:mounted`): the UserPill renders before the app mounts. Tools register in
  // their own plugins, possibly later — `tools` is reactive, so the computed fills in.
  const { tools, isActive, toggle } = useFeedbackTools()
  nuxtApp.provide('croutonUserPillExtras', computed(() => {
    const item = buildDeveloperMenuItem(tools.value, isActive, toggle)
    return item ? [[item]] : []
  }))

  nuxtApp.hook('app:mounted', () => {
    mountOverlayInBody(FeedbackLauncher, nuxtApp.vueApp._context, '__feedback_launcher_root')
    // Keep our UI tappable/focusable over an open modal without dismissing it (#4616).
    installModalPassthrough()
  })
})
