import { describe, it, expect, beforeEach } from 'vitest'
import useDisplayConfig from '../useDisplayConfig'

// Rule (#5645): automatic picking never names a `blocks` field (stored block JSON)
// as title, subtitle or description. An explicit `display` role is still honoured.

let config: Record<string, any> | undefined

Object.assign(globalThis, {
  useCollections: () => ({ getConfig: () => config })
})

const f = (name: string, type: string) => ({ name, type, label: name })

beforeEach(() => {
  config = undefined
})

describe('useDisplayConfig skips blocks fields (#5645)', () => {
  // covers: T1
  it('picks the summary, not the blocks description, as subtitle', () => {
    config = { fields: [f('title', 'string'), f('description', 'blocks'), f('summary', 'text')] }
    const display = useDisplayConfig('x')
    expect(display.title).toBe('title')
    expect(display.subtitle).toBe('summary')
    expect(display.subtitle).not.toBe('description')
    expect(display.description).not.toBe('description')
  })

  // covers: T1
  it('leaves subtitle and description empty when the only candidate is a blocks field', () => {
    config = { fields: [f('title', 'string'), f('description', 'blocks')] }
    const display = useDisplayConfig('x')
    expect(display.title).toBe('title')
    expect(display.subtitle).toBeUndefined()
    expect(display.description).toBeUndefined()
  })

  // covers: T1
  it('still honours an explicit display role pointing at a blocks field', () => {
    config = {
      display: { subtitle: 'description' },
      fields: [f('title', 'string'), f('description', 'blocks')]
    }
    const display = useDisplayConfig('x')
    expect(display.subtitle).toBe('description')
  })
})
