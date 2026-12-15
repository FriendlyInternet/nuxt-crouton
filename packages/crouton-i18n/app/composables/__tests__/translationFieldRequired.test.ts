/**
 * #5080 — only the fields a form names get the ✱ in the main language.
 * Without `requiredFields` every main-language field is marked (today's behaviour).
 */
import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { isTranslationFieldRequired } from '../translationFieldRequired'

describe('isTranslationFieldRequired (#5080)', () => {
  it('a listed field in the main language is required', () => {
    expect(isTranslationFieldRequired('title', 'fr', 'fr', ['title'])).toBe(true)
  })

  it('an unlisted field in the main language is not required', () => {
    expect(isTranslationFieldRequired('content', 'fr', 'fr', ['title'])).toBe(false)
  })

  it('without requiredFields every main-language field is required (unchanged default)', () => {
    expect(isTranslationFieldRequired('content', 'fr', 'fr')).toBe(true)
  })

  it('a listed field in another language is not required', () => {
    expect(isTranslationFieldRequired('title', 'nl', 'fr', ['title'])).toBe(false)
  })
})

describe('Input.vue uses the rule (#5080)', () => {
  const source = readFileSync(resolve(__dirname, '../../components/Input.vue'), 'utf8')

  it('declares the requiredFields prop', () => {
    expect(source).toMatch(/requiredFields\?:\s*string\[\]/)
  })

  it('the multi-field UFormField :required calls isTranslationFieldRequired', () => {
    expect(source).toMatch(/:name="`translations\.\$\{editingLocale\}\.\$\{field\}`"\s*\n\s*:required="isTranslationFieldRequired\(/)
  })
})
