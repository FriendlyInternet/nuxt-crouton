/**
 * #5697 — Reset to last save on a page stored as HTML (co-editing on).
 *
 * T3 The server refused (409) and the text can't be converted (`<video>` with StarterKit),
 *    or there is no schema, or the error is not a 409 → `failed`, nothing changes:
 *    no `setContentJson`, no `restoreSettings`.
 * T4 A 409 carrying a NEWER stored HTML puts that text back (`setContentJson(locale, doc, true)`),
 *    then restores settings → `done`. A 200 restores settings without touching the live copy.
 *
 * The 409 is built the way `$fetch` reports h3's `createError({ data })`: the error's
 * `data` is the response body, which carries the thrown `data` under `data`.
 */
import { afterAll, describe, expect, it, vi } from 'vitest'
import { Editor } from '@tiptap/core'
import StarterKit from '@tiptap/starter-kit'
import type { Schema } from '@tiptap/pm/model'
import { discardLiveContent, resetDocFromStored } from '../app/utils/page-reset'

const editor = new Editor({ extensions: [StarterKit] })
const schema = editor.schema as unknown as Schema
afterAll(() => editor.destroy())

const refused = (content: unknown) =>
  Object.assign(new Error('Stored text is not in the editor format'), {
    status: 409,
    statusCode: 409,
    data: { statusCode: 409, statusMessage: 'Stored text is not in the editor format', data: { locale: 'en', content } },
  })

function deps(post: () => Promise<unknown>, s: Schema | null = schema) {
  const calls: string[] = []
  const setContentJson = vi.fn((_l: string, _d: unknown, _f: boolean) => { calls.push('setContentJson') })
  const restoreSettings = vi.fn(() => { calls.push('restoreSettings') })
  const afterReset = vi.fn()
  return { calls, setContentJson, restoreSettings, afterReset, deps: { locale: 'en', post, schema: () => s, setContentJson, restoreSettings, afterReset } }
}

describe('discardLiveContent — nothing changes when the text can\'t come back (#5697 T3)', () => {
  it('409 with text the schema can\'t hold → failed, nothing called', async () => {
    const d = deps(() => Promise.reject(refused('<video src="a.mp4"></video>')))
    expect(await discardLiveContent(d.deps)).toBe('failed')
    expect(d.setContentJson).not.toHaveBeenCalled()
    expect(d.restoreSettings).not.toHaveBeenCalled()
  })

  it('409 with no schema → failed, nothing called', async () => {
    const d = deps(() => Promise.reject(refused('<p>Old</p>')), null)
    expect(await discardLiveContent(d.deps)).toBe('failed')
    expect(d.setContentJson).not.toHaveBeenCalled()
    expect(d.restoreSettings).not.toHaveBeenCalled()
  })

  it('a non-409 error (503) → failed, settings stay as they were', async () => {
    const err = Object.assign(new Error('down'), { status: 503, data: { data: { content: '<p>Old</p>' } } })
    const d = deps(() => Promise.reject(err))
    expect(await discardLiveContent(d.deps)).toBe('failed')
    expect(d.setContentJson).not.toHaveBeenCalled()
    expect(d.restoreSettings).not.toHaveBeenCalled()
  })

  it('a 409 without text → failed', async () => {
    const d = deps(() => Promise.reject(refused(undefined)))
    expect(await discardLiveContent(d.deps)).toBe('failed')
    expect(d.restoreSettings).not.toHaveBeenCalled()
  })
})

describe('discardLiveContent — the stored text comes back (#5697 T4)', () => {
  it('409 with a newer HTML → that text goes into the live copy, then settings → done', async () => {
    const d = deps(() => Promise.reject(refused('<p>Newer text</p>')))
    expect(await discardLiveContent(d.deps)).toBe('done')
    expect(d.setContentJson).toHaveBeenCalledTimes(1)
    const [locale, doc, force] = d.setContentJson.mock.calls[0]!
    expect(locale).toBe('en')
    expect(force).toBe(true)
    expect(doc).toEqual({ type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Newer text' }] }] })
    expect(d.calls).toEqual(['setContentJson', 'restoreSettings'])
  })

  it('the body shape without the inner `data` is read too', async () => {
    const err = Object.assign(new Error('x'), { statusCode: 409, data: { content: '<p>Flat</p>' } })
    const d = deps(() => Promise.reject(err))
    expect(await discardLiveContent(d.deps)).toBe('done')
    expect(d.setContentJson).toHaveBeenCalledTimes(1)
  })

  it('200 → settings go back, the live copy is left to the server', async () => {
    const d = deps(() => Promise.resolve({ data: { pageId: 'P', locale: 'en' }, error: null }))
    expect(await discardLiveContent(d.deps)).toBe('done')
    expect(d.setContentJson).not.toHaveBeenCalled()
    expect(d.restoreSettings).toHaveBeenCalledTimes(1)
  })
})

describe('discardLiveContent — afterReset only when the reset is done (#5891)', () => {
  // covers: T10
  it('200 → afterReset called once, after the settings', async () => {
    const d = deps(() => Promise.resolve({ data: { pageId: 'P', locale: 'en' }, error: null }))
    expect(await discardLiveContent(d.deps)).toBe('done')
    expect(d.afterReset).toHaveBeenCalledTimes(1)
    expect(d.afterReset.mock.invocationCallOrder[0]!).toBeGreaterThan(d.restoreSettings.mock.invocationCallOrder[0]!)
  })

  // covers: T10
  it('409 with a newer HTML → afterReset called once', async () => {
    const d = deps(() => Promise.reject(refused('<p>Newer text</p>')))
    expect(await discardLiveContent(d.deps)).toBe('done')
    expect(d.afterReset).toHaveBeenCalledTimes(1)
  })

  // covers: T10
  it('409 with text that can\'t be converted → afterReset not called', async () => {
    const d = deps(() => Promise.reject(refused('<video src="a.mp4"></video>')))
    expect(await discardLiveContent(d.deps)).toBe('failed')
    expect(d.afterReset).not.toHaveBeenCalled()
  })

  // covers: T10
  it('503 → afterReset not called', async () => {
    const err = Object.assign(new Error('down'), { status: 503 })
    const d = deps(() => Promise.reject(err))
    expect(await discardLiveContent(d.deps)).toBe('failed')
    expect(d.afterReset).not.toHaveBeenCalled()
  })
})

describe('resetDocFromStored (#5697)', () => {
  it('a JSON doc string, empty text, or no schema → null', () => {
    expect(resetDocFromStored('{"type":"doc","content":[]}', schema)).toBeNull()
    expect(resetDocFromStored('', schema)).toBeNull()
    expect(resetDocFromStored('<p>x</p>', null)).toBeNull()
  })
})
