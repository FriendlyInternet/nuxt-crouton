import { watch } from 'vue'
import { defineNuxtPlugin, useRuntimeConfig } from 'nuxt/app'
import { useFeedbackTools } from '../../composables/useFeedbackTools'
import { useDevMode } from '../../composables/useDevMode'
import { createConsoleTool } from '../../tools/console'
import { installEarlyConsoleCapture } from '../../tools/console-capture'
import { serializeConsoleArgs } from '../../tools/console-serialize'
import { createConsoleShipper, createLogGate, createLogSend, wrapFetchForLogs, type LogGate, type ShipEntry } from '../../tools/console-ship'
import type { CapturedEntry } from '../../tools/console-capture'

/**
 * Registers the Console (eruda) tool and starts the early-capture buffer at page
 * load (#1080), so load / hydration / mount errors — which fire before eruda's
 * lazy init — are still there when you open Console. Also feeds Vue's own error /
 * warn handlers (e.g. "Failed to resolve component") into the buffer, chaining any
 * existing handler. Dev/review-gated, so production ships nothing.
 *
 * #4620: every captured entry (plus failed `fetch` calls) is also redacted and sent
 * to `POST /api/_feedback/logs`, which writes it to Workers Logs. The gate below is
 * the ONLY place the sender is created, so a build without the flag sends nothing.
 *
 * #5307: the sender runs through `createLogGate`. On a staging review build it runs
 * only while `useDevMode().allowed` (dev mode on + verified reviewer); switching off
 * stops sending and restores `fetch`. The capture itself is a local buffer — it sends
 * nothing. One session id per page load.
 */
const toShipEntry = (e: CapturedEntry): ShipEntry => ({
  level: e.level,
  msg: serializeConsoleArgs(e.args),
  path: window.location.pathname,
  t: e.t
})

/** Start the capture (the local buffer eruda replays) and the gated log sender. */
function installLogSending() {
  // The un-wrapped fetch: the sender's own requests must never be recorded as entries.
  const originalFetch = window.fetch
  const origFetch: typeof fetch = originalFetch.bind(window)
  // The capture records nothing during install; `sink.push` is pointed at the gate below.
  const sink = { push: (_entry: ShipEntry) => {} }
  const capture = installEarlyConsoleCapture(300, { onRecord: e => sink.push(toShipEntry(e)) })

  // Failed requests (status ≥ 400 / network error) become warn/error entries.
  const wrapped = wrapFetchForLogs(origFetch, capture.record, window.location.origin)
  const gate = createLogGate({
    session: Math.random().toString(36).slice(2, 10),
    makeShipper: session => createConsoleShipper({ session, send: createLogSend(origFetch, window.navigator) }),
    wrapFetch: () => { window.fetch = wrapped },
    // Only undo our own wrap: another script may have wrapped fetch after us.
    unwrapFetch: () => {
      if (window.fetch === wrapped) window.fetch = originalFetch
    },
    backlog: () => capture.entries.map(toShipEntry)
  })
  sink.push = gate.push
  followRule(gate)

  const flushOnHide = () => gate.flush(true)
  window.addEventListener('pagehide', flushOnHide)
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') flushOnHide()
  })
  return capture
}

/** PR preview / local dev: send from the start, as before. Staging review: only while allowed. */
function followRule(gate: LogGate) {
  const { stagingReview, allowed, devModeAtLoad } = useDevMode()
  if (!stagingReview) return gate.start({ sendBacklog: false })
  watch(allowed, v => (v ? gate.start({ sendBacklog: devModeAtLoad }) : gate.stop()), { immediate: true })
}

export default defineNuxtPlugin((nuxtApp) => {
  if (!import.meta.client) return
  if (!(import.meta.dev || useRuntimeConfig().public.croutonFeedback)) return

  const capture = installLogSending()

  const app = nuxtApp.vueApp
  const prevError = app.config.errorHandler
  app.config.errorHandler = (err, instance, info) => {
    capture.record('error', [`[Vue] ${info}`, err])
    prevError?.(err, instance, info)
  }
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
