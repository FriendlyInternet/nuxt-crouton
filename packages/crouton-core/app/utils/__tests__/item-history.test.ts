import { describe, it, expect } from 'vitest'
import { showItemHistory } from '../item-history'

// #5037 — when the edit form shows its History button
describe('showItemHistory', () => {
  const base = { hasEvents: true, action: 'update', itemId: 'b1', config: {} }

  it('events installed, update, item id, empty config → true', () => {
    expect(showItemHistory(base)).toBe(true)
  })
  it('never on create', () => {
    expect(showItemHistory({ ...base, action: 'create' })).toBe(false)
  })
  it('update without an item id → false', () => {
    expect(showItemHistory({ ...base, itemId: undefined })).toBe(false)
    expect(showItemHistory({ ...base, itemId: '' })).toBe(false)
  })
  it('events not installed → false', () => {
    expect(showItemHistory({ ...base, hasEvents: false })).toBe(false)
  })
  it('config history:false hides it; history:true or no config shows it', () => {
    expect(showItemHistory({ ...base, config: { history: false } })).toBe(false)
    expect(showItemHistory({ ...base, config: { history: true } })).toBe(true)
    expect(showItemHistory({ ...base, config: undefined })).toBe(true)
    expect(showItemHistory({ ...base, config: null })).toBe(true)
  })

  // Each combo: [hasEvents, action, itemId, config, expected]
  const ACTIONS = { true: 'update', false: 'create' } as const
  const IDS = { true: 'b1', false: null } as const
  const CONFIGS = { true: {}, false: { history: false } } as const
  const flags = [true, false] as const
  const combos = flags.flatMap(e => flags.flatMap(u => flags.flatMap(i => flags.map(c => [e, u, i, c] as const))))

  it('table has all 16 combos', () => {
    expect(combos).toHaveLength(16)
  })

  it.each(combos)('table: events=%s update=%s id=%s allowed=%s → true only when all hold', (e, u, i, c) => {
    const result = showItemHistory({
      hasEvents: e,
      action: ACTIONS[`${u}`],
      itemId: IDS[`${i}`],
      config: CONFIGS[`${c}`]
    })
    expect(result).toBe([e, u, i, c].every(Boolean))
  })
})
