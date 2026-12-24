/**
 * #5675 T1 — a breakpoint's `buttons` list survives the saved format: the sanitizer keeps
 * it (an explicit `[]` too) and cleans junk; the serializer writes it sorted; a tree
 * without `buttons` keeps exactly the bytes it had before.
 */
import { describe, it, expect } from 'vitest'
import type { LayoutTree } from '@fyit/crouton-core/app/types/layout'
import { sanitizeLayoutTree } from '@fyit/crouton-core/app/utils/layout-tree'
import { parseLayoutTree, serializeLayoutTree } from '../layout-serialize'

const root = {
  type: 'split' as const,
  direction: 'horizontal' as const,
  children: [{ type: 'leaf' as const, blockId: 'a', id: 'p1' }, { type: 'leaf' as const, blockId: 'b' }],
}

const withButtons: LayoutTree = {
  renderer: 'panes',
  root,
  breakpoints: [{ minWidth: 0, buttons: ['p1', 'a'] }, { minWidth: 960, buttons: [] }],
}

describe('buttons in the saved format (T1)', () => {
  it('sanitizeLayoutTree keeps a buttons list and an explicit []', () => {
    const clean = sanitizeLayoutTree(withButtons)!
    expect(clean.breakpoints).toEqual([
      { minWidth: 0, buttons: ['p1', 'a'] },
      { minWidth: 960, buttons: [] },
    ])
  })

  it('sanitizeLayoutTree cleans junk entries and drops a non-array', () => {
    const clean = sanitizeLayoutTree({
      renderer: 'panes',
      root,
      breakpoints: [{ minWidth: 0, buttons: [1, '', null, 'a'] }, { minWidth: 480, buttons: 'a', collapsed: ['b'] }],
    })!
    expect(clean.breakpoints).toEqual([
      { minWidth: 0, buttons: ['a'] },
      { minWidth: 480, collapsed: ['b'] },
    ])
  })

  it('serializeLayoutTree writes buttons sorted and keeps []; parse round-trips', () => {
    const text = serializeLayoutTree(withButtons)
    const bps = JSON.parse(text).breakpoints
    expect(bps).toEqual([{ minWidth: 0, buttons: ['a', 'p1'] }, { minWidth: 960, buttons: [] }])
    const back = parseLayoutTree(text)!
    expect(back.breakpoints).toEqual([{ minWidth: 0, buttons: ['a', 'p1'] }, { minWidth: 960, buttons: [] }])
    expect(serializeLayoutTree(back)).toBe(text)
  })

  it('a tree without buttons serializes to the same bytes as before #5675', () => {
    const old: LayoutTree = { renderer: 'panes', root, breakpoints: [{ minWidth: 0, collapsed: ['b'] }, { minWidth: 960, collapsed: [] }] }
    // Captured from main's serializer before #5675.
    const expected = '{\n  "renderer": "panes",\n  "root": {\n    "type": "split",\n    "direction": "horizontal",\n    "children": [\n      {\n        "type": "leaf",\n        "blockId": "a",\n        "id": "p1"\n      },\n      {\n        "type": "leaf",\n        "blockId": "b"\n      }\n    ]\n  },\n  "breakpoints": [\n    {\n      "minWidth": 0,\n      "collapsed": [\n        "b"\n      ]\n    },\n    {\n      "minWidth": 960,\n      "collapsed": []\n    }\n  ]\n}'
    expect(serializeLayoutTree(old)).toBe(expected)
  })
})
