// @vitest-environment node
//
// The rule (#4608): the page editor lists Content first (Content · Settings · SEO)
// and an existing page opens on Content. A new page (no id yet) opens on
// Settings, where its empty, required title + slug live.
// Also checks the real editor component wires these helpers in, so the order
// can't drift back to a hard-coded list.
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, it, expect } from 'vitest'
import { defaultEditorTab, editorTabOrder } from '../app/utils/editor-tabs'

describe('page editor tabs (#4608)', () => {
  it('orders the tabs Content · Settings · SEO', () => {
    expect(editorTabOrder(false)).toEqual(['content', 'settings', 'seo'])
  })

  it('keeps Content first on a collection page (no SEO tab)', () => {
    expect(editorTabOrder(true)).toEqual(['content', 'settings'])
  })

  it('opens an existing page on Content', () => {
    expect(defaultEditorTab('page-123')).toBe('content')
  })

  it('opens a new page on Settings', () => {
    expect(defaultEditorTab(null)).toBe('settings')
    expect(defaultEditorTab(undefined)).toBe('settings')
    expect(defaultEditorTab('')).toBe('settings')
  })

  it('the workspace editor builds its tabs and default from these helpers', () => {
    const src = readFileSync(fileURLToPath(new URL('../app/components/Workspace/Editor.vue', import.meta.url)), 'utf8')
    expect(src).toContain('editorTabOrder(isCollectionPage.value)')
    expect(src).toContain('ref<EditorTabId>(defaultEditorTab(props.pageId))')
    expect(src).toContain('activeTab.value = defaultEditorTab(id)')
  })
})

// #5139: the editor's Content / Settings / SEO strip is the shared CroutonTabs,
// bare (:bar="false"), with its look from app config — not hand-built buttons.
describe('page editor tab strip (#5139)', () => {
  const read = (rel: string) => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), 'utf8')
  const editor = read('../app/components/Workspace/Editor.vue')
  const toolbar = read('../app/components/Editor/Toolbar.vue')
  const openTag = editor.match(/<CroutonTabs\b[^>]*>/)?.[0] ?? ''

  it('uses CroutonTabs with :bar="false" bound to activeTab', () => {
    expect(openTag).not.toBe('')
    expect(openTag).toContain(':bar="false"')
    expect(openTag).toMatch(/activeTab/)
  })

  it('keeps data-review="editor-tab-<id>" on each label and drops the hand-built buttons', () => {
    expect(editor).toContain(':data-review="`editor-tab-${item.value}`"')
    expect(editor).not.toMatch(/<UButton[^>]*editor-tab-/)
    expect(editor).not.toContain('border-b-2')
  })

  it('rule: the strip passes no variant, :ui or class, and its items map from editorTabs', () => {
    expect(openTag).not.toMatch(/\s(:?variant|:ui|ui|:?class)=/)
    expect(editor).toContain('editorTabs.value.map(')
  })

  it('the toolbar slot wrapper lets the underline reach the bar border', () => {
    expect(toolbar).toContain('-my-1.5 self-stretch flex items-end')
  })
})
