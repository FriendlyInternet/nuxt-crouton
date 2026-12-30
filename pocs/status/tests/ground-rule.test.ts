import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { parse } from '@vue/compiler-sfc'

// #6048 — the map's look: surfaces are told apart by their grey, never by an outline; the app
// follows the phone (light or dark) and its neutral is plain grey. Reads the real component files,
// the real nuxt.config, app.config and main.css that the build uses.

const appDir = resolve(__dirname, '../app')
const read = (p: string) => readFileSync(resolve(appDir, p), 'utf8')

type El = { type: number, tag?: string, props?: Array<{ type: number, name: string, value?: { content: string }, arg?: { content: string } }>, children?: El[] }

function rootOf(file: string): El {
  const { descriptor } = parse(read(file))
  const el = (descriptor.template?.ast?.children as El[] | undefined)?.find(c => c.type === 1)
  if (!el) throw new Error(`${file}: no root element`)
  return el
}

function findByRef(file: string, ref: string): El {
  const { descriptor } = parse(read(file))
  const walk = (nodes: El[] = []): El | undefined => {
    for (const n of nodes) {
      if (n.type === 1 && n.props?.some(p => p.type === 6 && p.name === 'ref' && p.value?.content === ref)) return n
      const hit = walk(n.children)
      if (hit) return hit
    }
  }
  const el = walk(descriptor.template?.ast?.children as El[] | undefined)
  if (!el) throw new Error(`${file}: no element with ref="${ref}"`)
  return el
}

function classesOf(el: El, where: string): string[] {
  const cls = el.props?.find(p => p.type === 6 && p.name === 'class')?.value?.content
  if (!cls) throw new Error(`${where}: no static class`)
  return cls.split(/\s+/).filter(Boolean)
}

const LINE = ['border', 'ring', 'outline', 'divide']
/** Outline classes, ignoring `focus-visible:` (keyboard focus must stay visible) and allowing `-0`. */
function outlines(classes: string[]): string[] {
  return classes
    .filter(c => !c.startsWith('focus-visible:'))
    .map(c => c.replace(/^(?:[\w-]+:)+/, ''))
    .filter(c => !c.endsWith('-0'))
    .filter(c => LINE.some(l => c === l || c.startsWith(`${l}-`)))
}

describe('ground rule (#6048)', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
    vi.resetModules()
  })

  // covers: T1
  it('canvas, epic box, card and opened panel draw no outline; surfaces are grey patches', () => {
    const canvas = classesOf(findByRef('components/dashboard/MapTab.vue', 'canvas'), 'MapTab canvas')
    const boxEl = rootOf('components/dashboard/MapGroupNode.vue')
    const box = classesOf(boxEl, 'MapGroupNode root')
    const card = classesOf(rootOf('components/dashboard/PipelineCard.vue'), 'PipelineCard root')
    const panel = classesOf(findByRef('components/dashboard/MapOpenCard.vue', 'panelEl'), 'MapOpenCard panel')
    expect(outlines(canvas)).toEqual([])
    expect(outlines(box)).toEqual([])
    expect(outlines(card)).toEqual([])
    expect(outlines(panel)).toEqual([])
    expect(box).toContain('bg-muted/50')
    expect(card).toContain('bg-elevated')
    expect(panel).toContain('bg-elevated')
    // No chat colour on the box: its root has no style binding.
    expect(boxEl.props?.some(p => p.type === 7 && p.arg?.content === 'style')).toBe(false)
    // Progress bar in grey.
    const src = read('components/dashboard/MapGroupNode.vue')
    expect(src).toMatch(/<UProgress[^>]*\bcolor="neutral"/)
  })

  // covers: T2
  it('follows the phone (no colorMode key) and neutral is plain grey', async () => {
    vi.stubGlobal('defineNuxtConfig', (c: unknown) => c)
    const cfg = (await import('../nuxt.config')).default as Record<string, unknown>
    expect(cfg).not.toHaveProperty('colorMode')
    expect(read('app.config.ts')).toMatch(/neutral:\s*'neutral'/)
  })

  // covers: T3
  it('main.css sets the four surfaces for light and dark', () => {
    const css = read('assets/css/main.css')
    const block = (sel: RegExp) => {
      const m = css.match(sel)
      if (!m) throw new Error(`main.css: block ${sel} missing`)
      return Object.fromEntries([...m[1]!.matchAll(/(--ui-bg[\w-]*)\s*:\s*([^;]+);/g)].map(x => [x[1], x[2]!.trim()]))
    }
    expect(block(/:root,\s*\.light\s*\{([^}]*)\}/)).toEqual({
      '--ui-bg': 'var(--ui-color-neutral-50)',
      '--ui-bg-muted': 'var(--ui-color-neutral-200)',
      '--ui-bg-elevated': '#fff',
      '--ui-bg-accented': 'var(--ui-color-neutral-200)'
    })
    expect(block(/(?:^|\n)\.dark\s*\{([^}]*)\}/)).toEqual({
      '--ui-bg': 'var(--ui-color-neutral-950)',
      '--ui-bg-muted': 'var(--ui-color-neutral-800)',
      '--ui-bg-elevated': 'var(--ui-color-neutral-800)',
      '--ui-bg-accented': 'var(--ui-color-neutral-700)'
    })
  })

  // covers: T4
  it('keyboard focus stays visible on the card', () => {
    const card = classesOf(rootOf('components/dashboard/PipelineCard.vue'), 'PipelineCard root')
    expect(card).toContain('focus-visible:outline-2')
    expect(card).toContain('focus-visible:outline-primary')
  })
})
