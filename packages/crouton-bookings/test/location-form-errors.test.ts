/**
 * #5080 — the location form counts an empty default-language title once, puts
 * that error on the Content tab, orders the tabs location · bookings · content ·
 * settings, and only marks the title as required in the translation input.
 */
import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { parse } from 'vue/compiler-sfc'
import { bookingsLocationSchemaFor } from '../collections/locations/app/composables/useBookingsLocations'
import { locationErrorTab } from '../collections/locations/app/utils/locationFormTabs'

const ELEMENT = 1
const DIRECTIVE = 7
type Node = any

function elements(node: Node, out: Node[] = []): Node[] {
  for (const child of node.children ?? []) {
    if (child.type !== ELEMENT) continue
    out.push(child)
    elements(child, out)
  }
  return out
}

function bound(node: Node, name: string): string | undefined {
  const p = (node.props ?? []).find((p: Node) => p.type === DIRECTIVE && p.name === 'bind' && p.arg?.content === name)
  return p?.exp?.content
}

describe('T1 — location schema counts an empty title once (#5080)', () => {
  const schema = bookingsLocationSchemaFor('fr')

  it('empty French title → exactly one issue, on translations.fr.title', () => {
    const r = schema.safeParse({ title: '', translations: { fr: { title: '' } } })
    expect(r.success).toBe(false)
    const issues = r.error!.issues
    expect(issues).toHaveLength(1)
    expect(issues[0]!.path.join('.')).toBe('translations.fr.title')
  })

  it('a cleared Dutch title still saves', () => {
    const r = schema.safeParse({ title: 'Gent', translations: { fr: { title: 'Gent' }, nl: { title: '' } } })
    expect(r.success).toBe(true)
  })

  it('empty content still saves', () => {
    const r = schema.safeParse({ title: 'Gent', content: '', translations: { fr: { title: 'Gent', content: '' } } })
    expect(r.success).toBe(true)
  })
})

describe('T2 — errors land on the right tab (#5080)', () => {
  it('maps full and nested error names', () => {
    expect(locationErrorTab('translations.fr.title')).toBe('content')
    expect(locationErrorTab('title')).toBe('location')
    expect(locationErrorTab('nope')).toBe('settings')
    expect(locationErrorTab('products.0.stock')).toBe('bookings')
  })
})

describe('T4 — location form tab order and required fields (#5080)', () => {
  const file = resolve(__dirname, '../collections/locations/app/components/_Form.vue')
  const source = readFileSync(file, 'utf8')

  it('tabs come in the order location, bookings, content, settings', () => {
    const block = source.match(/const navigationItems = computed\(\(\) => \[([\s\S]*?)\]\)/)
    expect(block).toBeTruthy()
    const values = [...block![1]!.matchAll(/value: '([^']+)'/g)].map(m => m[1])
    expect(values).toEqual(['location', 'bookings', 'content', 'settings'])
  })

  it('the translation input only marks the title as required', () => {
    const { descriptor } = parse(source, { filename: file })
    const input = elements(descriptor.template!.ast!).find(n => n.tag === 'CroutonI18nInput')
    expect(input).toBeTruthy()
    expect(bound(input, 'required-fields')).toBe("['title']")
  })
})
