import { ref, shallowRef } from 'vue'
import { buildAnnotation } from '../overlay/capture'
import { readEnvProfile } from '../overlay/envProfile'
import { isFeedbackUiTarget } from '../overlay/modalPassthrough'
import { CROUTON_UI_CLASS } from '../overlay/developerMenu'
import { getConsoleVisit } from '../tools/console-visit'

/** Viewport-relative box for the highlight outline. */
export interface AnnotateBox {
  x: number
  y: number
  width: number
  height: number
}

interface PanelState {
  el: Element
  file: string
  left: number
  top: number
}

// Overlay roots whose own clicks must NOT be treated as page selections.
const OVERLAY_IDS = ['__feedback_launcher_root', '__feedback_annotate_root']

// Client-only singleton state, driven by the registered Annotate tool and read
// by the AnnotateOverlay component.
const selecting = ref(false)
const hover = ref<AnnotateBox | null>(null)
const panel = shallowRef<PanelState | null>(null)
const sending = ref(false)
const toast = ref<string | null>(null)
// When set, the toast is a link to the ticket Send opened (#5350) and stays until tapped or closed.
const toastLink = ref<string | null>(null)

let toastTimer: ReturnType<typeof setTimeout> | undefined

export function isOurs(t: EventTarget | null): boolean {
  if (typeof Element === 'undefined' || !(t instanceof Element)) return false
  // `[data-crouton-ui]` covers our own UI that Nuxt UI TELEPORTS to <body> (popovers / menus like
  // the launcher's tool switch) — those render OUTSIDE the overlay roots, so an id-only `closest`
  // misses them and the switch becomes an annotation target. The marker catches them too.
  // `.crouton-ui` covers the Developer row + slide-out inside crouton-auth's initials menu (#4686),
  // where Nuxt UI only lets us set a class, not an attribute.
  return isFeedbackUiTarget(t)
    || t.closest(`.${CROUTON_UI_CLASS}`) !== null
    || OVERLAY_IDS.some(id => t.closest(`#${id}`) !== null)
}

function boxOf(el: Element): AnnotateBox {
  const r = el.getBoundingClientRect()
  return { x: r.left, y: r.top, width: r.width, height: r.height }
}

function onMove(e: MouseEvent): void {
  if (!selecting.value || panel.value || isOurs(e.target)) return
  if (e.target instanceof Element) hover.value = boxOf(e.target)
}

function onClick(e: MouseEvent): void {
  if (!selecting.value || isOurs(e.target) || !(e.target instanceof Element)) return
  e.preventDefault()
  e.stopPropagation()
  const el = e.target
  hover.value = boxOf(el)
  const file = (el.closest('[data-feedback-src]') as HTMLElement | null)
    ?.getAttribute('data-feedback-src') ?? 'unknown'
  const r = el.getBoundingClientRect()
  panel.value = {
    el,
    file,
    left: Math.max(8, Math.min(r.left, window.innerWidth - 312)),
    top: Math.max(8, Math.min(r.bottom + 8, window.innerHeight - 220))
  }
}

function onKey(e: KeyboardEvent): void {
  if (e.key === 'Escape') stop()
}

function start(): void {
  if (typeof document === 'undefined') return
  selecting.value = true
  document.addEventListener('mousemove', onMove, true)
  document.addEventListener('click', onClick, true)
  document.addEventListener('keydown', onKey, true)
}

function stop(): void {
  selecting.value = false
  hover.value = null
  panel.value = null
  if (typeof document === 'undefined') return
  document.removeEventListener('mousemove', onMove, true)
  document.removeEventListener('click', onClick, true)
  document.removeEventListener('keydown', onKey, true)
}

function closePanel(): void {
  panel.value = null
  hover.value = null
}

function showToast(msg: string, link?: string): void {
  toast.value = msg
  toastLink.value = link ?? null
  clearTimeout(toastTimer)
  toastTimer = undefined
  // A linked toast stays until the reviewer taps it or closes it.
  if (!link) toastTimer = setTimeout(() => { toast.value = null }, 2600)
}

function dismissToast(): void {
  clearTimeout(toastTimer)
  toastTimer = undefined
  toast.value = null
  toastLink.value = null
}

interface FeedbackAnswer {
  data?: { ok?: boolean, issueUrl?: unknown, issueNumber?: unknown } | null
  error?: string | null
}

/**
 * The console visit (dev/review builds only): ship its buffered entries now so the
 * ticket's log line finds them, and return its session + start for the body (#5350).
 */
function takeVisit(): { visit: { session: string, start: number } } | Record<string, never> {
  const v = getConsoleVisit()
  if (!v) return {}
  try { v.flush() }
  catch { /* a failed flush must never block Send */ }
  return { visit: { session: v.session, start: v.start } }
}

type AnswerData = NonNullable<FeedbackAnswer['data']>

/** A successful send: a linked ticket on a staging review build, else "Sent ✓". */
function toastForOk(data: AnswerData): void {
  if (typeof data.issueUrl === 'string') return showToast(`Ticket #${data.issueNumber} créé`, data.issueUrl)
  showToast('Sent ✓')
}

function notSentText(error: string | null | undefined): string {
  return error ? `Not sent: ${error.slice(0, 50)}` : 'Not sent'
}

/** The toast for the dispatcher's answer: a linked ticket, "Sent ✓", or why not. */
function toastForAnswer(res: FeedbackAnswer | undefined): void {
  const { data, error } = res ?? {}
  if (data?.ok) return toastForOk(data)
  showToast(notSentText(error))
}

/** The HTTP status of a failed `$fetch`, if any. */
function errorStatus(e: unknown): number | undefined {
  const err = (e ?? {}) as { statusCode?: number, status?: number }
  return err.statusCode ?? err.status
}

/** The toast for a failed request: 401 means the reviewer is not signed in. */
function toastForError(e: unknown): void {
  showToast(errorStatus(e) === 401 ? 'Sign in with the review login to send feedback' : 'Request failed')
}

async function send(text: string): Promise<void> {
  const p = panel.value
  const trimmed = text.trim()
  if (!p || !trimmed) return
  sending.value = true
  const visit = takeVisit()
  try {
    const res = await $fetch<FeedbackAnswer>('/api/_feedback', {
      method: 'POST',
      body: { ...buildAnnotation(p.el, trimmed, window.location.pathname, readEnvProfile(), window.location.origin + window.location.pathname + window.location.search), ...visit }
    })
    toastForAnswer(res)
  }
  catch (e) {
    toastForError(e)
  }
  finally {
    sending.value = false
    closePanel()
  }
}

/**
 * Annotate state + controls. The tool's activate/deactivate map to start/stop;
 * the overlay component renders `hover`/`panel`/`toast`.
 */
export function useAnnotate() {
  return { selecting, hover, panel, sending, toast, toastLink, start, stop, closePanel, send, dismissToast }
}
