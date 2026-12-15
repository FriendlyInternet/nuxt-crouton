/**
 * CroutonFormActionButton — the save button reads the translated title (#4768).
 *
 * Real `useCollectionFormLabel` + real `useFormatCollections`; `useT` is a locale-map stub
 * (the Nuxt i18n runtime is not booted here). `UButton`/`UIcon` are slot-rendering stubs.
 */
import { describe, it, expect } from 'vitest'
import { defineComponent, h } from 'vue'
import { mount } from '@vue/test-utils'
import { useFormatCollections } from '../../app/composables/useFormatCollections'
import { useCollectionFormLabel } from '../../app/composables/useCollectionFormLabel'
import FormActionButton from '../../app/components/FormActionButton.vue'

const fr: Record<string, string> = {
  'form.titles.update': 'Modifier {collection}',
  'bookings.collections.locations.singular': 'emplacement'
}

type Opts = string | Record<string, any> | undefined
const missing = (key: string, opts: Opts) => typeof opts === 'string' ? opts : `[${key}]`
const interpolate = (msg: string, opts: Opts) =>
  msg.replace(/\{(\w+)\}/g, (_, k) => String((opts as Record<string, any>)?.[k] ?? `{${k}}`))

function t(key: string, opts?: Opts): string {
  const msg = fr[key]
  return msg === undefined ? missing(key, opts) : interpolate(msg, opts)
}

Object.assign(globalThis, {
  useAppConfig: () => ({
    croutonCollections: {
      bookingsLocations: { layer: 'bookings', labelSingular: 'bookings.collections.locations.singular' }
    }
  }),
  useFormatCollections,
  useCollectionFormLabel,
  useT: () => ({ t })
})

const UButton = defineComponent({ setup: (_, { slots }) => () => h('button', slots.default?.()) })
const UIcon = defineComponent({ setup: () => () => h('i') })

describe('CroutonFormActionButton', () => {
  it('T5: fr update on bookingsLocations → "Modifier emplacement", not the raw action', () => {
    const wrapper = mount(FormActionButton, {
      props: { action: 'update', collection: 'bookingsLocations', loading: 'notLoading' },
      global: { stubs: { UButton, UIcon } }
    })
    const text = wrapper.text()
    expect(text).toBe('Modifier emplacement')
    expect(text).not.toMatch(/\bupdate\b/)
    expect(text).not.toContain('Location')
  })
})
