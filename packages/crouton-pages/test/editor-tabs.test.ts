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
