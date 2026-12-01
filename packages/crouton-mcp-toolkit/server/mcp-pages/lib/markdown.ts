/**
 * Markdown → the page editor's TipTap block nodes (#4613), so Claude can give
 * `create_page` / `edit_page` a markdown text instead of hand-typed block JSON.
 *
 * A small, dependency-free converter (DOM-free, runs on Workers). It covers the
 * markdown people write for a page:
 *
 * - `#`…`######` and setext (`===` / `---` under a line) headings → `heading {level}`
 * - paragraphs → `paragraph`; a line ending in two spaces or `\` → `hardBreak`
 * - `-` / `*` / `+` lists → `bulletList`, `1.` lists → `orderedList {start}`, nested
 *   by indentation; each item → `listItem` holding a `paragraph` first
 * - `**b**` / `__b__` → `bold`, `*i*` / `_i_` → `italic`, `~~s~~` → `strike`,
 *   `` `c` `` → `code`, `[t](href)` and `<https://…>` / `<mailto:…>` → `link {href}`
 * - `> quote` → `blockquote`, fenced code → `codeBlock {language}`, `---` → `horizontalRule`
 * - `![alt](src "title")` → a block-level `imageBlock { src, alt, caption: title, width: 'full' }`;
 *   an image inside a paragraph splits it (text, image, text). Inside a list, quote
 *   or heading (where a block can't go) it becomes a link to the image.
 *
 * Anything else (raw HTML, tables) is kept as plain text, never thrown away.
 * Empty paragraphs are dropped.
 */
import type { TiptapNode } from '@fyit/crouton-collab/shared/tiptap-yjs'

type Mark = { type: string, attrs?: Record<string, unknown> }

/** An image found in inline text, split out later (block level) or turned into a link. */
interface InlineImage { type: '__image', src: string, alt: string, title?: string }
type Inline = TiptapNode | InlineImage

// ─── line patterns ──────────────────────────────────────────────────────────

const HEADING = /^ {0,3}(#{1,6})(?:[ \t](.*))?$/
const FENCE = /^ {0,3}(`{3,}|~{3,})[ \t]*([^\s`]*)/
const HR = /^ {0,3}([-*_])(?:[ \t]*\1){2,}[ \t]*$/
const QUOTE = /^ {0,3}> ?/
const LIST_ITEM = /^( *)([-*+]|\d{1,9}[.)])(?:([ \t]+)(\S.*)?)?$/
const SETEXT = /^ {0,3}(?:=+|-+)[ \t]*$/

function isBlank(line: string): boolean {
  return line.trim() === ''
}

function indentOf(line: string): number {
  return line.length - line.trimStart().length
}

function isBlockStart(line: string): boolean {
  return HEADING.test(line) || FENCE.test(line) || HR.test(line) || QUOTE.test(line) || LIST_ITEM.test(line)
}

// ─── inline ─────────────────────────────────────────────────────────────────

const ESCAPABLE = /[\\`*_{}[\]()#+\-.!|~<>"]/
const LINK_TAIL = /^\(([^)]*)\)/
const LINK_TITLE = /"([^"]*)"/
const AUTOLINK = /^<((?:https?:\/\/|mailto:)[^>\s]+)>/

function textNode(text: string, marks: Mark[]): TiptapNode {
  return marks.length ? { type: 'text', text, marks: marks.map(m => ({ ...m })) } : { type: 'text', text }
}

/** A link label longer than this is treated as text (keeps unclosed `[` runs linear). */
const MAX_LABEL = 1000

/** The index of the `]` closing the `[` at `open`, allowing nested brackets. */
function closingBracket(src: string, open: number): number {
  let depth = 0
  const stop = Math.min(src.length, open + MAX_LABEL)
  for (let i = open; i < stop; i++) {
    if (src[i] === '\\') {
      i++
      continue
    }
    if (src[i] === '[') depth++
    else if (src[i] === ']' && --depth === 0) return i
  }
  return -1
}

/** `[label](href "title")` / `![alt](src "title")` starting at the `[`. */
function bracketLink(src: string, open: number): { label: string, href: string, title?: string, end: number } | null {
  const close = closingBracket(src, open)
  if (close === -1) return null
  const tail = LINK_TAIL.exec(src.slice(close + 1))
  if (!tail) return null
  // `(href "title")` / `(<href>)`: the first word is the target, a quoted rest the title
  const inside = tail[1]!.trim()
  const space = inside.search(/\s/)
  const href = (space === -1 ? inside : inside.slice(0, space)).replace(/^<(.*)>$/, '$1')
  const title = space === -1 ? undefined : LINK_TITLE.exec(inside.slice(space))?.[1]
  return { label: src.slice(open + 1, close), href, title, end: close + 1 + tail[0].length }
}

/** The index where an emphasis run `delim` closes, or -1. */
function closingDelim(src: string, from: number, delim: string): number {
  let i = from
  while (i < src.length) {
    if (src[i] === '\\') {
      i += 2
      continue
    }
    if (src[i] === '`') {
      const end = src.indexOf('`', i + 1)
      i = end === -1 ? i + 1 : end + 1
      continue
    }
    if (src.startsWith(delim, i) && i > from && !/\s/.test(src[i - 1]!)) {
      // a single `*` must not be half of a `**`
      if (delim.length === 1 && src[i + 1] === delim) {
        i += 2
        continue
      }
      return i
    }
    i++
  }
  return -1
}

const STRONG = ['**', '__']
const EMPHASIS = ['*', '_']

/** One construct at `i` (code, image, link, autolink, emphasis), or null when `src[i]` is plain text. */
function inlineAt(src: string, i: number, marks: Mark[], unclosed: Set<string>): { nodes: Inline[], end: number } | null {
  const ch = src[i]!
  if (ch === '`') {
    const run = /^`+/.exec(src.slice(i))![0]
    const end = src.indexOf(run, i + run.length)
    if (end === -1) return null
    const code = src.slice(i + run.length, end).replace(/^ (.+) $/, '$1')
    return { nodes: [textNode(code, [...marks, { type: 'code' }])], end: end + run.length }
  }
  if (ch === '!' && src[i + 1] === '[') {
    const img = bracketLink(src, i + 1)
    if (!img || !img.href) return null
    return { nodes: [{ type: '__image', src: img.href, alt: img.label, title: img.title }], end: img.end }
  }
  if (ch === '[') {
    const link = bracketLink(src, i)
    if (!link) return null
    return { nodes: parseInline(link.label, [...marks, { type: 'link', attrs: { href: link.href } }]), end: link.end }
  }
  if (ch === '<') {
    const auto = AUTOLINK.exec(src.slice(i))
    if (!auto) return null
    const href = auto[1]!
    return { nodes: [textNode(href.replace(/^mailto:/, ''), [...marks, { type: 'link', attrs: { href } }])], end: i + auto[0].length }
  }
  return emphasisAt(src, i, marks, unclosed)
}

/**
 * Emphasis at `i`. `unclosed` holds the delimiters already found to have no
 * closer further on in `src`, so a run of unclosed `*` is scanned once, not per `*`.
 */
function emphasisAt(src: string, i: number, marks: Mark[], unclosed: Set<string>): { nodes: Inline[], end: number } | null {
  const delim = delimAt(src, i)
  if (!delim || unclosed.has(delim) || !canOpen(src, i, delim)) return null
  const close = closingDelim(src, i + delim.length, delim)
  if (close === -1) {
    unclosed.add(delim)
    return null
  }
  return { nodes: parseInline(src.slice(i + delim.length, close), [...marks, { type: MARK_FOR[delim]! }]), end: close + delim.length }
}

const MARK_FOR: Record<string, string> = { '**': 'bold', '__': 'bold', '~~': 'strike', '*': 'italic', '_': 'italic' }

/** The emphasis delimiter starting at `i` (`**`, `__`, `~~`, `*`, `_`), or null. */
function delimAt(src: string, i: number): string | null {
  const two = src.slice(i, i + 2)
  if (STRONG.includes(two) || two === '~~') return two
  return EMPHASIS.includes(src[i]!) ? src[i]! : null
}

/** A delimiter opens emphasis when text follows it; `_` inside a word (snake_case) never does. */
function canOpen(src: string, i: number, delim: string): boolean {
  if (delim[0] === '_' && i > 0 && /\w/.test(src[i - 1]!)) return false
  return !/\s/.test(src[i + delim.length] ?? ' ')
}

/** Inline markdown → text nodes with marks; `\n` (a hard break) → `hardBreak`. */
function parseInline(src: string, marks: Mark[] = []): Inline[] {
  const out: Inline[] = []
  const unclosed = new Set<string>()
  let buf = ''
  const flush = () => {
    if (buf) out.push(textNode(buf, marks))
    buf = ''
  }
  let i = 0
  while (i < src.length) {
    const ch = src[i]!
    if (ch === '\\' && ESCAPABLE.test(src[i + 1] ?? '')) {
      buf += src[i + 1]
      i += 2
      continue
    }
    if (ch === '\n') {
      flush()
      out.push({ type: 'hardBreak' })
      i++
      continue
    }
    const hit = inlineAt(src, i, marks, unclosed)
    if (!hit) {
      buf += ch
      i++
      continue
    }
    flush()
    out.push(...hit.nodes)
    i = hit.end
  }
  flush()
  return out
}

function sameMarks(a: TiptapNode, b: TiptapNode): boolean {
  return JSON.stringify(a.marks ?? []) === JSON.stringify(b.marks ?? [])
}

/** Adjacent text nodes with the same marks become one; leading/trailing spaces and breaks are trimmed. */
function tidy(nodes: TiptapNode[]): TiptapNode[] {
  const out = trimBreaks(mergeText(nodes))
  trimEdgeText(out[0], s => s.trimStart())
  trimEdgeText(out[out.length - 1], s => s.trimEnd())
  return out.filter(n => n.type !== 'text' || n.text)
}

function canMerge(prev: TiptapNode | undefined, n: TiptapNode): prev is TiptapNode {
  return n.type === 'text' && prev?.type === 'text' && sameMarks(prev, n)
}

/** Adjacent text nodes with the same marks become one (copies, the input is untouched). */
function mergeText(nodes: TiptapNode[]): TiptapNode[] {
  const out: TiptapNode[] = []
  for (const n of nodes) {
    const prev = out[out.length - 1]
    if (canMerge(prev, n)) prev.text = `${prev.text}${n.text}`
    else out.push({ ...n })
  }
  return out
}

/** Leading and trailing hard breaks dropped. */
function trimBreaks(nodes: TiptapNode[]): TiptapNode[] {
  let start = 0
  let end = nodes.length
  while (start < end && nodes[start]!.type === 'hardBreak') start++
  while (end > start && nodes[end - 1]!.type === 'hardBreak') end--
  return nodes.slice(start, end)
}

function trimEdgeText(node: TiptapNode | undefined, trim: (s: string) => string): void {
  if (node?.type === 'text') node.text = trim(node.text ?? '')
}

function isImage(n: Inline): n is InlineImage {
  return n.type === '__image'
}

/** Where a block can't go (list item, quote, heading): an image becomes a link to it. */
function imageAsLink(img: InlineImage): TiptapNode {
  return textNode(img.alt || img.src, [{ type: 'link', attrs: { href: img.src } }])
}

function inlineContent(src: string): TiptapNode[] {
  return tidy(parseInline(src).map(n => isImage(n) ? imageAsLink(n) : n as TiptapNode))
}

function paragraph(content: TiptapNode[]): TiptapNode | null {
  return content.length ? { type: 'paragraph', content } : null
}

function imageBlock(img: InlineImage): TiptapNode {
  return { type: 'imageBlock', attrs: { src: img.src, alt: img.alt, caption: img.title ?? '', width: 'full' } }
}

/** A paragraph's text → blocks: at top level an image splits it (text, imageBlock, text). */
function paragraphBlocks(text: string, topLevel: boolean): TiptapNode[] {
  if (!topLevel) {
    const p = paragraph(inlineContent(text))
    return p ? [p] : []
  }
  const out: TiptapNode[] = []
  let run: TiptapNode[] = []
  const flushRun = () => {
    const p = paragraph(tidy(run))
    if (p) out.push(p)
    run = []
  }
  for (const n of parseInline(text)) {
    if (isImage(n)) {
      flushRun()
      out.push(imageBlock(n))
    } else {
      run.push(n as TiptapNode)
    }
  }
  flushRun()
  return out
}

// ─── blocks ─────────────────────────────────────────────────────────────────

interface Cursor { lines: string[], i: number, topLevel: boolean }

function codeBlock(c: Cursor, fence: RegExpExecArray): TiptapNode {
  const marker = fence[1]!
  const body: string[] = []
  c.i++
  while (c.i < c.lines.length && !new RegExp(`^ {0,3}${marker[0] === '`' ? '`' : '~'}{${marker.length},}[ \\t]*$`).test(c.lines[c.i]!)) {
    body.push(c.lines[c.i]!)
    c.i++
  }
  c.i++ // the closing fence (or past the end)
  const text = body.join('\n')
  return {
    type: 'codeBlock',
    attrs: { language: fence[2] || null },
    ...(text ? { content: [{ type: 'text', text }] } : {})
  }
}

function blockquote(c: Cursor): TiptapNode | null {
  const inner: string[] = []
  while (c.i < c.lines.length && QUOTE.test(c.lines[c.i]!)) {
    inner.push(c.lines[c.i]!.replace(QUOTE, ''))
    c.i++
  }
  const content = parseBlocks(inner, false)
  return content.length ? { type: 'blockquote', content } : null
}

interface ListMarker { indent: number, ordered: boolean, start: number, contentIndent: number, rest: string }

function listMarker(line: string): ListMarker | null {
  const m = LIST_ITEM.exec(line)
  if (!m || HR.test(line)) return null
  const indent = m[1]!.length
  const ordered = /\d/.test(m[2]!)
  const gap = m[3] ?? ' '
  const contentIndent = indent + m[2]!.length + (gap.length > 4 ? 1 : gap.length)
  return { indent, ordered, start: ordered ? Number.parseInt(m[2]!, 10) : 1, contentIndent, rest: m[4] ?? '' }
}

/** One list item's lines (its first line + indented continuation), with `c.i` left after them. */
function listItemLines(c: Cursor, first: ListMarker): string[] {
  const lines = [first.rest]
  c.i++
  while (c.i < c.lines.length) {
    const next = itemContinuation(c, first, lines[lines.length - 1]!)
    if (next === null) break
    lines.push(next)
    c.i++
  }
  return lines
}

/** The line at `c.i` as part of the item (indent removed), or null when the item ends there. */
function itemContinuation(c: Cursor, first: ListMarker, prev: string): string | null {
  const line = c.lines[c.i]!
  if (isBlank(line)) return blankKeepsItem(c, first) ? '' : null
  if (indentOf(line) > first.indent) return line.slice(Math.min(indentOf(line), first.contentIndent))
  // a lazy continuation of the item's paragraph
  if (!isBlockStart(line) && !isBlank(prev)) return line.trimStart()
  return null
}

/** A blank line stays in the item when the next text is indented under it (and isn't a sibling). */
function blankKeepsItem(c: Cursor, first: ListMarker): boolean {
  const next = c.lines[nextNonBlank(c.lines, c.i + 1)]
  return next !== undefined && indentOf(next) > first.indent && !listMarkerAtOrBelow(next, first.indent)
}

function nextNonBlank(lines: string[], from: number): number {
  let j = from
  while (j < lines.length && isBlank(lines[j]!)) j++
  return j
}

function listMarkerAtOrBelow(line: string, indent: number): boolean {
  const m = listMarker(line)
  return !!m && m.indent <= indent
}

function listItem(lines: string[]): TiptapNode {
  const content = parseBlocks(lines, false)
  if (content[0]?.type !== 'paragraph') content.unshift({ type: 'paragraph' })
  return { type: 'listItem', content }
}

function list(c: Cursor, first: ListMarker): TiptapNode {
  const items: TiptapNode[] = []
  let marker: ListMarker | null = first
  while (sameList(marker, first)) {
    items.push(listItem(listItemLines(c, marker!)))
    // a blank line between siblings keeps the list going
    const j = nextNonBlank(c.lines, c.i)
    marker = listMarker(c.lines[j] ?? '')
    if (sameList(marker, first)) c.i = j
  }
  return first.ordered
    ? { type: 'orderedList', attrs: { start: first.start }, content: items }
    : { type: 'bulletList', content: items }
}

/** A sibling item of the list `first` started: same indent, same kind. */
function sameList(marker: ListMarker | null, first: ListMarker): boolean {
  return !!marker && marker.indent === first.indent && marker.ordered === first.ordered
}

/** A paragraph's lines (until a blank line or another block), joined; a setext underline makes a heading. */
function paragraphOrHeading(c: Cursor): TiptapNode[] {
  const lines: string[] = []
  while (c.i < c.lines.length && !endsParagraph(c.lines[c.i]!, lines.length > 0)) {
    const line = c.lines[c.i]!
    c.i++
    if (lines.length && SETEXT.test(line)) return setextHeading(lines, line)
    lines.push(line)
  }
  return paragraphBlocks(joinLines(lines), c.topLevel)
}

/** A blank line ends a paragraph; so does another block, except a setext underline. */
function endsParagraph(line: string, started: boolean): boolean {
  if (isBlank(line)) return true
  return started && isBlockStart(line) && !SETEXT.test(line)
}

function setextHeading(lines: string[], underline: string): TiptapNode[] {
  const content = inlineContent(joinLines(lines))
  return content.length ? [{ type: 'heading', attrs: { level: underline.trim()[0] === '=' ? 1 : 2 }, content }] : []
}

/** Lines → one inline string: a hard-break ending becomes `\n`, a soft line break a space. */
function joinLines(lines: string[]): string {
  return lines.map((line, k) => {
    const last = k === lines.length - 1
    const trimmed = line.trim()
    if (last) return trimmed.replace(/\\$/, '')
    if (/ {2,}$/.test(line)) return `${trimmed}\n`
    if (/\\$/.test(trimmed)) return `${trimmed.slice(0, -1)}\n`
    return `${trimmed} `
  }).join('')
}

/** An ATX heading's text without an optional closing `###` run. */
function headingText(raw: string): string {
  const text = raw.trim()
  const closing = /(?:^|[ \t])#+$/.exec(text)
  return closing ? text.slice(0, closing.index).trim() : text
}

/** A block parser: the blocks it read at `c.i` (advancing `c.i`), or null when `line` isn't its kind. */
type BlockParser = (c: Cursor, line: string) => TiptapNode[] | null

const fenceBlock: BlockParser = (c, line) => {
  const fence = FENCE.exec(line)
  return fence ? [codeBlock(c, fence)] : null
}

const atxHeading: BlockParser = (c, line) => {
  const heading = HEADING.exec(line)
  if (!heading) return null
  c.i++
  const content = inlineContent(headingText(heading[2] ?? ''))
  return content.length ? [{ type: 'heading', attrs: { level: heading[1]!.length }, content }] : []
}

const ruleBlock: BlockParser = (c, line) => {
  if (!HR.test(line)) return null
  c.i++
  return [{ type: 'horizontalRule' }]
}

const quoteBlock: BlockParser = (c, line) => {
  if (!QUOTE.test(line)) return null
  const quote = blockquote(c)
  return quote ? [quote] : []
}

const listBlock: BlockParser = (c, line) => {
  const marker = listMarker(line)
  return marker ? [list(c, marker)] : null
}

/** In this order: a `---` is a divider before it is a list item. */
const BLOCK_PARSERS: BlockParser[] = [fenceBlock, atxHeading, ruleBlock, quoteBlock, listBlock]

function nextBlocks(c: Cursor, line: string): TiptapNode[] {
  for (const parse of BLOCK_PARSERS) {
    const hit = parse(c, line)
    if (hit) return hit
  }
  return paragraphOrHeading(c)
}

function parseBlocks(lines: string[], topLevel: boolean): TiptapNode[] {
  const c: Cursor = { lines, i: 0, topLevel }
  const out: TiptapNode[] = []
  while (c.i < lines.length) {
    const line = lines[c.i]!
    if (isBlank(line)) c.i++
    else out.push(...nextBlocks(c, line))
  }
  return out
}

/** Markdown text → the editor's top-level TipTap block nodes. */
export function markdownToBlocks(markdown: string): TiptapNode[] {
  const lines = String(markdown ?? '')
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map(line => line.replace(/^\t+/, tabs => '    '.repeat(tabs.length)))
  return parseBlocks(lines, true)
}
