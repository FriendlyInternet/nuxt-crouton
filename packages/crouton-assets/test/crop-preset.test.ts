/**
 * #4621 — the image block passes its crop ratio to the picker as a number (the crouton-core
 * placeholder only types numbers); the uploader maps it back to the preset name so the
 * cropper is labelled « 16:9 » rather than « free ».
 */
import { describe, it, expect } from 'vitest'
import { cropPresetFor } from '../app/utils/asset'

describe('cropPresetFor (#4621)', () => {
  it('maps a number equal to a preset back to the preset name', () => {
    expect(cropPresetFor(16 / 9)).toBe('16:9')
    expect(cropPresetFor(1)).toBe('1:1')
    expect(cropPresetFor(4 / 3)).toBe('4:3')
    expect(cropPresetFor(3 / 2)).toBe('3:2')
  })

  it('leaves other numbers, preset strings and undefined alone', () => {
    expect(cropPresetFor(2.5)).toBe(2.5)
    expect(cropPresetFor('4:3')).toBe('4:3')
    expect(cropPresetFor(undefined)).toBeUndefined()
  })
})
