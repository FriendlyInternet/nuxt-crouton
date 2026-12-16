/**
 * #4471 — one shared location tab row (CroutonBookingsLocationTabs), wired into the
 * panel, the composed-page filters and the booking form. Reads the real .vue files
 * (the SFCs need the Nuxt UI runtime to mount), same style as
 * booking-create-card-template.test.ts.
 */
import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { parse } from 'vue/compiler-sfc'

const ELEMENT = 1
const ATTRIBUTE = 6
const DIRECTIVE = 7

type Node = any

function load(name: string) {
  const file = resolve(__dirname, `../app/components/${name}`)
  const source = readFileSync(file, 'utf8')
  const { descriptor, errors } = parse(source, { filename: file })
  expect(errors).toEqual([])
  return { source, ast: descriptor.template!.ast!, template: descriptor.template!.content }
}

type Hit = { node: Node, anc: Node[] }

const elements = (node: Node): Node[] => (node.children ?? []).filter((c: Node) => c.type === ELEMENT)

/** Every element under `node`, with its ancestors */
function allElements(node: Node, anc: Node[] = []): Hit[] {
  return elements(node).flatMap(child => [{ node: child, anc }, ...allElements(child, [...anc, child])])
}

const find = (ast: Node, tag: string): Hit[] => allElements(ast).filter(h => h.node.tag === tag)

const propsOf = (node: Node): Node[] => node.props ?? []
const argOf = (p: Node): string | undefined => p.arg?.content
const isDirective = (p: Node, name: string) => p.type === DIRECTIVE && p.name === name
const matchesArg = (p: Node, arg?: string) => arg === undefined || argOf(p) === arg
const isAttr = (p: Node, name: string) => p.type === ATTRIBUTE && p.name === name
const isBind = (p: Node, name: string) => isDirective(p, 'bind') && argOf(p) === name
const isPlusIcon = (p: Node) => isAttr(p, 'icon') && p.value?.content === 'i-lucide-plus'

function directive(node: Node, name: string, arg?: string): string | undefined {
  return propsOf(node).find(p => isDirective(p, name) && matchesArg(p, arg))?.exp?.content
}

const hasProp = (node: Node, name: string): boolean => propsOf(node).some(p => isAttr(p, name) || isBind(p, name))

const tabs = load('LocationTabs.vue')
const panel = load('Panel.vue')
const filters = load('PanelFilters.vue')
const card = load('BookingCreateCard.vue')

describe('CroutonBookingsLocationTabs (#4471)', () => {
  // covers: T4
  it('(a) one UTabs that scrolls sideways and never squeezes a tab', () => {
    const hits = find(tabs.ast, 'UTabs')
    expect(hits).toHaveLength(1)
    const ui = directive(hits[0]!.node, 'bind', 'ui') ?? ''
    expect(ui).toContain('SCROLL_ROW_X')
    expect(ui).toContain('min-w-fit')
  })

  // covers: T4
  it('(b) no tabs with one location', () => {
    const { node, anc } = find(tabs.ast, 'UTabs')[0]!
    const conds = [node, ...anc].map((n: Node) => directive(n, 'if') ?? '')
    expect(conds.some(c => c.includes('locations.length > 1'))).toBe(true)
  })

  // covers: T4
  it('(c) the "⋯" menu replaces the "+": outside the tabs, only when canAdd, no link away (#4832)', () => {
    const plus = find(tabs.ast, 'UButton').filter(h => propsOf(h.node).some(isPlusIcon))
    expect(plus).toHaveLength(0)
    const menu = find(tabs.ast, 'UDropdownMenu')
    expect(menu).toHaveLength(1)
    expect(menu[0]!.anc.some((a: Node) => a.tag === 'UTabs')).toBe(false)
    // the rule: canAdd false → no menu button at all
    expect(directive(menu[0]!.node, 'if')).toContain('canAdd')
    expect(tabs.source).not.toContain('/bookings/locations')
    expect(tabs.source).not.toContain('/crouton/bookingsLocations')
  })

  it('(c3) each location row in the "⋯" menu ends with a pencil; « Ajouter un Lieu » does not', () => {
    const menu = find(tabs.ast, 'UDropdownMenu')[0]!.node
    const slot = elements(menu).find((c: Node) => c.tag === 'template' && propsOf(c).some(p => isDirective(p, 'slot') && argOf(p) === 'location-trailing'))
    expect(slot).toBeDefined()
    const icon = elements(slot).find((c: Node) => c.tag === 'UIcon')
    expect(icon).toBeDefined()
    expect(propsOf(icon).find(p => isAttr(p, 'name'))?.value?.content).toBe('i-lucide-pencil')
    // only location rows use the `location` slot (see location-tabs.test.ts); the Add item has none, so no branch here
    expect(directive(icon, 'if')).toBeFalsy()
    const cls = String(propsOf(icon).find(p => isAttr(p, 'class'))?.value?.content).split(/\s+/)
    expect(cls).toEqual(expect.arrayContaining(['size-4', 'shrink-0', 'text-muted']))
  })

  it('(c2) Panel opens the edit form and PanelFilters forwards edit-location (#4832)', () => {
    const row = find(panel.ast, 'CroutonBookingsLocationTabs')[0]!
    expect(directive(row.node, 'on', 'edit')).toContain(`openCroutonForm('update'`)
    const fRow = find(filters.ast, 'CroutonBookingsLocationTabs')[0]!
    expect(directive(fRow.node, 'on', 'edit')).toContain(`emit('edit-location'`)
  })

  // covers: T4
  it('(d) Panel renders it as the first row of the fixed block, above the calendar, with "All" (#4516)', () => {
    const src = panel.template
    const at = src.indexOf('<CroutonBookingsLocationTabs')
    expect(at).toBeGreaterThan(0)
    expect(at).toBeLessThan(src.indexOf('<CroutonBookingsCalendar'))
    expect(at).toBeLessThan(src.indexOf('Scroll area'))
    // its wrapper is the fixed block's first child
    const { anc } = find(panel.ast, 'CroutonBookingsLocationTabs')[0]!
    const block = anc[anc.length - 2]
    expect(String(block.props.find((p: Node) => p.name === 'class')?.value?.content)).toMatch(/^shrink-0 .*border-b/)
    expect(block.children.filter((c: Node) => c.type === 1)[0]).toBe(anc[anc.length - 1])
    const row = find(panel.ast, 'CroutonBookingsLocationTabs')
    expect(row).toHaveLength(1)
    expect(hasProp(row[0]!.node, 'show-all')).toBe(true)
    expect(directive(row[0]!.node, 'on', 'update:model-value')).toContain('locationsFor(')
    // outside the calendar's v-if, so it stays when the calendar folds
    expect(row[0]!.anc.some((a: Node) => (directive(a, 'if') ?? '').includes('showCalendar'))).toBe(false)
  })

  // covers: T4
  it('(e) PanelFilters renders it only on composed pages and no longer merges ids', () => {
    const row = find(filters.ast, 'CroutonBookingsLocationTabs')
    expect(row).toHaveLength(1)
    expect(directive(row[0]!.node, 'if')).toContain('!viewToggles')
    expect(directive(row[0]!.node, 'on', 'update:model-value')).toContain('locationsFor(')
    expect(filters.source).not.toContain('toggleLocation')
  })

  // covers: T4
  it('(f) the booking form uses it without "All" or "+"', () => {
    const row = find(card.ast, 'CroutonBookingsLocationTabs')
    expect(row).toHaveLength(1)
    expect(hasProp(row[0]!.node, 'show-all')).toBe(false)
    expect(hasProp(row[0]!.node, 'can-add')).toBe(false)
  })

  // covers: T3 — #4516 option A: one full-width line under the row, the green underline sits on it
  it('(h) the tab row has no own line; the Panel block\'s border-b is the only one', () => {
    expect(tabs.source).toContain(`:ui="{ list: SCROLL_ROW_X + ' border-b-0'`)
    expect(String(directive(find(tabs.ast, 'UTabs')[0]!.node, 'bind', 'ui'))).toContain(`indicator: 'bottom-0'`)
    const { anc } = find(panel.ast, 'CroutonBookingsLocationTabs')[0]!
    // the wrapper's own start tag (class + :class) carries no pb-2
    const wrapperSource: string = anc[anc.length - 1].loc.source
    expect(wrapperSource.slice(0, wrapperSource.indexOf('>'))).not.toMatch(/pb-2/)
    const classes = String(panel.template.match(/class="[^"]*"/g)).split(/\s|,/)
    expect(classes.filter(c => c === 'border-b')).toHaveLength(1)
    expect(panel.template).toMatch(/class="shrink-0 [^"]*border-b border-default/)
  })

  // covers: T4
  it('(g) every locale has bookings.filters.all', () => {
    for (const lang of ['en', 'nl', 'fr']) {
      const json = JSON.parse(readFileSync(resolve(__dirname, `../i18n/locales/${lang}.json`), 'utf8'))
      expect(typeof json.bookings.filters.all).toBe('string')
      expect(json.bookings.filters.all.length).toBeGreaterThan(0)
    }
  })

  it('(i) every locale has the "⋯" menu strings (#4832)', () => {
    for (const lang of ['en', 'nl', 'fr']) {
      const json = JSON.parse(readFileSync(resolve(__dirname, `../i18n/locales/${lang}.json`), 'utf8'))
      for (const key of ['addLocation', 'locationMenu']) {
        expect(typeof json.bookings.filters[key]).toBe('string')
        expect(json.bookings.filters[key].length).toBeGreaterThan(0)
      }
      expect(json.bookings.filters.editLocation).toBeUndefined()
      expect(json.bookings.filters.manageLocations).toBeUndefined()
    }
  })
})

// #5256 phone round (owner, 16 Dec): the « Calendar » block's location tabs are the sideways
// row from main (#4471) — not « the tabs that don't fit go into the ⋯ menu ».
describe('« Calendar » block location tabs: one sideways row, the ⋯ only manages (#5256)', () => {
  const locations = load('Layout/Locations.vue')

  it('the tabs look renders the shared row with no overflow mode', () => {
    const hits = find(locations.ast, 'CroutonBookingsLocationTabs')
    expect(hits).toHaveLength(1)
    expect(hasProp(hits[0]!.node, 'overflow')).toBe(false)
    expect(hasProp(hits[0]!.node, 'show-all')).toBe(true)
  })

  it('LocationTabs has no overflow prop and no hidden-tab picks: every tab in one scrolling row, the selected one scrolled into view', () => {
    expect(tabs.source).not.toMatch(/overflow\?:/)
    expect(tabs.source).not.toContain('pick-leading')
    const hits = find(tabs.ast, 'UTabs')
    expect(hits).toHaveLength(1)
    expect(directive(hits[0]!.node, 'bind', 'items')).toBe('items')
    expect(directive(hits[0]!.node, 'bind', 'ui')).toContain('SCROLL_ROW_X')
    expect(tabs.source).toMatch(/scrollIntoView\(\{ inline: 'nearest'/)
  })

  it('the tab row takes the free width; the ⋯ menu holds only the manage items', () => {
    const wrap = find(tabs.ast, 'div').find(h => h.node.props.some((p: Node) => isAttr(p, 'ref') && p.value?.content === 'tabsWrap'))!
    const cls = propsOf(wrap.node).find(p => isAttr(p, 'class'))?.value?.content ?? ''
    expect(cls.split(' ')).toEqual(expect.arrayContaining(['min-w-0', 'flex-1']))
    const menu = find(tabs.ast, 'UDropdownMenu')[0]!
    expect(directive(menu.node, 'bind', 'items')).toBe('menuItems')
    expect(tabs.source).toMatch(/const menuItems = computed\(\(\) => locationMenuItems\(/)
  })
})
