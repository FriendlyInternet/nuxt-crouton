import { describe, it, expect } from 'vitest'
import { cleanEmailSettings, emailTemplatesChanged, type EmailSettings } from '../app/utils/email-templates'

/**
 * #4982 — the E-mailsjablonen page's Opslaan sits in the page bar and stays
 * grey until a text really changed. These are the pure helpers it uses.
 */

describe('cleanEmailSettings', () => {
  it('trims values', () => {
    expect(cleanEmailSettings({ 'password-reset': { subject: '  Reset  ' } }))
      .toEqual({ 'password-reset': { subject: 'Reset' } })
  })

  it('drops empty and whitespace-only fields', () => {
    expect(cleanEmailSettings({ welcome: { subject: 'Hi', body: '', footer: '   ' } }))
      .toEqual({ welcome: { subject: 'Hi' } })
  })

  it('drops a type whose fields are all empty', () => {
    expect(cleanEmailSettings({
      'verification': { subject: '', body: '  ' },
      'magic-link': { buttonText: 'Go' }
    })).toEqual({ 'magic-link': { buttonText: 'Go' } })
  })
})

describe('emailTemplatesChanged', () => {
  const saved: EmailSettings = { welcome: { subject: 'Welcome', body: 'Hello' } }

  it('is false when nothing changed', () => {
    expect(emailTemplatesChanged(structuredClone(saved), saved)).toBe(false)
    expect(emailTemplatesChanged({}, {})).toBe(false)
  })

  it('is true for a new subject on password-reset', () => {
    const now = { ...structuredClone(saved), 'password-reset': { subject: 'Reset your password' } }
    expect(emailTemplatesChanged(now, saved)).toBe(true)
  })

  it('is false when a subject is typed and cleared again', () => {
    expect(emailTemplatesChanged({ ...structuredClone(saved), 'password-reset': { subject: '' } }, saved)).toBe(false)
    expect(emailTemplatesChanged({ ...structuredClone(saved), 'password-reset': { subject: '  ' } }, saved)).toBe(false)
  })

  it('is false for the same content in a different key order', () => {
    const reordered: EmailSettings = { welcome: { body: 'Hello', subject: 'Welcome' } }
    expect(emailTemplatesChanged(reordered, saved)).toBe(false)
    expect(emailTemplatesChanged(
      { 'welcome': { subject: 'A' }, 'magic-link': { subject: 'B' } },
      { 'magic-link': { subject: 'B' }, 'welcome': { subject: 'A' } }
    )).toBe(false)
  })

  it('is false after taking a fresh snapshot of the changed settings', () => {
    const now: EmailSettings = { ...structuredClone(saved), 'password-reset': { subject: 'Reset' } }
    expect(emailTemplatesChanged(now, saved)).toBe(true)
    const snapshot = structuredClone(now)
    expect(emailTemplatesChanged(now, snapshot)).toBe(false)
  })
})
