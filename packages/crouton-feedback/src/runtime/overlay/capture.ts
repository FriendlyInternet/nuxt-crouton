/**
 * Pure capture helpers for the Annotate tool.
 *
 * Kept DOM-pure (no overlay/plugin glue) so they're unit-testable under happy-dom.
 * They turn a clicked element + comment into the structured `Annotation` payload
 * the `/api/_feedback` endpoint dispatches to the configured sink.
 *
 * Extracted from @fyit/crouton-devtools (epic #960) with neutral naming.
 */

import { type EnvProfile, formatEnv } from './envProfile'

export interface AnnotationBox {
  x: number
  y: number
  width: number
  height: number
}

export interface Annotation {
  /** Page the comment was left on (location.pathname). */
  route: string
  /** A reasonably-unique CSS selector for the clicked element. */
  cssSelector: string
  /** Owning source file from the nearest `data-feedback-src` ancestor, if any. */
  componentFile: string | null
  /** Viewport-relative bounds of the clicked element. */
  boundingBox: AnnotationBox
  /** What the reviewer typed. */
  commentText: string
  /** The environment it was reported from (#1181) — device/browser/size/touch. */
  env: EnvProfile | null
  /** ISO timestamp. */
  createdAt: string
  /** The console visit it was sent from (#5350) — set by Annotate on dev/review builds only. */
  visit?: { session: string, start: number }
  /** Where a note from a PR preview goes (#5415): its PR (default) or a new issue. */
  target?: 'pr' | 'issue'
  /**
   * Full page address (origin + path + query, no hash) (#5359). The server cleans it
   * with `safeUrl` before the note or any sink sees it.
   */
  url?: string
}

/** Build-time source-stamp attribute (see transform/sourceStamp.ts). */
export const SOURCE_ATTR = 'data-feedback-src'

/**
 * Walk up the DOM to the nearest `data-feedback-src` (stamped at build time by
 * the source-stamp transform) so a click resolves to the source file an agent
 * should edit.
 */
export function componentFileFor(el: Element | null): string | null {
  let node: Element | null = el
  while (node) {
    const src = node.getAttribute?.(SOURCE_ATTR)
    if (src) return src
    node = node.parentElement
  }
  return null
}

/** Build a short, reasonably-unique selector path for an element. */
export function cssSelectorFor(el: Element): string {
  if (el.id) return `#${el.id}`
  // A tap on empty space lands on <body>/<html>: name it rather than return '' (#5409).
  if (el.tagName === 'BODY' || el.tagName === 'HTML') return el.tagName.toLowerCase()

  const parts: string[] = []
  let node: Element | null = el
  while (node && node.nodeType === 1 && node.tagName !== 'BODY' && node.tagName !== 'HTML') {
    if (node.id) {
      parts.unshift(`#${node.id}`)
      break
    }
    let part = node.tagName.toLowerCase()
    const parent: Element | null = node.parentElement
    if (parent) {
      const current = node
      const sameTag = Array.from(parent.children).filter(c => c.tagName === current.tagName)
      if (sameTag.length > 1) part += `:nth-of-type(${sameTag.indexOf(current) + 1})`
    }
    parts.unshift(part)
    if (parts.length >= 6) break
    node = parent
  }
  return parts.length ? parts.join(' > ') : 'body'
}

/** Viewport-relative bounds, rounded to whole pixels. */
export function boundingBoxFor(el: Element): AnnotationBox {
  const r = el.getBoundingClientRect()
  return {
    x: Math.round(r.x),
    y: Math.round(r.y),
    width: Math.round(r.width),
    height: Math.round(r.height)
  }
}

/**
 * Render an annotation into agent-readable Markdown. Pure (no DOM) so it's shared
 * by the server dispatcher and unit-tested directly. The `🎯 Preview feedback`
 * header + `Component:` line are the contract a subscribed agent keys off to find
 * the file to edit.
 */
export function formatAnnotationMarkdown(a: Annotation, build?: { sha?: string, repo?: string }): string {
  const b = a.boundingBox
  return [
    '🎯 **Preview feedback**',
    '',
    `- **Component:** ${a.componentFile ? `\`${a.componentFile}\`` : '_unknown_'}`,
    `- **Element:** \`${a.cssSelector}\`${b ? ` _(bbox ${b.x},${b.y} ${b.width}×${b.height})_` : ''}`,
    `- **Page:** \`${a.route}\``,
    ...urlLine(a.url),
    ...buildLine(build),
    ...(a.env ? [`- **Env:** ${formatEnv(a.env)}`] : []),
    '',
    `> ${a.commentText.replace(/\n/g, '\n> ')}`
  ].join('\n')
}

/** The note's `URL:` line (#5359) — absent for old bodies with no address. */
function urlLine(url?: string): string[] {
  return url ? [`- **URL:** ${url}`] : []
}

/** The note's `Build:` line (#5359) — linked to the commit when the repo is known. */
function buildLine({ sha, repo }: { sha?: string, repo?: string } = {}): string[] {
  if (!sha) return []
  const short = `\`${sha.slice(0, 7)}\``
  // String(undefined) never matches owner/repo, so a missing repo falls to plain code.
  const linked = /^[\w.-]+\/[\w.-]+$/.test(String(repo))
  return [`- **Build:** ${linked ? `[${short}](https://github.com/${repo}/commit/${sha})` : short}`]
}

/**
 * Is this query-param name a secret (#5359)? Whole-name match on the common ones,
 * or any name ending in key/token/secret — both case-insensitive. Over-matching
 * (`monkey`) only hides a value; under-matching would leak one.
 */
export function isSecretParam(name: string): boolean {
  return /^(token|key|code|secret|password|session|auth|sig|signature|otp)$/i.test(name)
    || /(key|token|secret)$/i.test(name)
}

/**
 * Clean a page address for a feedback note (#5359): http(s) only, hash dropped, the
 * value of every secret-looking query param replaced by `[removed]`. The query is
 * rebuilt by hand so `[removed]` stays literal and other params stay byte-for-byte.
 * Returns `undefined` for anything that is not a parseable http(s) URL.
 */
export function safeUrl(href: unknown): string | undefined {
  const url = parseHttpUrl(href)
  if (!url) return undefined
  const parts = url.search.slice(1).split('&').filter(Boolean).map(redactPart)
  return url.origin + url.pathname + (parts.length ? `?${parts.join('&')}` : '')
}

/** A parsed http(s) URL, or null for anything else (non-string, garbage, javascript:). */
function parseHttpUrl(href: unknown): URL | null {
  try {
    const url = new URL(href as string)
    return /^https?:$/.test(url.protocol) ? url : null
  }
  catch {
    return null
  }
}

/** One `name=value` query part, its value replaced when the name is a secret. */
function redactPart(part: string): string {
  const rawName = part.split('=')[0] as string
  return isSecretParam(decodeName(rawName)) ? `${rawName}=[removed]` : part
}

/** Decode a query-param name; the raw name when it is malformed. */
function decodeName(rawName: string): string {
  try {
    return decodeURIComponent(rawName.replace(/\+/g, ' '))
  }
  catch {
    return rawName
  }
}

/** Assemble the full annotation payload from a clicked element. */
export function buildAnnotation(el: Element, commentText: string, route: string, env: EnvProfile | null = null, url?: string): Annotation {
  return {
    route,
    cssSelector: cssSelectorFor(el),
    componentFile: componentFileFor(el),
    boundingBox: boundingBoxFor(el),
    commentText,
    env,
    createdAt: new Date().toISOString(),
    ...(url ? { url } : {})
  }
}
