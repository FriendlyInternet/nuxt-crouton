import { ref, shallowRef } from 'vue'
import { buildAnnotation } from '../overlay/capture'
import { readEnvProfile } from '../overlay/envProfile'
import { isFeedbackUiTarget } from '../overlay/modalPassthrough'
import { CROUTON_UI_CLASS } from '../overlay/developerMenu'
import { getConsoleVisit } from '../tools/console-visit'
import type { NoteTarget } from '../overlay/noteTarget'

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

/**
 * One message for the reviewer, shaped for Nuxt UI's `useToast().add()` (#5375). The caller
 * passes a `notify` function into `send()` because `useToast()` only works in component setup
 * (it calls `inject()`, which fails after an `await`).
 */
export type AnnotateToast = {
  title: string
  duration?: number
  /** Always `crouton-ui`: marks the teleported toast as overlay UI so a tap on it isn't annotated (#5400). */
  class?: string
  actions?: { label: string, to: string, target: '_blank' }[]
}

type Notify = (t: AnnotateToast) => void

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

/** The stamped source file of `el` (or its nearest stamped ancestor), else 'unknown'. */
function sourceFileOf(el: Element): string {
  return el.closest('[data-feedback-src]')?.getAttribute('data-feedback-src') ?? 'unknown'
}

/** Where the comment panel opens: under `el`, clamped so the box (with the #5433 switch) stays on screen. */
function panelSpot(el: Element): { left: number, top: number } {
  const r = el.getBoundingClientRect()
  return {
    left: Math.max(8, Math.min(r.left, window.innerWidth - 312)),
    top: Math.max(8, Math.min(r.bottom + 8, window.innerHeight - 290))
  }
}

/** A click that should open the panel: selecting, on a page element, not our own UI. */
function pickable(e: MouseEvent): e is MouseEvent & { target: Element } {
  return selecting.value && e.target instanceof Element && !isOurs(e.target)
}

function onClick(e: MouseEvent): void {
  if (!pickable(e)) return
  e.preventDefault()
  e.stopPropagation()
  const el = e.target
  hover.value = boxOf(el)
  panel.value = { el, file: sourceFileOf(el), ...panelSpot(el) }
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

/** A plain message, gone after 2.6 s. */
function message(title: string): AnnotateToast {
  return { title, duration: 2600, class: CROUTON_UI_CLASS }
}

/** A successful send: a linked ticket on a staging review build (stays until closed), else "Sent ✓". */
function toastForOk(data: AnswerData): AnnotateToast {
  if (typeof data.issueUrl === 'string') {
    return { title: `Ticket #${data.issueNumber} créé`, duration: 0, class: CROUTON_UI_CLASS, actions: [{ label: 'Open', to: data.issueUrl, target: '_blank' }] }
  }
  return message('Sent ✓')
}

function notSentText(error: string | null | undefined): string {
  return error ? `Not sent: ${error.slice(0, 50)}` : 'Not sent'
}

/** The toast for the dispatcher's answer: a linked ticket, "Sent ✓", or why not. */
function toastForAnswer(res: FeedbackAnswer | undefined): AnnotateToast {
  const { data, error } = res ?? {}
  if (data?.ok) return toastForOk(data)
  return message(notSentText(error))
}

/** The HTTP status of a failed `$fetch`, if any. */
function errorStatus(e: unknown): number | undefined {
  const err = (e ?? {}) as { statusCode?: number, status?: number }
  return err.statusCode ?? err.status
}

/**
 * The toast for a failed request. The server answers 401 for signed out, unverified and
 * not-a-reviewer alike, so the text names who may send rather than guessing why (#5375).
 */
function toastForError(e: unknown): AnnotateToast {
  return message(errorStatus(e) === 401 ? 'Only the review login can send notes here' : 'Request failed')
}

/** `{ target }` when a target was chosen, else nothing — so the body has no `target` key (#5433). */
function targetPart(target?: NoteTarget): { target: NoteTarget } | Record<string, never> {
  return target ? { target } : {}
}

/** The POST body for a note on `el`: the annotation, the console visit and the target. */
function noteBody(el: Element, trimmed: string, target?: NoteTarget): Record<string, unknown> {
  const { pathname, origin, search } = window.location
  return { ...buildAnnotation(el, trimmed, pathname, readEnvProfile(), origin + pathname + search), ...takeVisit(), ...targetPart(target) }
}

async function send(text: string, notify: Notify, target?: NoteTarget): Promise<void> {
  const p = panel.value
  const trimmed = text.trim()
  if (!p || !trimmed) return
  sending.value = true
  const body = noteBody(p.el, trimmed, target)
  try {
    const res = await $fetch<FeedbackAnswer>('/api/_feedback', { method: 'POST', body })
    notify(toastForAnswer(res))
  }
  catch (e) {
    notify(toastForError(e))
  }
  finally {
    sending.value = false
    closePanel()
  }
}

/**
 * Annotate state + controls. The tool's activate/deactivate map to start/stop;
 * the overlay component renders `hover`/`panel` and shows `send`'s messages as toasts.
 */
export function useAnnotate() {
  return { selecting, hover, panel, sending, start, stop, closePanel, send }
}
