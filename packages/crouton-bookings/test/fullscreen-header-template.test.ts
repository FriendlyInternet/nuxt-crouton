/**
 * #5197 — the admin full-screen bookings modal has one fixed "← Bookings" row on top
 * (CroutonFullscreenHeader, closes the modal), above the Panel; the calendar row has no ×.
 * The list's month label starts at the left edge (no short leading rule).
 * Reads the real .vue templates, same style as panel-header-template.test.ts.
 */
import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { parse } from 'vue/compiler-sfc'

const ELEMENT = 1
const DIRECTIVE = 7
type Node = any

function load(rel: string) {
  const file = resolve(__dirname, rel)
  const source = readFileSync(file, 'utf8')
  const { descriptor, errors } = parse(source, { filename: file })
  expect(errors).toEqual([])
  return { source, ast: descriptor.template!.ast! }
}

const elements = (node: Node): Node[] => (node.children ?? []).filter((c: Node) => c.type === ELEMENT)
const all = (node: Node): Node[] => elements(node).flatMap(c => [c, ...all(c)])
const find = (ast: Node, tag: string) => all(ast).filter(n => n.tag === tag)
const directive = (node: Node, name: string, arg: string): string | undefined =>
  node.props.find((p: Node) => p.type === DIRECTIVE && p.name === name && p.arg?.content === arg)?.exp?.content
const classOf = (node: Node): string => node.props.find((p: Node) => p.name === 'class' && p.type !== DIRECTIVE)?.value?.content ?? ''
const slotTemplate = (node: Node, name: string): Node | undefined =>
  elements(node).find(c => c.tag === 'template' && c.props.some((p: Node) => p.type === DIRECTIVE && p.name === 'slot' && p.arg?.content === name))

const page = load('../app/pages/admin/[team]/bookings/index.vue')
const list = load('../app/components/List.vue')

describe('admin full-screen header (#5197)', () => {
  // covers: T2
  it('the modal #content starts with CroutonFullscreenHeader (back closes), then a slot-less Panel', () => {
    const [modal] = find(page.ast, 'UModal')
    expect(modal).toBeTruthy()
    const content = slotTemplate(modal, 'content')
    expect(content).toBeTruthy()
    const kids = elements(content)
    expect(kids.map((k: Node) => k.tag)).toEqual(['CroutonFullscreenHeader', 'CroutonBookingsPanel'])
    const [header, panel] = kids
    expect(directive(header, 'on', 'back')).toBe('close')
    expect(directive(header, 'bind', 'title')).toBe(`t('bookings.admin.title')`)
    expect(elements(panel).filter((c: Node) => c.tag === 'template')).toHaveLength(0)
    // no × anywhere in the modal (the impersonation banner's exit × is outside it)
    expect(all(modal).some((n: Node) => n.props.some((p: Node) => p.value?.content === 'i-lucide-x'))).toBe(false)
    expect(page.source).not.toMatch(/closeFullScreen/)
    expect(page.source).not.toMatch(/toolbar-end/)
  })
})

describe('list month label starts at the left edge (#5197)', () => {
  // covers: T3
  it('the month separator row opens with the label, no h-px w-4 rule before it; the trailing rule stays', () => {
    const row = all(list.ast).find((n: Node) =>
      elements(n).some((c: Node) => c.tag === 'span' && (c.children ?? []).some((t: Node) => t.content?.content === 'monthGroup.label')))
    expect(row).toBeTruthy()
    const kids = elements(row)
    expect(kids[0].tag).toBe('span')
    expect(kids.some((k: Node) => /\bh-px\b.*\bw-4\b/.test(classOf(k)))).toBe(false)
    expect(kids.some((k: Node) => /\bflex-1\b.*\bh-px\b/.test(classOf(k)))).toBe(true)
    expect(find(row, 'CroutonBookingsListToggles')).toHaveLength(1)
  })
})
