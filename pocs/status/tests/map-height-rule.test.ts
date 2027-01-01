import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { parse } from '@vue/compiler-sfc'

// #6097 — the map's height is a column, not a guess: the page (pages/index.vue) is a flex column down to just
// above the bar, and the canvas (MapTab.vue, `ref="canvas"`) takes what is left. Reads the real files the build
// uses; a guessed `100dvh-…` on the canvas is what left an ~80 px gap above the bar.

const appDir = resolve(__dirname, '../app')
const read = (p: string) => readFileSync(resolve(appDir, p), 'utf8')

type El = { type: number, tag?: string, props?: Array<{ type: number, name: string, value?: { content: string } }>, children?: El[] }

function elements(file: string): El[] {
  const { descriptor } = parse(read(file))
  return (descriptor.template?.ast?.children as El[] | undefined) ?? []
}
const staticClass = (el: El) => (el.props?.find(p => p.type === 6 && p.name === 'class')?.value?.content ?? '').split(/\s+/).filter(Boolean)
function find(nodes: El[], test: (el: El) => boolean): El | undefined {
  for (const n of nodes) {
    if (n.type === 1 && test(n)) return n
    const hit = find(n.children ?? [], test)
    if (hit) return hit
  }
}

describe('map height rule (#6097)', () => {
  // covers: T4
  it('MapTab guesses no height: no 100dvh, a flex column root with no min-h-0', () => {
    expect(read('components/dashboard/MapTab.vue')).not.toContain('100dvh')
    const root = elements('components/dashboard/MapTab.vue').find(c => c.type === 1)!
    const cls = staticClass(root)
    expect(cls).toEqual(expect.arrayContaining(['flex', 'flex-1', 'flex-col']))
    expect(cls).not.toContain('min-h-0')
  })

  // covers: T4
  it('the canvas takes what is left: flex-1 with a min-h-80 floor', () => {
    const canvas = find(elements('components/dashboard/MapTab.vue'), el => !!el.props?.some(p => p.type === 6 && p.name === 'ref' && p.value?.content === 'canvas'))
    expect(canvas).toBeTruthy()
    expect(staticClass(canvas!)).toEqual(expect.arrayContaining(['flex-1', 'min-h-80']))
  })

  // covers: T4
  it('the page is a column down to just above the bar', () => {
    const container = find(elements('pages/index.vue'), el => el.tag === 'UContainer')
    expect(container).toBeTruthy()
    const cls = staticClass(container!)
    expect(cls.some(c => c.includes('100dvh-4.5rem'))).toBe(true)
    expect(cls).toEqual(expect.arrayContaining(['flex', 'flex-col', 'min-h-fit']))
  })
})
