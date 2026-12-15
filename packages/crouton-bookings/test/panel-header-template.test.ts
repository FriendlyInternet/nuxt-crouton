/**
 * #4516 — the panel's top row is the location tab row; under it the calendar's own
 * month/week label row, with nothing at its right end (the full-screen ← lives in the
 * modal's `CroutonFullscreenHeader`, #5197) and the month ↔ week toggle at its left
 * end (`#header-start`); no row under the
 * calendar, whose bottom is the fixed block's one divider. Reads the real .vue
 * templates (the SFCs need the Nuxt UI runtime to mount), same style as
 * location-tabs-template.test.ts.
 */
import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { parse } from 'vue/compiler-sfc'

const ELEMENT = 1
const DIRECTIVE = 7
type Node = any

function load(name: string) {
  const file = resolve(__dirname, `../app/components/${name}`)
  const source = readFileSync(file, 'utf8')
  const { descriptor, errors } = parse(source, { filename: file })
  expect(errors).toEqual([])
  return { source, ast: descriptor.template!.ast!, template: descriptor.template!.content }
}

const elements = (node: Node): Node[] => (node.children ?? []).filter((c: Node) => c.type === ELEMENT)
const all = (node: Node): Node[] => elements(node).flatMap(c => [c, ...all(c)])
const find = (ast: Node, tag: string) => all(ast).filter(n => n.tag === tag)
/** A directive prop `v-<name>:<arg>` (element nodes always carry a props array) */
const isDirective = (p: Node, name: string, arg: string) => p.type === DIRECTIVE && p.name === name && p.arg?.content === arg
const isPlainDirective = (p: Node, name: string) => p.type === DIRECTIVE && p.name === name && !p.arg
const directive = (node: Node, name: string, arg?: string): string | undefined => {
  const match = arg ? (p: Node) => isDirective(p, name, arg) : (p: Node) => isPlainDirective(p, name)
  return node.props.find(match)?.exp?.content
}

/** The `<template #name>` child of a component, if any */
const slotTemplate = (node: Node, name: string): Node | undefined =>
  elements(node).find(c => c.tag === 'template' && c.props.some((p: Node) => isDirective(p, 'slot', name)))

const calendar = load('Calendar.vue')
const panel = load('Panel.vue')

describe('panel header row + fold handle (#4516)', () => {
  it('Calendar.vue forwards #header-end and today on both Week and Month', () => {
    for (const tag of ['CroutonCalendarWeek', 'CroutonCalendarMonth']) {
      const [node] = find(calendar.ast, tag)
      expect(node, tag).toBeTruthy()
      expect(directive(node, 'on', 'today')).toBe(`emit('today')`)
      for (const name of ['header-start', 'header-end']) {
        const tpl = slotTemplate(node, name)
        expect(tpl, `${tag} #${name}`).toBeTruthy()
        expect(directive(tpl, 'if')).toContain(`$slots['${name}']`)
        expect(find(tpl, 'slot').some(s => (s.props ?? []).some((p: Node) => p.name === 'name' && p.value?.content === name))).toBe(true)
      }
    }
    expect(calendar.source).toMatch(/'today':\s*\[\]/)
  })

  // covers: T4
  it('Panel has no showCalendar; no toolbar-end on the calendar row (#5197); the label runs goToToday', () => {
    expect(panel.source).not.toMatch(/showCalendar/)
    const [cal] = find(panel.ast, 'CroutonBookingsCalendar')
    expect(cal).toBeTruthy()
    expect(directive(cal, 'on', 'today')).toBe('onGoToToday')
    expect(slotTemplate(cal, 'header-end')).toBeUndefined()
    expect(panel.source).not.toMatch(/toolbar-end/)
    // the calendar always renders (no fold-away v-if any more)
    expect(directive(cal, 'if')).toBeUndefined()
    expect(panel.source).toMatch(/const onGoToToday = store\.goToToday/)
  })

  it('the month ↔ week toggle sits in the calendar\'s #header-start (left of the label), bound to calendarView; no row under the calendar', () => {
    const [cal] = find(panel.ast, 'CroutonBookingsCalendar')
    const start = slotTemplate(cal, 'header-start')
    expect(start).toBeTruthy()
    const [toggle] = find(start, 'CroutonBookingsCalendarFoldHandle')
    expect(toggle).toBeTruthy()
    expect(directive(toggle, 'model')).toBe('calendarView')
    // exactly one toggle in the panel, so nothing is left under the calendar
    expect(find(panel.ast, 'CroutonBookingsCalendarFoldHandle')).toHaveLength(1)
    expect(panel.template).not.toMatch(/Drag\/tap handle/)
  })

  it('the fixed block runs: location tabs → calendar (label row) → the one divider', () => {
    const [root] = elements(panel.ast)
    const [block] = elements(root)
    expect(block.props.find((p: Node) => p.name === 'class')?.value?.content).toMatch(/^shrink-0 .*border-b border-default/)
    const rows = elements(block)
    // first row holds the tabs (v-if: nothing with no locations; LocationTabs itself hides with one)
    expect(find(rows[0], 'CroutonBookingsLocationTabs')).toHaveLength(1)
    expect(directive(rows[0], 'if')).toBe('resolvedLocations.length > 0')
    // last row holds the calendar, so nothing sits between it and the divider
    expect(find(rows[rows.length - 1], 'CroutonBookingsCalendar')).toHaveLength(1)
    expect(find(block, 'CroutonBookingsLocationTabs')).toHaveLength(1)
  })

  // covers: T4
  it('the handle label exists in every locale; the orphaned closeFullScreen key is gone (#5197)', () => {
    for (const lang of ['en', 'nl', 'fr']) {
      const json = JSON.parse(readFileSync(resolve(__dirname, `../i18n/locales/${lang}.json`), 'utf8'))
      expect(json.bookings.admin.closeFullScreen, lang).toBeUndefined()
      expect(typeof json.bookings.panel.calendarHandle).toBe('string')
      expect(json.bookings.panel.calendarHandle.length).toBeGreaterThan(0)
    }
  })
})
