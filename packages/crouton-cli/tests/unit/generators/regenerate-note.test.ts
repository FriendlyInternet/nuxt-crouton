/**
 * #6050 — the header note on every generated file states the rule #6046 set:
 * a plain `crouton config` updates a file only while nobody edited it, and
 * `--force` overwrites it. The old "regeneration requires --force" was untrue.
 */
import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest'
import { generateFormComponent } from '../../../lib/generators/form-component.ts'
import { generateListComponent } from '../../../lib/generators/list-component.ts'
import { generateComposable } from '../../../lib/generators/composable.ts'
import { generateTypes } from '../../../lib/generators/types.ts'
import {
  formComponentData,
  basicComposableData,
  basicTypesData,
  minimalConfig
} from '../../fixtures/sample-data.mjs'

beforeAll(() => {
  vi.useFakeTimers()
  vi.setSystemTime(new Date('2025-01-01'))
})
afterAll(() => vi.useRealTimers())

const NEW_NOTE = 'crouton config updates this file only while it is unedited; --force overwrites it'
const OLD_NOTE = 'regeneration requires --force'

describe('generated header states the update rule (#6050)', () => {
  // covers: T2
  it('form component', () => {
    const out = generateFormComponent(formComponentData, minimalConfig)
    expect(out).toContain(NEW_NOTE)
    expect(out).not.toContain(OLD_NOTE)
  })

  // covers: T2
  it('list component', () => {
    const out = generateListComponent(formComponentData, minimalConfig)
    expect(out).toContain(NEW_NOTE)
    expect(out).not.toContain(OLD_NOTE)
  })

  // covers: T2
  it('composable', () => {
    const out = generateComposable(basicComposableData, minimalConfig)
    expect(out).toContain(NEW_NOTE)
    expect(out).not.toContain(OLD_NOTE)
  })

  // covers: T2
  it('types', () => {
    const out = generateTypes(basicTypesData, minimalConfig)
    expect(out).toContain(NEW_NOTE)
    expect(out).not.toContain(OLD_NOTE)
  })
})
