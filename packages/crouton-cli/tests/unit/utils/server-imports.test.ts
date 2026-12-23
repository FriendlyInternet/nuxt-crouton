// #5578 — serverImports(code): the `nuxt/server` import line for exactly the helpers `code` calls.
import { describe, it, expect } from 'vitest'
import { serverImports, withServerImports } from '../../../lib/utils/server-imports.ts'

describe('serverImports (#5578)', () => {
  it('imports exactly the helpers the code calls', () => {
    const code = `export default defineEventHandler(async (event) => {\n  const query = getQuery(event)\n  return query\n})`
    expect(serverImports(code)).toBe(`import { defineEventHandler, getQuery } from 'nuxt/server'`)
  })

  it('matches a call with a type argument', () => {
    expect(serverImports('const body = await readBody<{ order?: number }>(event)')).toBe(`import { readBody } from 'nuxt/server'`)
  })

  it('returns an empty string when no helper is called', () => {
    expect(serverImports(`// readBody is mentioned here but never called\nconst x = useDB()`)).toBe('')
  })

  it('withServerImports puts the line after the two header comments', () => {
    const out = withServerImports(`// a\n// b\nimport x from 'y'\nthrow createError({})`)
    expect(out.split('\n').slice(0, 3)).toEqual(['// a', '// b', `import { createError } from 'nuxt/server'`])
    expect(withServerImports('// a\n// b\nconst x = 1')).toBe('// a\n// b\nconst x = 1')
  })
})
