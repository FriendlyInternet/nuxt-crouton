/**
 * Display decisions the block renderers make (#4599): the image frame switch,
 * the logo row's items and which side the Image + text block puts its photo.
 *
 * The `.vue` renderers can't be mounted here (vitest.config.ts stubs every
 * `.vue` file), so they call these helpers and the helpers are tested instead.
 * `booleanAttr` is the real TipTap attribute spec the image-block and
 * media-text-block extensions use, run on a real DOM element (happy-dom).
 */
import { describe, it, expect } from 'vitest'
import { booleanAttr } from '../app/editor/extensions/block-utils'
import { hasImageFrame, mediaTextImageFirst, toLogoItems } from '../app/utils/block-display'

function divWith(attr?: [string, string]) {
  const el = document.createElement('div')
  if (attr) el.setAttribute(attr[0], attr[1])
  return el
}

describe('T2 — image frame', () => {
  const frame = booleanAttr('frame', true)

  it('parses data-frame="false" to the boolean false', () => {
    expect(frame.parseHTML(divWith(['data-frame', 'false']))).toBe(false)
  })

  it('parses data-frame="true" to true', () => {
    expect(frame.parseHTML(divWith(['data-frame', 'true']))).toBe(true)
  })

  it('falls back to the default when the attribute is absent', () => {
    expect(frame.parseHTML(divWith())).toBe(true)
    expect(booleanAttr('sticky', false).parseHTML(divWith())).toBe(false)
  })

  it('writes the attribute back as "true"/"false"', () => {
    expect(frame.default).toBe(true)
    expect(frame.renderHTML({ frame: false })).toEqual({ 'data-frame': 'false' })
    expect(frame.renderHTML({ frame: true })).toEqual({ 'data-frame': 'true' })
  })

  it('hasImageFrame is off only for frame: false', () => {
    expect(hasImageFrame({ frame: false })).toBe(false)
    expect(hasImageFrame({})).toBe(true)
    expect(hasImageFrame({ frame: true })).toBe(true)
  })
})

describe('T3 — logo items', () => {
  it('keeps an image logo as a non-icon item', () => {
    const items = toLogoItems([{ value: 'a.png' }])
    expect(items).toHaveLength(1)
    expect(items[0]!.isIcon).toBe(false)
    expect(items[0]!.value).toBe('a.png')
  })

  it('treats an i- value without a type as an icon', () => {
    const items = toLogoItems([{ value: 'i-lucide-github' }])
    expect(items).toHaveLength(1)
    expect(items[0]!.isIcon).toBe(true)
  })

  it('drops items without a value', () => {
    expect(toLogoItems([{ value: '' }])).toEqual([])
  })

  it('returns [] for no items', () => {
    expect(toLogoItems(undefined)).toEqual([])
  })
})

describe('T4 — Image + text photo side', () => {
  it('puts the photo first unless side is right', () => {
    expect(mediaTextImageFirst({ side: 'right' })).toBe(false)
    expect(mediaTextImageFirst({ side: 'left' })).toBe(true)
    expect(mediaTextImageFirst({})).toBe(true)
  })
})
