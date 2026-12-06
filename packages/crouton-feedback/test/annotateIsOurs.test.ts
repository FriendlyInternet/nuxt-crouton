// @vitest-environment happy-dom
import { describe, it, expect, afterEach } from 'vitest'
import { isOurs } from '../src/runtime/composables/useAnnotate'

afterEach(() => { document.body.innerHTML = '' })

describe('Annotate isOurs', () => {
  // covers: A1 (T11)
  it('treats the Developer menu (.crouton-ui) and [data-crouton-ui] as ours, page content not', () => {
    document.body.innerHTML = `
      <div role="menu" class="crouton-ui"><div role="menuitemcheckbox"><span id="dev">Annotate</span></div></div>
      <div data-crouton-ui><button id="launcher">glasses</button></div>
      <main><button id="page">Save</button></main>
    `
    expect(isOurs(document.getElementById('dev'))).toBe(true)
    expect(isOurs(document.getElementById('launcher'))).toBe(true)
    expect(isOurs(document.getElementById('page'))).toBe(false)
    expect(isOurs(null)).toBe(false)
  })
})
