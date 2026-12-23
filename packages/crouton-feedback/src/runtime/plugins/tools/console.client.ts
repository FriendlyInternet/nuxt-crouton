import { defineNuxtPlugin, useRuntimeConfig } from 'nuxt/app'
import { useFeedbackTools } from '../../composables/useFeedbackTools'
import { createConsoleTool } from '../../tools/console'
import { installEarlyConsoleCapture } from '../../tools/console-capture'
import { serializeConsoleArgs } from '../../tools/console-serialize'
import { createConsoleShipper, createLogSend, wrapFetchForLogs } from '../../tools/console-ship'
import { setConsoleVisit } from '../../tools/console-visit'

/**
 * Registers the Console (eruda) tool and starts the early-capture buffer at page
 * load (#1080), so load / hydration / mount errors — which fire before eruda's
 * lazy init — are still there when you open Console. Also feeds Vue warnings
 * (warnHandler) and Nuxt's `app:error` hook into the buffer. It never replaces
 * `errorHandler`: Nuxt only removes its start-up error page handler if it is still
 * its own function (#5626). Dev/review-gated, so production ships nothing.
 *
 * #4620: every captured entry (plus failed `fetch` calls) is also redacted and sent
 * to `POST /api/_feedback/logs`, which writes it to Workers Logs. The gate below is
 * the ONLY place the sender is created, so a build without the flag sends nothing.
 */
export default defineNuxtPlugin((nuxtApp) => {
  if (!import.meta.client) return
  if (!(import.meta.dev || useRuntimeConfig().public.croutonFeedback)) return

  // The un-wrapped fetch: the sender's own requests must never be recorded as entries.
  const origFetch: typeof fetch = window.fetch.bind(window)
  const session = Math.random().toString(36).slice(2, 10)
  const shipper = createConsoleShipper({
    session,
    send: createLogSend(origFetch, window.navigator)
  })
  // Annotate reads this on Send so a ticket points at this visit's log entries (#5350).
  setConsoleVisit({ session, start: Date.now(), flush: () => shipper.flush() })

  const capture = installEarlyConsoleCapture(300, {
    onRecord: e => shipper.push({
      level: e.level,
      msg: serializeConsoleArgs(e.args),
      path: window.location.pathname,
      t: e.t
    })
  })

  // Failed requests (status ≥ 400 / network error) become warn/error entries.
  window.fetch = wrapFetchForLogs(origFetch, capture.record, window.location.origin)

  const flushOnHide = () => shipper.flush(true)
  window.addEventListener('pagehide', flushOnHide)
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') flushOnHide()
  })

  const app = nuxtApp.vueApp
  // Start-up errors (via Nuxt's handleVueError) and showError/createError. After loading,
  // Vue logs component errors to console.error, which the capture already records — so no
  // `vue:error` hook (it would log every error twice) and no errorHandler wrap (#5626).
  nuxtApp.hook('app:error', (err) => {
    capture.record('error', ['[Vue] app:error', err])
  })
  const prevWarn = app.config.warnHandler
  app.config.warnHandler = (msg, instance, trace) => {
    capture.record('warn', [`[Vue warn] ${msg}`, trace])
    prevWarn?.(msg, instance, trace)
  }

  // Wire the panel's ✕ to the registry's deactivate so the launcher's active state stays in
  // sync (the tool refers to itself via `toolRef`, assigned before any close click fires).
  const { registerTool, deactivate } = useFeedbackTools()
  const toolRef = createConsoleTool(capture, undefined, () => deactivate(toolRef))
  registerTool(toolRef)
})
