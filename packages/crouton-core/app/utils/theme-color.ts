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
  return c === 'transparent' || c === 'rgba(0,0,0,0)' || /^rgba\(.*,0(?:\.0+)?\)$/.test(c)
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

const RGB = /^\s*rgba?\(\s*(\d+(?:\.\d+)?)[\s,]+(\d+(?:\.\d+)?)[\s,]+(\d+(?:\.\d+)?)/i
const HEX = /^\s*#([0-9a-f]{3,8})\s*$/i
// oklch(L C H) / oklab(L a b): what real browsers report for Nuxt UI 4 / Tailwind 4 colours.
const OK = /^\s*(oklch|oklab)\(\s*([-\d.]+%?|none)\s+([-\d.]+%?|none)\s+([-\d.]+(?:deg)?%?|none)/i

type Rgb = [number, number, number]

function num(v: string, percentScale: number): number {
  if (v === 'none') return 0
  return v.endsWith('%') ? (Number.parseFloat(v) / 100) * percentScale : Number.parseFloat(v)
}

function encode(v: number): number {
  const c = v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055
  return Math.round(Math.min(1, Math.max(0, c)) * 255)
}

function oklabToRgb(L: number, a: number, b: number): Rgb {
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3
  const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3
  const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3
  return [
    encode(4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s),
    encode(-1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s),
    encode(-0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s)
  ]
}

/** Parse rgb()/rgba(), #hex, oklch() and oklab() into 0–255 sRGB; null for anything else. */
export function toRgb(color: string | null | undefined): Rgb | null {
  const c = color ?? ''
  const rgb = c.match(RGB)
  if (rgb) return [Number(rgb[1]), Number(rgb[2]), Number(rgb[3])]
  const hex = c.match(HEX)?.[1]
  if (hex && [3, 4, 6, 8].includes(hex.length)) {
    const full = hex.length <= 4 ? [...hex].map(h => h + h).join('') : hex
    return [0, 2, 4].map(i => Number.parseInt(full.slice(i, i + 2), 16)) as Rgb
  }
  const ok = c.match(OK)
  if (ok) {
    const L = num(ok[2]!, 1)
    if (ok[1]!.toLowerCase() === 'oklab') return oklabToRgb(L, num(ok[3]!, 0.4), num(ok[4]!, 0.4))
    const C = num(ok[3]!, 0.4)
    const h = (Number.parseFloat(ok[4]!) || 0) * Math.PI / 180
    return oklabToRgb(L, C * Math.cos(h), C * Math.sin(h))
  }
  return null
}

function hexOf([r, g, b]: Rgb): string {
  return `#${[r, g, b].map(v => v.toString(16).padStart(2, '0')).join('')}`
}

/** 'dark' when the colour's relative luminance is below 0.5, else 'light'; null if unparseable. */
export function schemeFor(color: string | null | undefined): ColorScheme | null {
  const rgb = toRgb(color)
  if (!rgb) return null
  const lum = 0.2126 * channel(rgb[0]) + 0.7152 * channel(rgb[1]) + 0.0722 * channel(rgb[2])
  return lum < 0.5 ? 'dark' : 'light'
}

/**
 * What to write into the head, or null when the page colour is unknown.
 * rgb()/hex are written as-is; oklch()/oklab() are converted to hex so every
 * browser's `theme-color` parser accepts them.
 */
export function syncThemeColor(doc: Document): ThemeColorSync | null {
  const bg = pageBackground(doc)
  if (!bg) return null
  const colorScheme = schemeFor(bg)
  if (!colorScheme) return null
  const themeColor = /^\s*(?:rgb|#)/i.test(bg) ? bg : hexOf(toRgb(bg)!)
  return { themeColor, colorScheme }
}

/**
 * Never leave the bars on the old colour: when the page colour can't be read,
 * fall back to the colour mode (white, or the neutral's 900 shade in dark).
 */
export function themeColorFor(doc: Document, mode: string | undefined, darkFallback: string): ThemeColorSync {
  return syncThemeColor(doc) ?? (mode === 'dark'
    ? { themeColor: darkFallback, colorScheme: 'dark' }
    : { themeColor: '#ffffff', colorScheme: 'light' })
}

/**
 * Make Safari 26 repaint and re-sample the fixed admin frame: set its inline
 * background to the new page colour (default: the computed one) on the next frame, clear it one frame later.
 * No `.crouton-doc-scroll` frame (public pages) → does nothing.
 */
export function nudgeFixedFrame(
  doc: Document,
  raf: (cb: FrameRequestCallback) => number = cb => requestAnimationFrame(cb),
  color: string | null = pageBackground(doc)
): void {
  const frame = doc.querySelector<HTMLElement>('.crouton-doc-scroll')
  if (!frame) return
  if (!color) return
  raf(() => {
    frame.style.backgroundColor = color
    raf(() => {
      frame.style.removeProperty('background-color')
    })
  })
}
