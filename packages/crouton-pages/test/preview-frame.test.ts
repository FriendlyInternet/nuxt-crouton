import { describe, it, expect } from 'vitest'
import {
  PREVIEW_MESSAGE_TYPE,
  PREVIEW_READY_TYPE,
  PREVIEW_WIDTHS,
  acceptPreviewMessage,
  contentPreviewPage,
  frameLayout,
  isReadyMessage,
  parseConfig,
  previewChrome,
  previewLayout
} from '../app/utils/preview-frame'

// Rule (#4622): the preview lays the page out at the width you pick, not at the
// width of the screen you're holding — then shrinks it to fit.

describe('frameLayout (#4622)', () => {
  it('keeps the frame at the chosen width whatever the box', () => {
    for (const box of [358, 800, 2000]) {
      expect(frameLayout(box, PREVIEW_WIDTHS.desktop).frameWidth).toBe(1280)
    }
  })

  it('shrinks Desktop to fit a 358px box', () => {
    const { frameWidth, scale } = frameLayout(358, 1280)
    expect(scale).toBeCloseTo(0.28, 2)
    expect(frameWidth * scale).toBeLessThanOrEqual(358)
  })

  it('shrinks Phone slightly in a 358px box', () => {
    expect(frameLayout(358, 390).scale).toBeCloseTo(0.918, 3)
  })

  it('never scales above 1', () => {
    expect(frameLayout(1600, 1280).scale).toBe(1)
  })

  it('treats an unmeasured box as scale 1', () => {
    expect(frameLayout(0, 1280)).toEqual({ frameWidth: 1280, scale: 1 })
  })
})

describe('previewLayout / previewChrome (#4622)', () => {
  it('follows the page layout, unknown → default', () => {
    expect(previewLayout('full-screen')).toBe('full-screen')
    expect(previewLayout('full-height')).toBe('full-height')
    expect(previewLayout('weird')).toBe('default')
    expect(previewLayout(undefined)).toBe('default')
  })

  it('follows hideNav from object or JSON config and always hides auth controls', () => {
    expect(previewChrome({ hideNav: true })).toEqual({ hideNav: true, hideAuthControls: true })
    expect(previewChrome('{"hideNav":true}')).toEqual({ hideNav: true, hideAuthControls: true })
    expect(previewChrome('not json')).toEqual({ hideNav: false, hideAuthControls: true })
    expect(previewChrome(null)).toEqual({ hideNav: false, hideAuthControls: true })
    expect(previewChrome({ hideAuthControls: false })).toEqual({ hideNav: false, hideAuthControls: true })
  })
})

describe('parseConfig (#4622)', () => {
  it('reads an object, a JSON object string, and nothing else', () => {
    expect(parseConfig({ a: 1 })).toEqual({ a: 1 })
    expect(parseConfig('{"a":1}')).toEqual({ a: 1 })
    expect(parseConfig('[1]')).toEqual([1])
    expect(parseConfig('3')).toEqual({})
    expect(parseConfig('{bad')).toEqual({})
    expect(parseConfig(undefined)).toEqual({})
  })
})

describe('isReadyMessage (#4622)', () => {
  const origin = 'https://velo.pmcp.dev'
  const frame = {}
  const ready = { type: PREVIEW_READY_TYPE }

  it('accepts the ready message from our own frame', () => {
    expect(isReadyMessage({ origin, source: frame, data: ready }, origin, frame)).toBe(true)
  })

  it('rejects another origin, another source, no frame, or another type', () => {
    expect(isReadyMessage({ origin: 'https://evil.example', source: frame, data: ready }, origin, frame)).toBe(false)
    expect(isReadyMessage({ origin, source: {}, data: ready }, origin, frame)).toBe(false)
    expect(isReadyMessage({ origin, source: undefined, data: ready }, origin, undefined)).toBe(false)
    expect(isReadyMessage({ origin, source: frame, data: { type: PREVIEW_MESSAGE_TYPE } }, origin, frame)).toBe(false)
    expect(isReadyMessage({ origin, source: frame, data: null }, origin, frame)).toBe(false)
  })
})

describe('acceptPreviewMessage (#4622)', () => {
  const origin = 'https://velo.pmcp.dev'
  const page = { id: 'p1', title: 'Home' }

  it('returns the page and locale for a same-origin message of the right type', () => {
    const result = acceptPreviewMessage({ origin, data: { type: PREVIEW_MESSAGE_TYPE, page, locale: 'nl' } }, origin)
    expect(result).toEqual({ page, locale: 'nl' })
  })

  it('ignores another origin', () => {
    expect(acceptPreviewMessage({ origin: 'https://evil.example', data: { type: PREVIEW_MESSAGE_TYPE, page, locale: 'en' } }, origin)).toBeNull()
  })

  it('ignores another type', () => {
    expect(acceptPreviewMessage({ origin, data: { type: PREVIEW_READY_TYPE, page, locale: 'en' } }, origin)).toBeNull()
    expect(acceptPreviewMessage({ origin, data: { type: 'something-else', page } }, origin)).toBeNull()
  })

  it('ignores a page that is not an object', () => {
    expect(acceptPreviewMessage({ origin, data: { type: PREVIEW_MESSAGE_TYPE, page: 'x' } }, origin)).toBeNull()
  })

  it('drops a non-string locale', () => {
    expect(acceptPreviewMessage({ origin, data: { type: PREVIEW_MESSAGE_TYPE, page, locale: 3 } }, origin)).toEqual({ page, locale: undefined })
  })

  it('ignores a message without a page', () => {
    expect(acceptPreviewMessage({ origin, data: { type: PREVIEW_MESSAGE_TYPE, locale: 'en' } }, origin)).toBeNull()
    expect(acceptPreviewMessage({ origin, data: null }, origin)).toBeNull()
  })
})

// Rule (#4688): the Content tab's Preview goes through the same width frame as the
// drawer — it sends a draft regular page carrying only the editor's content.
describe('contentPreviewPage (#4688)', () => {
  const doc = { type: 'doc', content: [{ type: 'heroBlock', attrs: { title: 'Hi' } }] }

  it('wraps an object doc as a regular page with no translations and JSON content', () => {
    const page = contentPreviewPage(doc)
    expect(page.pageType).toBe('regular')
    expect(page).not.toHaveProperty('translations')
    expect(page.content).toBe(JSON.stringify(doc))
  })

  it('passes a string doc through unchanged', () => {
    const text = JSON.stringify(doc)
    expect(contentPreviewPage(text).content).toBe(text)
  })

  it('gives an empty doc at least one paragraph', () => {
    for (const input of [{ type: 'doc', content: [] }, null, undefined]) {
      const parsed = JSON.parse(contentPreviewPage(input).content as string)
      expect(parsed.content.some((n: { type: string }) => n.type === 'paragraph')).toBe(true)
    }
  })

  it('is accepted by the frame as a preview message', () => {
    const origin = 'https://velo.pmcp.dev'
    const result = acceptPreviewMessage({ origin, data: { type: PREVIEW_MESSAGE_TYPE, page: contentPreviewPage(doc) } }, origin)
    expect(result).not.toBeNull()
    expect(result?.page.pageType).toBe('regular')
  })
})
