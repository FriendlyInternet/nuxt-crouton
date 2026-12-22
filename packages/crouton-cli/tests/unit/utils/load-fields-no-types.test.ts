// #5536 — the generator never writes a collection without knowing the field types.
// With no manifest found (crouton-core not installed) it used to warn and turn
// every field into a text column, accepting misspelled types too.
import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { loadFields, validateField, NO_FIELD_TYPES_MESSAGE } from '../../../lib/utils/load-fields.ts'

let dir: string

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'crouton-no-types-'))
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

describe('no field types found (#5536)', () => {
  it('T3: loadFields refuses and names @fyit/crouton-core', async () => {
    const file = join(dir, 'fields.json')
    writeFileSync(file, JSON.stringify({ qty: { type: 'number' }, name: { type: 'string' } }))
    await expect(loadFields(file, {})).rejects.toThrow('@fyit/crouton-core')
    await expect(loadFields(file, {})).rejects.toThrow(NO_FIELD_TYPES_MESSAGE)
  })

  it('T3: validateField refuses any type when the type list is empty', () => {
    expect(() => validateField('x', { type: 'strng' }, new Set())).toThrow('unknown type "strng"')
  })
})
