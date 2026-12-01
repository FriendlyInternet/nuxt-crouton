import { describe, it, expect } from 'vitest'
import { serializeConsoleArgs, redactLogText, utf8Bytes, CUT_MARK } from '../src/runtime/tools/console-serialize'

// Agreed redaction cases on #4620 — the security boundary for browser logs.
describe('console redaction (#4620)', () => {
  it('1. Authorization header value is redacted', () => {
    expect(serializeConsoleArgs(['Authorization: Bearer abc.def.ghi'])).toBe('Authorization: [redacted]')
  })

  it('2. a JWT becomes [token]', () => {
    expect(serializeConsoleArgs(['eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.c2ln'])).toBe('[token]')
  })

  it.each([
    'velo.pmcp.dev',
    'nuxt.config.ts',
    'entry.abc.js',
    'at foo (https://velo-pr12.workers.dev/_nuxt/entry.abc.js:1:2)'
  ])('2. ordinary dotted name passes unchanged: %s', (s) => {
    expect(serializeConsoleArgs([s])).toBe(s)
  })

  it('3. an email keeps its first letter and domain', () => {
    expect(serializeConsoleArgs(['maarten@example.com'])).toBe('m***@example.com')
  })

  it('4. a sensitive key replaces its whole value (before the string rules)', () => {
    const out = serializeConsoleArgs([{ token: 'abc.def.ghi' }])
    expect(out).toContain('"token":"[redacted]"')
    expect(out).not.toContain('[token]')
    expect(out).not.toContain('abc.def.ghi')
  })

  it.each(['password', 'passwd', 'secret', 'token', 'apiKey', 'authorization', 'cookie', 'set-cookie', 'PASSWORD', 'ApiKey'])(
    '4. key %s is redacted in a nested object (any case)',
    (key) => {
      const out = serializeConsoleArgs([{ user: { [key]: 'hunter2' } }])
      expect(out).not.toContain('hunter2')
      expect(out).toContain('[redacted]')
    }
  )

  it('5. a URL query string is dropped', () => {
    expect(serializeConsoleArgs(['/api/x?code=123'])).toBe('/api/x')
    expect(serializeConsoleArgs(['GET https://velo.pmcp.dev/auth/cb?code=abc&state=1 failed'])).toBe('GET https://velo.pmcp.dev/auth/cb failed')
  })

  it('6. a long secret-looking run becomes [key]', () => {
    expect(serializeConsoleArgs(['9f86d081884c7d659a2feaa0c55ad015'])).toBe('[key]')
    expect(serializeConsoleArgs(['key=Zm9vYmFyYmF6cXV4MTIzNDU2Nzg5MGFiY2Rl'])).toBe('key=[key]')
  })

  it.each([
    'Failed to resolve component: CroutonPagesEditorBlockEditorWithPreview',
    'EventWorkspaceProductImportPreview',
    'BlocksPropertiesCollectionPicker',
    'NUXT_PUBLIC_CROUTON_FEEDBACK_ENABLED_FLAG',
    '/_nuxt/packages/crouton-pages/app/components/CroutonPagesEditorBlockEditorWithPreview.vue'
  ])('6. long names and paths pass unchanged: %s', (s) => {
    expect(serializeConsoleArgs([s])).toBe(s)
  })

  it('7. an ordinary message passes unchanged', () => {
    expect(serializeConsoleArgs(['Failed to resolve component: UButton'])).toBe('Failed to resolve component: UButton')
  })

  it('8. a 10 000 character entry is cut to 2 KB with the cut mark', () => {
    const out = serializeConsoleArgs(['a b '.repeat(2500)])
    expect(utf8Bytes(out)).toBeLessThanOrEqual(2048)
    expect(out.endsWith(CUT_MARK)).toBe(true)
  })

  it('8. the cap counts UTF-8 bytes, not characters', () => {
    const out = serializeConsoleArgs(['é '.repeat(5000)])
    expect(new TextEncoder().encode(out).length).toBeLessThanOrEqual(2048)
    expect(out.endsWith(CUT_MARK)).toBe(true)
  })

  it('9. a circular object does not throw', () => {
    const a: Record<string, unknown> = { name: 'a' }
    a.self = a
    expect(() => serializeConsoleArgs([a])).not.toThrow()
    expect(serializeConsoleArgs([a])).toContain('[Circular]')
  })

  it('the phone test from the issue: one string, every rule applied', () => {
    const out = serializeConsoleArgs([
      'test from phone',
      { token: 'abc.def.ghi', email: 'someone@example.com' },
      'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.c2ln',
      'see nuxt.config.ts'
    ])
    expect(out).toContain('test from phone')
    expect(out).toContain('"token":"[redacted]"')
    expect(out).toContain('s***@example.com')
    expect(out).toContain('[token]')
    expect(out).toContain('see nuxt.config.ts')
    expect(out).not.toContain('someone@')
  })

  it('an Error becomes name: message plus its stack, in the same string', () => {
    const err = new TypeError('boom')
    const out = serializeConsoleArgs(['[Vue] setup', err])
    expect(out).toContain('TypeError: boom')
    expect(out).toContain('at ')
  })

  it('a Vue component instance becomes its component name', () => {
    const instance = { $: { uid: 1, type: { __name: 'MyCard' } } }
    expect(serializeConsoleArgs([instance])).toBe('[Vue <MyCard>]')
  })

  it('describes primitives, dates, maps, sets, vnodes and functions', () => {
    const out = serializeConsoleArgs([
      {
        n: 1, b: true, u: undefined, z: null, big: 10n, sym: Symbol('s'), fn: function named() {},
        d: new Date(0), bad: new Date(NaN), m: new Map([['k', 'v']]), s: new Set([1]), v: { __v_isVNode: true }
      }
    ])
    expect(JSON.parse(out)).toEqual({
      n: 1, b: true, u: '[undefined]', z: null, big: '10n', sym: 'Symbol(s)', fn: '[Function named]',
      d: '1970-01-01T00:00:00.000Z', bad: 'Invalid Date', m: { k: 'v' }, s: [1], v: '[VNode]'
    })
  })

  it('an internal Vue instance and an Error without a stack are described', () => {
    expect(serializeConsoleArgs([{ uid: 2, vnode: {}, type: { __file: '/src/Foo.vue' } }])).toBe('[Vue <Foo>]')
    const e = new Error('no stack')
    e.stack = undefined
    expect(serializeConsoleArgs([e])).toBe('Error: no stack')
  })

  it('long arrays and objects are cut with a count; a throwing getter is survived', () => {
    const arr = Array.from({ length: 60 }, (_, i) => i)
    expect(JSON.parse(serializeConsoleArgs([arr])).at(-1)).toBe('…10 more')
    const obj = Object.fromEntries(arr.map(i => [`k${i}`, i]))
    expect(JSON.parse(serializeConsoleArgs([obj]))['…']).toBe('10 more')
    const hostile = Object.defineProperty({}, 'x', { enumerable: true, get() { throw new Error('no') } })
    expect(serializeConsoleArgs([hostile])).toBe('{"x":"[getter threw]"}')
  })

  it('depth is limited to 3', () => {
    const out = serializeConsoleArgs([{ a: { b: { c: { d: 1 } } } }])
    expect(out).toBe('{"a":{"b":{"c":"[Object]"}}}')
  })

  it('redaction is idempotent (the server runs it again)', () => {
    const once = serializeConsoleArgs(['Authorization: Bearer abc.def.ghi', { cookie: 'x' }, 'm@example.com', '/x?y=1'])
    expect(redactLogText(once)).toBe(once)
  })
})
