/**
 * #6123 — after a successful translation, the two translate routes report a
 * `crouton:operation` through `useServerHooks()` from `nuxt/server` (not the bare
 * global `useNitroApp`), without waiting for it, and still return the translation.
 *
 * The REAL route handlers run; only the model call (`generateText` from `ai`), the
 * sign-in and provider globals and the server hooks are faked.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

const h = vi.hoisted(() => ({
  callHook: vi.fn((..._a: any[]): any => undefined),
  text: 'Hallo wereld',
  body: undefined as unknown
}))

vi.mock('ai', () => ({ generateText: async () => ({ text: h.text }) }))
vi.mock('nuxt/server', async orig => ({
  ...(await orig<typeof import('nuxt/server')>()),
  readBody: async () => h.body,
  useServerHooks: () => ({ callHook: h.callHook })
}))

beforeEach(() => {
  h.callHook.mockReset()
  h.callHook.mockImplementation(() => undefined)
  vi.stubGlobal('requireAuth', async () => ({ id: 'u1' }))
  vi.stubGlobal('createAIProvider', () => ({ getDefaultModel: () => 'gpt-4o-mini', model: (id: string) => ({ id }) }))
  vi.stubGlobal('getLanguageName', (code: string) => code)
})
afterEach(() => vi.unstubAllGlobals())

const load = async (p: string) => (await import(/* @vite-ignore */ p)).default as (e: any) => Promise<any>
const operations = () => h.callHook.mock.calls.filter(c => c[0] === 'crouton:operation').map(c => c[1])

describe('the translate routes report crouton:operation through useServerHooks (#6123)', () => {
  // covers: T6
  it('translate: one ai:translate operation, and the text comes back', async () => {
    h.text = 'Hallo wereld'
    h.body = { sourceText: 'Hello world', sourceLanguage: 'en', targetLanguage: 'nl' }
    const result = await (await load('../server/api/ai/translate.post'))({})
    expect(result).toEqual({ text: 'Hallo wereld' })
    expect(operations()).toHaveLength(1)
    expect(operations()[0]).toMatchObject({
      type: 'ai:translate',
      source: 'crouton-ai',
      metadata: { sourceLanguage: 'en', targetLanguage: 'nl', textLength: 11, model: 'gpt-4o-mini' }
    })
  })

  // covers: T6
  it('translate-blocks: one ai:translate operation with the block count, and the content comes back translated', async () => {
    h.text = '[0] Hallo'
    h.body = {
      content: { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Hello' }] }] },
      sourceLanguage: 'en',
      targetLanguage: 'nl'
    }
    const result = await (await load('../server/api/ai/translate-blocks.post'))({})
    expect(result.content.content[0].content[0].text).toBe('Hallo')
    expect(result).toMatchObject({ translatedCount: 1, totalCount: 1 })
    expect(operations()).toHaveLength(1)
    expect(operations()[0]).toMatchObject({ type: 'ai:translate', source: 'crouton-ai', metadata: { blockCount: 1 } })
  })

  // covers: T6
  it('a hook that rejects does not fail the translation', async () => {
    h.callHook.mockImplementation(() => Promise.reject(new Error('listener down')))
    h.body = { sourceText: 'Hello world', sourceLanguage: 'en', targetLanguage: 'nl' }
    h.text = 'Hallo wereld'
    await expect((await load('../server/api/ai/translate.post'))({})).resolves.toEqual({ text: 'Hallo wereld' })
  })
})
