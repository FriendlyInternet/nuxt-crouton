// @vitest-environment node
//
// #5775 T4 — wiring of the new-page leave guard. Neither `workspace.vue` nor
// `Workspace/Editor.vue` can be mounted in crouton-pages tests (both are empty stubs in
// vitest.config.ts; the editor has a top-level await), so the rules are checked on the
// source, the same way as `editor-remount.test.ts`. The decisions themselves are pure
// helpers tested in `page-unsaved.test.ts`.
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, it, expect } from 'vitest'

const read = (path: string) => readFileSync(fileURLToPath(new URL(path, import.meta.url)), 'utf8')
const WORKSPACE = read('../app/pages/admin/[team]/workspace.vue')
const EDITOR = read('../app/components/Workspace/Editor.vue')

/** The <script setup> block, with // and block comments removed. */
function script(src: string): string {
  const start = src.indexOf('<script')
  const end = src.indexOf('</script>')
  return src.slice(start, end).replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '')
}

/** A top-level `function name(...) { ... }` up to its closing `}` at column 0, or '' when absent. */
function functionBody(src: string, name: string): string {
  const match = src.match(new RegExp(`function ${name}\\([\\s\\S]*?\\n\\}`))
  return match?.[0] ?? ''
}

describe('workspace.vue — the grey row follows the layout\'s mode (#5775 T4)', () => {
  const s = script(WORKSPACE)

  it('watches the layout\'s mode and calls ghostRowCleared before clearGhost', () => {
    expect(s).toMatch(/watch\(\s*\(\)\s*=>\s*layoutRef\.value\?\.mode\s*,\s*\(next,\s*prev\)\s*=>\s*\{\s*if\s*\(ghostRowCleared\(prev,\s*next\)\)\s*clearGhost\(\)/)
  })

  it('clears the grey row on unmount (route leave)', () => {
    expect(s).toMatch(/onBeforeUnmount\(\s*clearGhost\s*\)/)
  })

  it('clearGhost appears only in the destructure, the watch and the unmount hook', () => {
    expect(s.match(/clearGhost/g)).toHaveLength(3)
    expect(s).toMatch(/const\s*\{[^}]*\bclearGhost\b[^}]*\}\s*=\s*useGhostPage\(\)/)
    expect(functionBody(s, 'handleSave')).toBe('')
    expect(functionBody(s, 'handleCancel')).toBe('')
  })

  it('the editor\'s save and cancel go straight to the layout', () => {
    expect(WORKSPACE).toMatch(/@save="onSave"/)
    expect(WORKSPACE).toMatch(/@cancel="onCancel"/)
  })
})

describe('Editor.vue — the guard\'s save on a new page creates without opening it (#5775 T4)', () => {
  const s = script(EDITOR)

  it('the leave guard\'s save goes through submitForLeave', () => {
    expect(s).toMatch(/useWorkspaceLeaveGuard\(\{[\s\S]*?save:\s*\(\)\s*=>\s*submitForLeave\(/)
  })

  it('the leave rule reads isNewPageChanged', () => {
    expect(s).toMatch(/pageLeaveHasChanges\(\{[\s\S]*?newPageChanged:\s*isNewPageChanged\.value/)
  })

  it('handleSubmit decides emitsSaveAfterSubmit before awaiting saveRecord, and emits only on it', () => {
    const body = functionBody(s, 'handleSubmit')
    const decide = body.indexOf('emitsSaveAfterSubmit(')
    const save = body.indexOf('await saveRecord(')
    expect(decide).toBeGreaterThan(-1)
    expect(save).toBeGreaterThan(decide)
    expect(body).toMatch(/if\s*\(shouldEmit\)\s*emit\('save'/)
    expect(body.match(/emit\('save'/g)).toHaveLength(1)
  })
})
