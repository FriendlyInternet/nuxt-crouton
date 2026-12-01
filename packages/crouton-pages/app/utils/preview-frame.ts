/**
 * The editor's width-picking preview (#4622): the page is laid out inside an iframe at a
 * real device width (so its window breakpoints follow that width), then scaled to fit.
 * Pure helpers, unit-tested in test/preview-frame.test.ts.
 */

/** The widths the preview offers, in CSS pixels. */
export const PREVIEW_WIDTHS = {
  phone: 390,
  tablet: 820,
  desktop: 1280,
  wide: 1600
} as const

export type PreviewWidthKey = keyof typeof PREVIEW_WIDTHS

/** Parent → frame: here is the page to render. */
export const PREVIEW_MESSAGE_TYPE = 'crouton-pages:preview'
/** Frame → parent: I'm mounted and listening. */
export const PREVIEW_READY_TYPE = 'crouton-pages:preview-ready'

/**
 * The frame keeps the chosen width; the scale shrinks it to fit the box (never above 1).
 * An unmeasured box (width ≤ 0) gets scale 1 until it is measured.
 */
export function frameLayout(boxWidth: number, chosenWidth: number): { frameWidth: number, scale: number } {
  if (!(boxWidth > 0) || !(chosenWidth > 0)) return { frameWidth: chosenWidth, scale: 1 }
  return { frameWidth: chosenWidth, scale: Math.min(1, boxWidth / chosenWidth) }
}

/**
 * Accept only same-origin messages of the preview type that carry a page object.
 * Everything else (devtools, extensions, other frames) is ignored.
 */
type PreviewMessageData = { type: typeof PREVIEW_MESSAGE_TYPE, page: Record<string, unknown>, locale?: unknown }

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}

function isPreviewData(data: unknown): data is PreviewMessageData {
  return isObject(data) && data.type === PREVIEW_MESSAGE_TYPE && isObject(data.page)
}

export function acceptPreviewMessage<P extends Record<string, unknown> = Record<string, unknown>>(
  event: { origin: string, data: unknown },
  ownOrigin: string
): { page: P, locale: string | undefined } | null {
  if (event.origin !== ownOrigin || !isPreviewData(event.data)) return null
  const { page, locale } = event.data
  return { page: page as P, locale: typeof locale === 'string' ? locale : undefined }
}

export type PreviewLayout = 'default' | 'full-height' | 'full-screen'

/** The public layout a previewed page asks for; anything unknown is 'default'. */
export function previewLayout(layout: unknown): PreviewLayout {
  return layout === 'full-height' || layout === 'full-screen' ? layout : 'default'
}

function asObject(value: unknown): Record<string, unknown> {
  return isObject(value) ? value : {}
}

function parseJsonObject(text: string): Record<string, unknown> {
  try {
    return asObject(JSON.parse(text))
  } catch {
    return {}
  }
}

/** A page config arrives as an object or a JSON string; anything else is empty. */
export function parseConfig(config: unknown): Record<string, unknown> {
  return typeof config === 'string' ? parseJsonObject(config) : asObject(config)
}

/** Frame → parent: is this the ready message from our own frame? */
export function isReadyMessage(
  event: { origin: string, source: unknown, data: unknown },
  ownOrigin: string,
  frameWindow: unknown
): boolean {
  return isFromFrame(event, ownOrigin, frameWindow) && isObject(event.data) && event.data.type === PREVIEW_READY_TYPE
}

function isFromFrame(event: { origin: string, source: unknown }, ownOrigin: string, frameWindow: unknown): boolean {
  return !!frameWindow && event.origin === ownOrigin && event.source === frameWindow
}

/** An empty TipTap doc — the renderer needs at least one paragraph node. */
const EMPTY_PREVIEW_DOC = JSON.stringify({ type: 'doc', content: [{ type: 'paragraph' }] })

function hasBlocks(doc: unknown): doc is Record<string, unknown> {
  return isObject(doc) && Array.isArray(doc.content) && doc.content.length > 0
}

function previewContentString(content: string | Record<string, unknown> | null | undefined): string {
  if (typeof content === 'string') return content
  return hasBlocks(content) ? JSON.stringify(content) : EMPTY_PREVIEW_DOC
}

/**
 * The page the Content tab's Preview sends to the width frame (#4688): a draft regular
 * page carrying only the editor's content — no translations, so the renderer reads
 * `page.content` and shows the visitor view.
 */
export function contentPreviewPage(content: string | Record<string, unknown> | null | undefined): Record<string, unknown> {
  return { id: 'preview', pageType: 'regular', status: 'draft', content: previewContentString(content) }
}

/** The chrome a previewed page gets: its own hideNav, auth controls always hidden. */
export function previewChrome(config: unknown): { hideNav: boolean, hideAuthControls: boolean } {
  return { hideNav: !!parseConfig(config).hideNav, hideAuthControls: true }
}
