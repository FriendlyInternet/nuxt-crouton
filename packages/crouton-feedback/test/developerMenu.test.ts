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

// Agreed case T2 on #5307: the staging review build's "Mode développeur" row.
describe('buildDeveloperMenuItem with devMode (#5307)', () => {
  const labels = (item: ReturnType<typeof buildDeveloperMenuItem>) =>
    (item!.children as Array<Record<string, any>>).map(c => c.label)

  // covers: T2
  it('not a reviewer → null, with dev mode on or off', () => {
    for (const on of [true, false]) {
      expect(buildDeveloperMenuItem([consoleTool], () => false, () => {}, { reviewer: false, on, set: () => {} })).toBeNull()
    }
  })

  // covers: T2
  it('reviewer + off → only the "Mode développeur" row', () => {
    const item = buildDeveloperMenuItem([consoleTool, annotateTool], () => false, () => {}, { reviewer: true, on: false, set: () => {} })
    expect(labels(item)).toEqual(['Mode développeur'])
    const row = (item!.children as Array<Record<string, any>>)[0]!
    expect(row).toMatchObject({ type: 'checkbox', icon: 'i-lucide-code', class: CROUTON_UI_CLASS, checked: false })
  })

  // covers: T2
  it('reviewer + on → that row first, then the tool rows', () => {
    const item = buildDeveloperMenuItem([consoleTool, annotateTool], () => false, () => {}, { reviewer: true, on: true, set: () => {} })
    expect(labels(item)).toEqual(['Mode développeur', 'Console (28)', 'Annotate'])
    expect((item!.children as Array<Record<string, any>>)[0]!.checked).toBe(true)
  })

  // covers: T2
  it('ticking the row calls set(true) and keeps the menu open', () => {
    const set = vi.fn()
    const item = buildDeveloperMenuItem([consoleTool], () => false, () => {}, { reviewer: true, on: false, set })
    const row = (item!.children as Array<Record<string, any>>)[0]!
    row.onUpdateChecked(true)
    expect(set).toHaveBeenCalledWith(true)
    const e = new Event('select', { cancelable: true })
    row.onSelect(e)
    expect(e.defaultPrevented).toBe(true)
  })

  // covers: T2
  it('a reviewer with zero tools still gets the row', () => {
    const item = buildDeveloperMenuItem([], () => false, () => {}, { reviewer: true, on: true, set: () => {} })
    expect(labels(item)).toEqual(['Mode développeur'])
  })

  // covers: T2
  it('no devMode argument → the same output as before', () => {
    const item = buildDeveloperMenuItem([consoleTool, annotateTool], () => false, () => {}, undefined)
    expect(labels(item)).toEqual(['Console (28)', 'Annotate'])
  })
})
