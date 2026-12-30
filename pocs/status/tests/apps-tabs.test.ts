import { describe, expect, it } from 'vitest'
import { APPS_TABS, tabFromQuery, tabQuery } from '../app/utils/apps-tabs'

// The Apps page's tabs and the `?tab=` rule (#6040): the address names the selected tab; anything else is Apps.

describe('APPS_TABS', () => {
  it('has the five slots in order', () => {
    expect(APPS_TABS.map(t => t.slot)).toEqual(['apps', 'decisions', 'changelog', 'clock', 'pipeline'])
  })
})

describe('tabFromQuery', () => {
  it('clock → clock', () => {
    expect(tabFromQuery('clock')).toBe('clock')
  })

  it.each(['apps', 'decisions', 'changelog', 'clock', 'pipeline'])('%s returns itself', (slot) => {
    expect(tabFromQuery(slot)).toBe(slot)
  })

  it.each([undefined, '', 'map', 'Clock', ['clock'], null])('%j → apps', (value) => {
    expect(tabFromQuery(value)).toBe('apps')
  })
})

describe('tabQuery', () => {
  it('sets tab', () => {
    expect(tabQuery({}, 'clock')).toEqual({ tab: 'clock' })
    expect(tabQuery({ tab: 'clock' }, 'pipeline')).toEqual({ tab: 'pipeline' })
  })

  it('drops tab for apps', () => {
    expect(tabQuery({ tab: 'clock' }, 'apps')).toEqual({})
  })

  it('keeps the other keys', () => {
    expect(tabQuery({ tab: 'clock', x: '1' }, 'pipeline')).toEqual({ tab: 'pipeline', x: '1' })
    expect(tabQuery({ tab: 'clock', x: '1' }, 'apps')).toEqual({ x: '1' })
  })
})
