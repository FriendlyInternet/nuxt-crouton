import { describe, it, expect } from 'vitest'
import {
  findHalfNewConflicts,
  findDroppedExportConflicts,
  exportsName,
  parseTypesFieldsLine,
  findFieldDrift,
  formatFieldDriftError,
  gitDirtyPaths
} from '../../../lib/utils/regenerate-guard.ts'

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

// A real generated header (lib/generators/types.ts).
const TYPES = `/**
 * @crouton-generated
 * @collection widgets
 * @layer shop
 *
 * ## AI Context
 * - Main interface: ShopWidget
 * - Form props: ShopWidgetFormProps
 * - Fields: title, price
 *
 * ## Common Modifications
 */
export interface ShopWidget {}
`
const TYPES_PATH = '/app/layers/shop/collections/widgets/types.ts'

// covers: T3
describe('findHalfNewConflicts with willWrite (#6046)', () => {
  const POST = '/app/layers/shop/collections/x/server/api/teams/[id]/shop-x/index.post.ts'
  const IMPORT_CREATE = `import { createX } from '../../../../database/queries'\n`

  it('an updated target (on disk, but written this run) counts as consistent', () => {
    const { exists, readFile } = fs({ [Q]: 'export const old = 1' })
    const files = [{ path: Q, content: 'export function reorderSiblingsX() {}' }, { path: REORDER, content: IMPORT_Q }]
    expect(findHalfNewConflicts(files, exists, readFile, () => true)).toEqual([])
  })

  it('an updated importer (on disk) is checked against a kept target', () => {
    const { exists, readFile } = fs({ [Q]: 'export const old = 1', [POST]: 'old' })
    const files = [{ path: Q, content: '' }, { path: POST, content: IMPORT_CREATE }]
    expect(findHalfNewConflicts(files, exists, readFile, p => p === POST)).toEqual([
      { newFile: POST, keptFile: Q, missing: ['createX'] }
    ])
  })

  it('default willWrite = not on disk: same result as before', () => {
    const { exists, readFile } = fs({ [Q]: 'export const old = 1', [POST]: 'old' })
    const files = [{ path: Q, content: '' }, { path: POST, content: IMPORT_CREATE }]
    expect(findHalfNewConflicts(files, exists, readFile)).toEqual([])
  })
})

// covers: T3
describe('findDroppedExportConflicts (#6046)', () => {
  const POST = '/app/layers/shop/collections/x/server/api/teams/[id]/shop-x/index.post.ts'

  it('a kept file importing a name the updated file drops → names kept file, updated file and the name', () => {
    const kept = [{ path: POST, content: `import { createX, legacyHelper } from '../../../../database/queries'\n` }]
    const updated = [{ path: Q, content: 'export async function createX() {}' }]
    expect(findDroppedExportConflicts(kept, updated)).toEqual([
      { keptFile: POST, updatedFile: Q, missing: ['legacyHelper'] }
    ])
  })

  it('names still exported → no conflict', () => {
    const kept = [{ path: REORDER, content: IMPORT_Q }]
    const updated = [{ path: Q, content: 'export { reorderSiblingsX }' }]
    expect(findDroppedExportConflicts(kept, updated)).toEqual([])
  })

  it('package imports and imports from files that are not updated are ignored', () => {
    const content = `import { z } from 'zod'\nimport { helper } from './elsewhere'\n`
    expect(findDroppedExportConflicts([{ path: POST, content }], [{ path: Q, content: '' }])).toEqual([])
  })
})

describe('field drift (#5172) — case d', () => {
  it('parseTypesFieldsLine reads the names from a real header', () => {
    expect(parseTypesFieldsLine(TYPES)).toEqual(['title', 'price'])
    expect(parseTypesFieldsLine('export interface X {}')).toBeNull()
  })

  it('same names in another order → null', () => {
    const { exists, readFile } = fs({ [TYPES_PATH]: TYPES })
    expect(findFieldDrift(TYPES_PATH, ['price', 'title'], exists, readFile)).toBeNull()
  })

  it('added and removed names → both listed', () => {
    const { exists, readFile } = fs({ [TYPES_PATH]: TYPES })
    expect(findFieldDrift(TYPES_PATH, ['title', 'phone'], exists, readFile)).toEqual({
      added: ['phone'],
      removed: ['price']
    })
  })

  it('types.ts missing → null', () => {
    const { exists, readFile } = fs({})
    expect(findFieldDrift(TYPES_PATH, ['title', 'phone'], exists, readFile)).toBeNull()
  })

  it('types.ts without a Fields: line → null', () => {
    const { exists, readFile } = fs({ [TYPES_PATH]: 'export interface ShopWidget {}\n' })
    expect(findFieldDrift(TYPES_PATH, ['title', 'phone'], exists, readFile)).toBeNull()
  })

  it('the stop message names the collection, the fields and --force', () => {
    const msg = formatFieldDriftError([{ layer: 'crm', collection: 'clients', added: ['phone'], removed: ['fax'] }])
    expect(msg).toContain('crm/clients')
    expect(msg).toContain('added: phone')
    expect(msg).toContain('removed: fax')
    expect(msg).toContain('crouton config --only clients --force')
    expect(msg).toContain('nothing was applied')
  })
})

describe('gitDirtyPaths (#5172) — case g', () => {
  it('lists the paths git reports as modified', () => {
    let seen: string[] = []
    const run = (args: string[]) => { seen = args; return ' M a/_Form.vue\n' }
    expect(gitDirtyPaths(['/abs/a/_Form.vue', '/abs/a/types.ts'], run)).toEqual(['a/_Form.vue'])
    expect(seen).toEqual(['status', '--porcelain', '--', '/abs/a/_Form.vue', '/abs/a/types.ts'])
  })

  it('empty output → []', () => {
    expect(gitDirtyPaths(['a/_Form.vue'], () => '')).toEqual([])
  })

  it('runner throws (no git / not a repo) → null', () => {
    expect(gitDirtyPaths(['a/_Form.vue'], () => { throw new Error('not a git repository') })).toBeNull()
  })
})
