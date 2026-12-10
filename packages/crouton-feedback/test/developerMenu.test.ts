import { describe, it, expect, vi } from 'vitest'
import type { FeedbackTool } from '../src/runtime/composables/useFeedbackTools'
import { buildDeveloperMenuItem, CROUTON_UI_CLASS } from '../src/runtime/overlay/developerMenu'

const consoleTool: FeedbackTool = { id: 'console', label: 'Console', icon: 'i-lucide-terminal', order: 0, badge: () => 28 }
const annotateTool: FeedbackTool = { id: 'annotate', label: 'Annotate', icon: 'i-lucide-message-square', order: 1 }

describe('buildDeveloperMenuItem', () => {
  // covers: T1 (D1)
  it('builds one "Developer" item with checkbox children in tool order', () => {
    const item = buildDeveloperMenuItem([consoleTool, annotateTool], id => id === 'console', () => {})!
    expect(item.label).toBe('Developer')
    expect(item.icon).toBe('i-lucide-glasses')
    expect(item.class).toBe(CROUTON_UI_CLASS)
    expect(item.ui?.content).toBe(CROUTON_UI_CLASS)
    expect('content' in item).toBe(false)

    const children = item.children as Array<Record<string, any>>
    expect(children.map(c => c.type)).toEqual(['checkbox', 'checkbox'])
    expect(children.map(c => c.label)).toEqual(['Console (28)', 'Annotate'])
    expect(children.map(c => c.icon)).toEqual(['i-lucide-terminal', 'i-lucide-message-square'])
    expect(children.map(c => c.checked)).toEqual([true, false])
    expect(children.every(c => c.class === CROUTON_UI_CLASS)).toBe(true)
  })

  // covers: T1 (D2)
  it('selecting a child calls toggle(tool) once and keeps the menu open', () => {
    const toggle = vi.fn()
    const item = buildDeveloperMenuItem([consoleTool, annotateTool], () => false, toggle)!
    const [, annotateRow] = item.children as Array<Record<string, any>>
    annotateRow.onUpdateChecked(true)
    expect(toggle).toHaveBeenCalledTimes(1)
    expect(toggle).toHaveBeenCalledWith(annotateTool)

    const e = new Event('select', { cancelable: true })
    annotateRow.onSelect(e)
    expect(e.defaultPrevented).toBe(true)
  })

  // covers: T1 (D3)
  it('returns null when no tool is available', () => {
    expect(buildDeveloperMenuItem([], () => false, () => {})).toBeNull()
  })
})
