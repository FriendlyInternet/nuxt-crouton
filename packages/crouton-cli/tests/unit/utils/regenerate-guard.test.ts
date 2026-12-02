import { describe, it, expect } from 'vitest'
import { findHalfNewConflicts, exportsName } from '../../../lib/utils/regenerate-guard.ts'

// In-memory "disk": paths present here exist; their value is the on-disk content.
function fs(disk: Record<string, string>) {
  return {
    exists: (p: string) => p in disk,
    readFile: (p: string) => disk[p]!
  }
}

const Q = '/app/layers/shop/collections/x/server/database/queries.ts'
const REORDER = '/app/layers/shop/collections/x/server/api/teams/[id]/shop-x/reorder.patch.ts'
const IMPORT_Q = `import { reorderSiblingsX } from '../../../../database/queries'\n`

describe('findHalfNewConflicts (#4439)', () => {
  it('(a) new file importing a name the kept target exports → no conflict', () => {
    const { exists, readFile } = fs({ [Q]: 'export async function reorderSiblingsX() {}' })
    const files = [{ path: Q, content: 'new' }, { path: REORDER, content: IMPORT_Q }]
    expect(findHalfNewConflicts(files, exists, readFile)).toEqual([])
  })

  it('(b) name missing from the kept target → one conflict', () => {
    const { exists, readFile } = fs({ [Q]: 'export async function getAllX() {}' })
    const files = [{ path: Q, content: 'new' }, { path: REORDER, content: IMPORT_Q }]
    expect(findHalfNewConflicts(files, exists, readFile)).toEqual([
      { newFile: REORDER, keptFile: Q, missing: ['reorderSiblingsX'] }
    ])
  })

  it('(c) multi-line import with `type Foo` and `bar as baz` checks Foo and bar', () => {
    const { exists, readFile } = fs({ [Q]: 'export const other = 1' })
    const content = `import {\n  type Foo,\n  bar as baz,\n} from '../../../../database/queries'\n`
    const files = [{ path: Q, content: '' }, { path: REORDER, content }]
    expect(findHalfNewConflicts(files, exists, readFile)).toEqual([
      { newFile: REORDER, keptFile: Q, missing: ['Foo', 'bar'] }
    ])
  })

  it('(d) extension-less specifier resolves to .ts, and ./dir resolves to dir/index.ts', () => {
    const IDX = '/app/lib/dir/index.ts'
    const NEW = '/app/lib/new.ts'
    const { exists, readFile } = fs({ [IDX]: 'export const a = 1' })
    const files = [{ path: IDX, content: '' }, { path: NEW, content: `import { a, b } from './dir'` }]
    expect(findHalfNewConflicts(files, exists, readFile)).toEqual([
      { newFile: NEW, keptFile: IDX, missing: ['b'] }
    ])
  })

  it('(e) target that is also new (not on disk) → not checked', () => {
    const { exists, readFile } = fs({})
    const files = [{ path: Q, content: '' }, { path: REORDER, content: IMPORT_Q }]
    expect(findHalfNewConflicts(files, exists, readFile)).toEqual([])
  })

  it('(f) non-relative import → ignored', () => {
    const { exists, readFile } = fs({ [Q]: '' })
    const files = [{ path: Q, content: '' }, { path: REORDER, content: `import { x } from '@fyit/crouton-auth/server'` }]
    expect(findHalfNewConflicts(files, exists, readFile)).toEqual([])
  })

  it('(g) export async function, export const and export { a, b } all count as exported', () => {
    expect(exportsName('export async function foo() {}', 'foo')).toBe(true)
    expect(exportsName('export const foo = 1', 'foo')).toBe(true)
    expect(exportsName('const a = 1, b = 2\nexport { a, b }', 'b')).toBe(true)
    expect(exportsName('export { a as foo }', 'foo')).toBe(true)
    expect(exportsName('export const fooBar = 1', 'foo')).toBe(false)
  })

  it('a kept new-file target outside the generated set is not checked', () => {
    const { exists, readFile } = fs({ '/app/elsewhere.ts': '' })
    const files = [{ path: '/app/new.ts', content: `import { a } from './elsewhere'` }]
    expect(findHalfNewConflicts(files, exists, readFile)).toEqual([])
  })
})
