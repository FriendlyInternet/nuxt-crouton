/**
 * Page-colour hints for the browser chrome (#5199).
 *
 * iOS Safari 26 tints its top and bottom bars from the page colour it samples
 * on load and does not re-read it when only a class on `<html>` changes (a
 * colour-mode switch). These pure helpers read the page's real computed
 * background so the `crouton-theme-color` plugin can write
 * `<meta name="theme-color">` + `<meta name="color-scheme">` and nudge the fixed
 * admin frame to repaint. They take a `Document` so they test without Nuxt.
 */

export type ColorScheme = 'light' | 'dark'

export interface ThemeColorSync {
  themeColor: string
  colorScheme: ColorScheme
}

/** Nuxt UI neutral name → its 900 shade, used as the first-paint dark hint. */
export const DARK_FALLBACK: Record<string, string> = {
  slate: '#0f172a',
  gray: '#111827',
  zinc: '#18181b',
  neutral: '#171717',
  stone: '#1c1917'
}

/** The dark first-paint colour for a Nuxt UI neutral; slate (Nuxt UI's default) when unknown. */
export function darkFallbackFor(name: string | undefined | null): string {
  return (name && DARK_FALLBACK[name]) || DARK_FALLBACK.slate!
}

function isTransparent(color: string | null | undefined): boolean {
  if (!color) return true
  const c = color.replace(/\s+/g, '').toLowerCase()
  return c === 'transparent' || c === 'rgba(0,0,0,0)' || /^rgba\(.*,0(\.0+)?\)$/.test(c)
}

function computedBg(doc: Document, el: Element | null): string | null {
  const view = doc.defaultView
  if (!el || !view) return null
  return view.getComputedStyle(el).backgroundColor || null
}

/** The page's real computed background: body's, else html's, else null. */
export function pageBackground(doc: Document): string | null {
  const body = computedBg(doc, doc.body)
  if (!isTransparent(body)) return body
  const html = computedBg(doc, doc.documentElement)
  if (!isTransparent(html)) return html
  return null
}

function channel(v: number): number {
  const s = v / 255
  return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4
}

/** 'dark' when the colour's relative luminance is below 0.5, else 'light'; null if unparseable. */
const RGB = /^\s*rgba?\(\s*(\d+(?:\.\d+)?)[\s,]+(\d+(?:\.\d+)?)[\s,]+(\d+(?:\.\d+)?)/i

function luminance(m: RegExpMatchArray): number {
  return 0.2126 * channel(Number(m[1])) + 0.7152 * channel(Number(m[2])) + 0.0722 * channel(Number(m[3]))
}

export function schemeFor(color: string | null | undefined): ColorScheme | null {
  const m = (color ?? '').match(RGB)
  if (!m) return null
  return luminance(m) < 0.5 ? 'dark' : 'light'
}

/** What to write into the head, or null when the page colour is unknown. */
export function syncThemeColor(doc: Document): ThemeColorSync | null {
  const themeColor = pageBackground(doc)
  if (!themeColor) return null
  const colorScheme = schemeFor(themeColor)
  if (!colorScheme) return null
  return { themeColor, colorScheme }
}

/**
 * Make Safari 26 repaint and re-sample the fixed admin frame: set its inline
 * background to the new page colour on the next frame, clear it one frame later.
 * No `.crouton-doc-scroll` frame (public pages) → does nothing.
 */
export function nudgeFixedFrame(
  doc: Document,
  raf: (cb: FrameRequestCallback) => number = cb => requestAnimationFrame(cb)
): void {
  const frame = doc.querySelector<HTMLElement>('.crouton-doc-scroll')
  if (!frame) return
  const color = pageBackground(doc)
  if (!color) return
  raf(() => {
    frame.style.backgroundColor = color
    raf(() => {
      frame.style.removeProperty('background-color')
    })
  })
}
