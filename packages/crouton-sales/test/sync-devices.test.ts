import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { bareDeviceId, shortDeviceId } from '../app/utils/sync-devices'

describe('sync-device', () => {
  it('strips the device: prefix only at the start', () => {
    expect(bareDeviceId('device:abc')).toBe('abc')
    expect(bareDeviceId('abc')).toBe('abc')
    expect(bareDeviceId('x-device:1')).toBe('x-device:1')
  })
  it('shortens to 8 chars, with or without prefix', () => {
    expect(shortDeviceId('device:0123456789abcdef')).toBe('01234567')
    expect(shortDeviceId('0123456789abcdef')).toBe('01234567')
  })
  it('falls back to a dash when empty', () => {
    expect(shortDeviceId(null)).toBe('—')
    expect(shortDeviceId(undefined)).toBe('—')
    expect(shortDeviceId('')).toBe('—')
    expect(shortDeviceId('device:')).toBe('—')
  })
})

// covers: T3 (#5041)
describe('(z3) a page bar can hold the "Link a till" button', () => {
  const read = (f: string) => readFileSync(join(__dirname, '../app/components/Sync', f), 'utf8')
  it('Devices.vue hides its heading row and exposes pair/pairing', () => {
    const src = read('Devices.vue')
    expect(src).toContain('hideHeader?: boolean')
    expect(src).toContain('v-if="!hideHeader"')
    expect(src.match(/<SalesSyncPairingPanel\s/g)?.length).toBe(2)
    expect(src).toMatch(/<SalesSyncPairingPanel[^>]*v-if="hideHeader"[^>]*hide-button/)
    expect(src).toMatch(/defineExpose\(\{[\s\S]*pairing:/)
  })
  it('PairingPanel.vue can render the dialog only and exposes pair/pairing', () => {
    const src = read('PairingPanel.vue')
    expect(src).toContain('hideButton?: boolean')
    expect(src).toContain('v-if="!hideButton"')
    expect(src).toContain('defineExpose({ pair, pairing })')
  })
})

describe('Sync screens use the shared helper', () => {
  const dir = join(__dirname, '../app/components/Sync')
  const screens = ['Status.vue', 'Details.vue', 'DeviceList.vue']
  it.each(screens)('%s calls shortDeviceId( and keeps no private id cutting', (f) => {
    const src = readFileSync(join(dir, f), 'utf8')
    expect(src).toMatch(/shortDeviceId\(/)
    expect(src).not.toMatch(/slice\(0,\s*8\)/)
    expect(src).not.toMatch(/substring\(0,\s*8\)/)
    expect(src).not.toMatch(/\.replace\((['"`]|\/\^?)device:/)
  })
})
