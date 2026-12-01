// @vitest-environment node
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, it, expect } from 'vitest'

// Rule (#4607): the scaled preview never makes its box wider than the space it sits in.
// A `transform: scale()` with a widened `width` keeps the unscaled layout box, so the
// overflow-auto parent scrolls sideways on a phone. CSS `zoom` shrinks the box itself.
// vitest stubs every .vue import in this package, so the component is read as source.

const componentPath = resolve(
  fileURLToPath(new URL('.', import.meta.url)),
  '../app/components/Editor/BlockEditorWithPreview.vue'
)

function previewZoomStyleSource(): string | null {
  const src = readFileSync(componentPath, 'utf8')
  const start = src.indexOf('const previewZoomStyle = computed(')
  if (start === -1) return null
  const end = src.indexOf('}))', start)
  if (end === -1) return null
  return src.slice(start, end + 3)
}

describe('BlockEditorWithPreview previewZoomStyle (#4607)', () => {
  it('the previewZoomStyle computed exists', () => {
    expect(previewZoomStyleSource()).not.toBeNull()
  })

  it('scales with zoom', () => {
    expect(previewZoomStyleSource()).toMatch(/\bzoom\b/)
  })

  it('sets no transform, transformOrigin or width (box can never outgrow its container)', () => {
    const slice = previewZoomStyleSource() ?? ''
    expect(slice).not.toMatch(/transform/i)
    expect(slice).not.toMatch(/\bwidth\b/)
  })

  it('the preview box binds previewZoomStyle', () => {
    expect(readFileSync(componentPath, 'utf8')).toMatch(/:style="previewZoomStyle"/)
  })
})
