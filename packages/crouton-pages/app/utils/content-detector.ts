/**
 * Content Format Detector
 *
 * Utilities for detecting whether page content is:
 * - Block-based JSON (new format)
 * - Legacy HTML (old format)
 * - Empty
 */

import type { PageBlockContent, PageBlock } from '../types/blocks'

export type ContentFormat = 'blocks' | 'html' | 'empty'

/**
 * Detect the format of page content
 */
export function detectContentFormat(content: unknown): ContentFormat {
  if (!content) {
    return 'empty'
  }

  // Already-parsed object (e.g., from JSON column or reactive state)
  if (typeof content === 'object') {
    return isPageBlockContent(content) ? 'blocks' : 'empty'
  }

  if (typeof content !== 'string' || content.trim() === '') {
    return 'empty'
  }

  const trimmed = content.trim()

  // Check if it starts with JSON object/array markers
  if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
    try {
      const parsed = JSON.parse(trimmed)
      if (isPageBlockContent(parsed)) {
        return 'blocks'
      }
    } catch {
      // Not valid JSON, treat as HTML
    }
  }

  return 'html'
}

/**
 * True when a `blocks` value holds nothing a reader would see (#4440): missing,
 * `''`, or a block document whose nodes are all paragraphs without content
 * (TipTap's empty document is `{"type":"doc","content":[{"type":"paragraph"}]}`).
 * Old HTML or plain text is never empty here unless blank.
 */
export function isEmptyBlockContent(content: unknown): boolean {
  if (content === null || content === undefined) return true
  if (typeof content === 'string' && content.trim() === '') return true
  const doc = parseBlockContent(content)
  if (!doc) return false
  return doc.content.every((block) => {
    const b = block as unknown as Record<string, unknown>
    return b.type === 'paragraph' && (!Array.isArray(b.content) || b.content.length === 0)
  })
}

/**
 * What the block editor should send for a new value (#4440):
 * - an empty document on an already-empty value → `undefined` (send nothing, so
 *   looking at a language never creates an entry for it);
 * - an empty document on a value that had text → `''` (falls back like the title);
 * - anything else → the value as-is.
 */
export function blockEditorValue<T extends string | object>(previous: unknown, next: T): T | '' | undefined {
  if (!isEmptyBlockContent(next)) return next
  return isEmptyBlockContent(previous) ? undefined : ''
}

/**
 * Type guard for PageBlockContent
 */
function isPageBlockContent(value: unknown): value is PageBlockContent {
  if (!value || typeof value !== 'object') {
    return false
  }

  const obj = value as Record<string, unknown>

  // Check for doc type
  if (obj.type !== 'doc') {
    return false
  }

  // Check for content array
  if (!Array.isArray(obj.content)) {
    return false
  }

  // Validate each block has type (attrs is optional for simple blocks like paragraph)
  return obj.content.every((block: unknown) => {
    if (!block || typeof block !== 'object') {
      return false
    }
    const b = block as Record<string, unknown>
    // Type is required, attrs is optional (TipTap paragraphs don't have attrs)
    return typeof b.type === 'string' && (b.attrs === undefined || typeof b.attrs === 'object')
  })
}

/**
 * Parse content as blocks
 * Returns null if content is not valid block format
 */
export function parseBlockContent(content: unknown): PageBlockContent | null {
  if (!content) return null

  // Already-parsed object
  if (typeof content === 'object') {
    return isPageBlockContent(content) ? content : null
  }

  if (typeof content !== 'string') return null

  try {
    const parsed = JSON.parse(content.trim())
    if (isPageBlockContent(parsed)) {
      return parsed
    }
  } catch {
    // Not valid JSON
  }

  return null
}

/**
 * Serialize blocks to JSON string
 */
export function serializeBlockContent(blocks: PageBlock[]): string {
  const doc: PageBlockContent = {
    type: 'doc',
    content: blocks
  }
  return JSON.stringify(doc)
}

/**
 * Create an empty block document
 */
export function createEmptyBlockContent(): PageBlockContent {
  return {
    type: 'doc',
    content: []
  }
}

/**
 * Convert legacy HTML to a single rich text block
 * Useful for migrating old content to new format
 */
export function htmlToBlockContent(html: string): PageBlockContent {
  if (!html || html.trim() === '') {
    return createEmptyBlockContent()
  }

  return {
    type: 'doc',
    content: [
      {
        type: 'richTextBlock',
        attrs: {
          content: html
        }
      }
    ]
  }
}

