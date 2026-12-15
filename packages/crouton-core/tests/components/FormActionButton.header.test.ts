/**
 * CroutonFormActionButton moves itself into the record-form header (#5065).
 *
 * Inside a dialog (`[role=dialog][data-slot=content]`, what Nuxt UI's Slideover and Modal
 * render) that has a `[data-crouton-form-actions]` target, an update/create button teleports
 * into that target and submits its form through `form=`. No target, no form, or delete →
 * it stays in place. Real DOM (happy-dom), real Teleport, real native submit; only
 * `UButton`/`UIcon` are thin stubs and `useT`/`useCollectionFormLabel` are label stubs.
 */
import { describe, it, expect, afterEach } from 'vitest'
import { defineComponent, h, nextTick } from 'vue'
import { mount, type VueWrapper } from '@vue/test-utils'
import FormActionButton from '../../app/components/FormActionButton.vue'

Object.assign(globalThis, {
  useT: () => ({ t: (key: string) => ({ 'common.save': 'Save', 'common.create': 'Create' } as Record<string, string>)[key] ?? key }),
  useCollectionFormLabel: () => ({
    formTitle: (action: string, collection: string) => `${action} ${collection}`
  })
})

const UButton = defineComponent({ setup: (_, { slots }) => () => h('button', slots.default?.()) })
const UIcon = defineComponent({ setup: () => () => h('i') })
const global = { stubs: { UButton, UIcon } }

/** A dialog: header target + a form holding the button. */
function dialog(formId: string, action: string, opts: { target?: boolean, form?: boolean, dialog?: boolean } = {}) {
  const { target = true, form = true, dialog: isDialog = true } = opts
  const button = h(FormActionButton, { action, collection: 'products', loading: 'notLoading', class: 'flex-1' })
  return h('div', isDialog ? { 'role': 'dialog', 'data-slot': 'content', 'data-dialog': formId } : { 'data-dialog': formId }, [
    h('header', target ? [h('div', { 'data-crouton-form-actions': '' })] : []),
    form ? h('form', { id: formId }, [button]) : h('div', [button])
  ])
}

const mounted: VueWrapper[] = []
async function mountHost(render: () => ReturnType<typeof h>) {
  const Host = defineComponent({ setup: () => render })
  const w = mount(Host, { global, attachTo: document.body })
  mounted.push(w)
  await nextTick()
  return w
}

function countSubmits(...ids: string[]) {
  const counts: Record<string, number> = {}
  for (const id of ids) {
    counts[id] = 0
    document.getElementById(id)!.addEventListener('submit', (e) => {
      e.preventDefault()
      counts[id]!++
    })
  }
  return counts
}

afterEach(() => {
  while (mounted.length) mounted.pop()!.unmount()
})

describe('CroutonFormActionButton in the header', () => {
  it('T1: update in a dialog with a target and form → one header button with form= and the Save label; click submits once', async () => {
    const w = await mountHost(() => dialog('fa', 'update'))
    const buttons = document.querySelectorAll('button')
    expect(buttons).toHaveLength(1)
    const btn = buttons[0]!
    expect(btn.closest('[data-crouton-form-actions]')).not.toBeNull()
    expect(btn.getAttribute('form')).toBe('fa')
    expect(btn.getAttribute('type')).toBe('submit')
    expect(btn.getAttribute('aria-label')).toBe('Save')
    const counts = countSubmits('fa')
    btn.click()
    expect(counts.fa).toBe(1)
    expect(w.find('span[hidden]').exists()).toBe(false)
  })

  it('T1: create → header button labelled Create', async () => {
    await mountHost(() => dialog('fa', 'create'))
    const btn = document.querySelector('[data-crouton-form-actions] button')!
    expect(btn.getAttribute('aria-label')).toBe('Create')
    expect(btn.getAttribute('form')).toBe('fa')
  })

  it.each([
    ['no header target', 'update', { target: false }],
    ['no surrounding form', 'update', { form: false }],
    ['not inside a dialog', 'update', { dialog: false }],
    ['delete, even with a target', 'delete', {}]
  ] as const)('T2: %s → in place with today\'s label, class lands on the button, hidden anchor beside it', async (_name, action, opts) => {
    const w = await mountHost(() => dialog('fa', action, opts))
    expect(document.querySelector('[data-crouton-form-actions] button')).toBeNull()
    const btn = w.find('button')
    expect(btn.exists()).toBe(true)
    expect(btn.text()).toBe(`${action} products`)
    expect(btn.classes()).toContain('flex-1')
    expect(btn.attributes('form')).toBeUndefined()
    expect(w.find('span[hidden]').exists()).toBe(true)
  })

  it('T3: two stacked dialogs — B\'s header Save submits only form B', async () => {
    await mountHost(() => h('div', [dialog('fa', 'update'), dialog('fb', 'update')]))
    const counts = countSubmits('fa', 'fb')
    const btnB = document.querySelector('[data-dialog="fb"] [data-crouton-form-actions] button') as HTMLButtonElement
    expect(btnB.getAttribute('form')).toBe('fb')
    btnB.click()
    expect(counts).toEqual({ fa: 0, fb: 1 })
  })
})
