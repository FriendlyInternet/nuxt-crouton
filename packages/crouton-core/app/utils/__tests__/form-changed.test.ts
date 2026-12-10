/**
 * `snapshot` / `formChanged` — the rule behind Save looking grey while nothing changed (#5132).
 */
import { describe, it, expect } from 'vitest'
import { reactive } from 'vue'
import { formChanged, snapshot } from '../form-changed'

describe('formChanged', () => {
  it('same values → false', () => {
    expect(formChanged({ name: 'A', n: 1 }, { name: 'A', n: 1 })).toBe(false)
  })

  it('one text field changed → true', () => {
    expect(formChanged({ name: 'A' }, { name: 'B' })).toBe(true)
  })

  it('changed, then changed back → false', () => {
    const baseline = snapshot({ name: 'A' })
    const state = reactive({ name: 'A' })
    state.name = 'AB'
    expect(formChanged(baseline, state)).toBe(true)
    state.name = 'A'
    expect(formChanged(baseline, state)).toBe(false)
  })

  it('null vs \'\' vs undefined → false', () => {
    expect(formChanged({ a: null }, { a: '' })).toBe(false)
    expect(formChanged({ a: '' }, { a: undefined })).toBe(false)
    expect(formChanged({ a: null }, {})).toBe(false)
  })

  it('a nested value changed (translations.fr.title) → true', () => {
    expect(formChanged(
      { translations: { fr: { title: 'Bonjour' } } },
      { translations: { fr: { title: 'Salut' } } }
    )).toBe(true)
  })

  it('same keys in a different order → false', () => {
    expect(formChanged({ a: 1, b: 2 }, { b: 2, a: 1 })).toBe(false)
  })

  it('array items in a different order → true', () => {
    expect(formChanged({ ids: ['x', 'y'] }, { ids: ['y', 'x'] })).toBe(true)
  })

  it('a number 3 vs the string \'3\' → true', () => {
    expect(formChanged({ n: 3 }, { n: '3' })).toBe(true)
  })

  it('same Date time → false; a different Date → true', () => {
    expect(formChanged({ d: new Date(1000) }, { d: new Date(1000) })).toBe(false)
    expect(formChanged({ d: new Date(1000) }, { d: new Date(2000) })).toBe(true)
  })
})

describe('snapshot', () => {
  it('copies a reactive object with a nested reactive array and a Date without throwing; later edits do not reach the copy', () => {
    const products = reactive([{ id: 'p1' }])
    const state = reactive<Record<string, any>>({ name: 'A', when: new Date(1000), wrap: { products } })
    let copy: Record<string, any> = {}
    expect(() => {
      copy = snapshot(state)
    }).not.toThrow()
    expect(copy.when).toBeInstanceOf(Date)
    state.name = 'B'
    state.when.setTime(5000)
    products.push({ id: 'p2' })
    expect(copy.name).toBe('A')
    expect(copy.when.getTime()).toBe(1000)
    expect(copy.wrap.products).toHaveLength(1)
    expect(formChanged(copy, state)).toBe(true)
  })
})
