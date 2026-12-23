/**
 * #4440 — the block editor gives back `{"type":"doc","content":[{"type":"paragraph"}]}`
 * the moment it shows an empty language. Sent as-is, that string creates a
 * translation entry nobody wrote (the form then asks for a title there) and stops
 * the page falling back to the default language. `BlockEditor.vue`'s setter runs
 * every value through `blockEditorValue`, tested here on the real utility.
 */
import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { blockEditorValue, isEmptyBlockContent } from '../app/utils/content-detector'

const emptyDoc = '{"type":"doc","content":[{"type":"paragraph"}]}'
const emptyDocObject = { type: 'doc', content: [{ type: 'paragraph' }] }
const realDoc = JSON.stringify({ type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Bonjour' }] }] })

describe('isEmptyBlockContent (#4440)', () => {
  // covers: T7
  it('counts missing, blank and paragraph-only documents as empty', () => {
    expect(isEmptyBlockContent(undefined)).toBe(true)
    expect(isEmptyBlockContent(null)).toBe(true)
    expect(isEmptyBlockContent('')).toBe(true)
    expect(isEmptyBlockContent('  ')).toBe(true)
    expect(isEmptyBlockContent(emptyDoc)).toBe(true)
    expect(isEmptyBlockContent(emptyDocObject)).toBe(true)
    expect(isEmptyBlockContent('{"type":"doc","content":[]}')).toBe(true)
    expect(isEmptyBlockContent('{"type":"doc","content":[{"type":"paragraph"},{"type":"paragraph","content":[]}]}')).toBe(true)
  })

  // covers: T7
  it('counts real text, a block and old HTML as content', () => {
    expect(isEmptyBlockContent(realDoc)).toBe(false)
    expect(isEmptyBlockContent('{"type":"doc","content":[{"type":"heroBlock","attrs":{"title":"Hi"}}]}')).toBe(false)
    expect(isEmptyBlockContent('<p>Old text</p>')).toBe(false)
  })
})

describe('blockEditorValue — what BlockEditor sends (#4440)', () => {
  // covers: T7
  it('sends nothing when an empty language shows its empty document (no `es` entry is created)', () => {
    expect(blockEditorValue(undefined, emptyDoc)).toBeUndefined()
    expect(blockEditorValue('', emptyDoc)).toBeUndefined()
    expect(blockEditorValue(emptyDoc, emptyDocObject)).toBeUndefined()
  })

  // covers: T7
  it('stores \'\' when a written text is emptied, so the page falls back like the title', () => {
    expect(blockEditorValue(realDoc, emptyDoc)).toBe('')
    expect(blockEditorValue(realDoc, emptyDocObject)).toBe('')
  })

  // covers: T7
  it('passes a real document through unchanged', () => {
    expect(blockEditorValue(undefined, realDoc)).toBe(realDoc)
    expect(blockEditorValue(emptyDoc, realDoc)).toBe(realDoc)
  })

  // covers: T7
  it('is what the BlockEditor setter calls before emitting', () => {
    const src = readFileSync(resolve(__dirname, '../app/components/Editor/BlockEditor.vue'), 'utf8')
    expect(src).toMatch(/const out = blockEditorValue\(props\.modelValue, value\)/)
    expect(src).toMatch(/if \(out !== undefined\) emit\('update:modelValue', out\)/)
  })
})
