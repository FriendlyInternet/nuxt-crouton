// @vitest-environment node
//
// The rule (#4429): a visitor never downloads the admin form container. The root
// app.vue mounts it through Nuxt's `Lazy` prefix, and only while a form is open
// (`croutonStates` non-empty) — a plain `<CroutonForm />` puts Form.vue and its
// imports in the entry chunk every visitor loads.
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, it, expect } from 'vitest'

const APP_VUE = fileURLToPath(new URL('../app/app.vue', import.meta.url))

function template(src: string): string {
  const start = src.indexOf('<template')
  const end = src.lastIndexOf('</template>')
  if (start === -1 || end === -1) return ''
  return src.slice(start, end).replace(/<!--[\s\S]*?-->/g, '')
}

function tags(src: string, name: string): string[] {
  return template(src).match(new RegExp(`<${name}\\b(?:[^>"']|"[^"]*"|'[^']*')*>`, 'g')) ?? []
}

const src = readFileSync(APP_VUE, 'utf8')

describe('app.vue loads the form container only when a form opens (#4429)', () => {
  // covers: T3
  it('mounts LazyCroutonForm behind a v-if on croutonStates', () => {
    const lazy = tags(src, 'LazyCroutonForm')
    expect(lazy).toHaveLength(1)
    expect(lazy[0]).toMatch(/\sv-if="[^"]*croutonStates[^"]*"/)
  })

  // covers: T3
  it('has no eager <CroutonForm>', () => {
    expect(tags(src, 'CroutonForm')).toHaveLength(0)
  })
})
