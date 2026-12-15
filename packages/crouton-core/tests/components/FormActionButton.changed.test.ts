/**
 * CroutonFormActionButton — Save is grey while an update form is unchanged (#5132).
 *
 * The host provides `formStateInjectionKey` (the real Nuxt UI key, via the `#ui` alias) as a
 * computed around a real `<form>`, the way `UForm` does. `UButton` is a stub that exposes the
 * `color` / `variant` / `disabled` props it got; `useMutationListener` is a `globalThis` stub
 * that keeps the handler so a test can fire a fake `crouton:mutation` event.
 */
import { describe, it, expect, afterEach, beforeEach } from 'vitest'
import { computed, defineComponent, h, nextTick, provide, reactive } from 'vue'
import { mount, type VueWrapper } from '@vue/test-utils'
import { formStateInjectionKey } from '#ui/composables/useFormField'
import FormActionButton from '../../app/components/FormActionButton.vue'

let handlers: Array<(e: any) => void> = []

Object.assign(globalThis, {
  useT: () => ({ t: (key: string) => key }),
  useCollectionFormLabel: () => ({ formTitle: (action: string, collection: string) => `${action} ${collection}` }),
  useMutationListener: (handler: (e: any) => void) => {
    handlers.push(handler)
    return () => {}
  }
})

const UButton = defineComponent({
  props: ['color', 'variant', 'disabled', 'loading'],
  setup: (props, { slots }) => () => h('button', {
    'data-color': props.color,
    'data-variant': props.variant,
    'data-disabled': String(!!props.disabled)
  }, slots.default?.())
})
const UIcon = defineComponent({ setup: () => () => h('i') })
const global = { stubs: { UButton, UIcon } }

const mounted: VueWrapper[] = []
beforeEach(() => {
  handlers = []
})
afterEach(() => {
  while (mounted.length) mounted.pop()!.unmount()
})

async function mountForm(opts: {
  action?: string
  state?: Record<string, any> | null
  collection?: string
  hasValidationErrors?: boolean
} = {}) {
  const { action = 'update', collection = 'bookingsLocations', hasValidationErrors = false } = opts
  const state = opts.state === null ? null : reactive(opts.state ?? { id: 'loc-1', name: 'Gent' })
  const Host = defineComponent({
    setup() {
      if (state) provide(formStateInjectionKey, computed(() => state))
      return () => h('form', { id: 'f1' }, [
        h('input'),
        h(FormActionButton, { action, collection, loading: 'notLoading', hasValidationErrors })
      ])
    }
  })
  const w = mount(Host, { global, attachTo: document.body })
  mounted.push(w)
  await nextTick()
  return { w, state: state as Record<string, any> }
}

function look(w: VueWrapper) {
  const btn = w.find('button')
  return { color: btn.attributes('data-color'), variant: btn.attributes('data-variant'), disabled: btn.attributes('data-disabled') }
}

const grey = { color: 'neutral', variant: 'soft', disabled: 'false' }
const green = { color: 'primary', variant: 'solid', disabled: 'false' }

function touch(w: VueWrapper) {
  w.find('input').element.dispatchEvent(new Event('pointerdown', { bubbles: true }))
}

describe('CroutonFormActionButton — grey until changed', () => {
  it('update form, nothing changed → neutral/soft, not disabled', async () => {
    const { w } = await mountForm()
    expect(look(w)).toEqual(grey)
  })

  it('change a field → primary/solid; change it back → neutral/soft', async () => {
    const { w, state } = await mountForm()
    touch(w)
    state.name = 'Gentbrugge'
    await nextTick()
    expect(look(w)).toEqual(green)
    state.name = 'Gent'
    await nextTick()
    expect(look(w)).toEqual(grey)
  })

  it('a field set from code with no pointer/key event → stays primary/solid', async () => {
    const { w, state } = await mountForm()
    state.name = 'Brugge'
    await nextTick()
    expect(look(w)).toEqual(green)
  })

  it('the form fills a value after mount → neutral/soft after the first pointerdown', async () => {
    const { w, state } = await mountForm()
    state.members = ['u1', 'u2']
    await nextTick()
    expect(look(w)).toEqual(green)
    touch(w)
    await nextTick()
    expect(look(w)).toEqual(grey)
  })

  it('create form → primary/solid without any change', async () => {
    const { w } = await mountForm({ action: 'create', state: { name: '' } })
    expect(look(w)).toEqual(green)
  })

  it('delete button → error colour, as today', async () => {
    const { w } = await mountForm({ action: 'delete' })
    expect(look(w).color).toBe('error')
    expect(look(w).variant).toBe('solid')
  })

  it('validation errors with a change → outline, as today', async () => {
    const { w, state } = await mountForm({ hasValidationErrors: true })
    expect(look(w)).toEqual({ color: 'primary', variant: 'outline', disabled: 'false' })
    state.name = ''
    await nextTick()
    expect(look(w)).toEqual({ color: 'primary', variant: 'outline', disabled: 'false' })
  })

  it('crouton:mutation update, same collection and id → neutral/soft again', async () => {
    const { w, state } = await mountForm()
    touch(w)
    state.name = 'Saved name'
    await nextTick()
    expect(look(w)).toEqual(green)
    handlers.forEach(fn => fn({ operation: 'update', collection: 'bookingsLocations', itemId: 'loc-1' }))
    await nextTick()
    expect(look(w)).toEqual(grey)
  })

  it.each([
    ['same collection, another id', { operation: 'update', collection: 'bookingsLocations', itemId: 'loc-2' }],
    ['another collection', { operation: 'update', collection: 'bookingsMembers', itemId: 'loc-1' }]
  ])('crouton:mutation for %s → stays primary/solid', async (_name, event) => {
    const { w, state } = await mountForm()
    touch(w)
    state.name = 'Other'
    await nextTick()
    handlers.forEach(fn => fn(event))
    await nextTick()
    expect(look(w)).toEqual(green)
  })

  it('no form state provided → primary/solid, as today', async () => {
    const { w } = await mountForm({ state: null })
    expect(look(w)).toEqual(green)
    expect(handlers).toHaveLength(0)
  })

  it.each([
    ['create', 'Gent', false],
    ['create', 'Changed', false],
    ['update', 'Gent', true],
    ['update', 'Changed', false],
    ['delete', 'Gent', false],
    ['delete', 'Changed', false]
  ] as const)('rule: %s with name %s → grey is %s, never disabled', async (action, name, expectGrey) => {
    const { w, state } = await mountForm({ action })
    state.name = name
    await nextTick()
    const l = look(w)
    expect(l.disabled).toBe('false')
    expect(l.color === 'neutral').toBe(expectGrey)
  })
})
