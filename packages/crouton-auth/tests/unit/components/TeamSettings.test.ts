/**
 * Team/Settings.vue — `hideHeader` + exposed save/reset/hasChanges/canSave (#4961).
 *
 * Rule: with `hideHeader` the page draws its own CroutonPageHeader with
 * Resetten + Opslaan, so the component drops its title and those two buttons
 * but keeps the description and the delete button. Opslaan (`canSave`) is
 * greyed until a field changes and greyed again right after a successful save
 * — from a local baseline, so it does not depend on the auth store reloading
 * the active team, and a `null` logo from the server counts as "no logo".
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { ref, computed, reactive, watch, h, defineComponent } from 'vue'
import { mount, flushPromises } from '@vue/test-utils'

const currentTeam = ref<any>({ name: 'Acme', slug: 'acme', logo: '' })
const updateTeam = vi.fn(async () => ({ name: 'Acme 2', slug: 'acme', logo: null }))
const notify = { success: vi.fn(), error: vi.fn() }

vi.stubGlobal('ref', ref)
vi.stubGlobal('computed', computed)
vi.stubGlobal('reactive', reactive)
vi.stubGlobal('watch', watch)
vi.stubGlobal('useT', () => ({ t: (k: string) => k }))
vi.stubGlobal('useTeam', () => ({ currentTeam, updateTeam, isOwner: ref(true) }))
vi.stubGlobal('useCan', () => ref(true))
vi.stubGlobal('useNotify', () => notify)

const Settings = (await import('../../../app/components/Team/Settings.vue')).default

// Submits like Nuxt UI's UForm: validate first, emit submit only when valid
const UForm = defineComponent({
  props: ['validate', 'state'],
  emits: ['submit'],
  setup(props, { slots, emit, expose }) {
    expose({
      submit: async () => {
        const errors = props.validate ? props.validate(props.state) : []
        if (!errors.length) emit('submit', { data: props.state })
      }
    })
    return () => h('form', slots.default?.())
  }
})

const UInput = {
  props: ['modelValue'],
  emits: ['update:modelValue'],
  template: '<input :value="modelValue" @input="$emit(\'update:modelValue\', $event.target.value)">'
}

const stubs = {
  UForm,
  UInput,
  UFormField: { template: '<div><slot /></div>' },
  UButton: { template: '<button><slot /></button>' },
  UAvatar: true,
  UIcon: true,
  UAlert: true,
  CroutonImageUpload: true
}

// tests/setup.ts swaps `window` for a plain object, so DOM events can't be
// dispatched — type into the name input through its v-model instead
async function typeName(w: ReturnType<typeof mountSettings>, value: string) {
  w.findAllComponents(UInput)[0]!.vm.$emit('update:modelValue', value)
  await flushPromises()
}

function mountSettings(props: Record<string, unknown> = {}) {
  return mount(Settings as any, { props, global: { stubs, mocks: { $t: (k: string) => k } } })
}

beforeEach(() => {
  currentTeam.value = { name: 'Acme', slug: 'acme', logo: '' }
  updateTeam.mockClear()
  notify.success.mockClear()
  notify.error.mockClear()
})

describe('Team/Settings.vue (#4961)', () => {
  // covers: T2
  it('with hideHeader: no title h3, no Resetten/opslaan, the description and delete stay', () => {
    const w = mountSettings({ hideHeader: true })
    expect(w.find('h3').exists()).toBe(false)
    expect(w.text()).toContain('teams.teamSettingsDescription')
    expect(w.text()).not.toContain('common.reset')
    expect(w.text()).not.toContain('common.saveChanges')
    expect(w.text()).toContain('teams.deleteTeam')
  })

  // covers: T2
  it('without hideHeader: the title and both buttons render as before', () => {
    const w = mountSettings()
    expect(w.find('h3').text()).toBe('teams.teamSettings')
    expect(w.text()).toContain('common.reset')
    expect(w.text()).toContain('common.saveChanges')
    expect(w.text()).toContain('teams.deleteTeam')
  })

  // covers: T2
  it('hasChanges/canSave are false at mount, true after a name edit, false after reset()', async () => {
    const w = mountSettings({ hideHeader: true })
    const vm = w.vm as any
    expect(vm.hasChanges).toBe(false)
    expect(vm.canSave).toBe(false)

    await typeName(w, 'Acme 2')
    expect(vm.hasChanges).toBe(true)
    expect(vm.canSave).toBe(true)

    vm.reset()
    await flushPromises()
    expect(vm.hasChanges).toBe(false)
    expect(vm.canSave).toBe(false)
    expect((w.findAll('input')[0]!.element as HTMLInputElement).value).toBe('Acme')
  })

  // covers: T2
  it('save() saves once, shows one message, and greys out again without the store reloading', async () => {
    const w = mountSettings({ hideHeader: true })
    const vm = w.vm as any
    await typeName(w, 'Acme 2')

    await vm.save()
    await flushPromises()

    expect(updateTeam).toHaveBeenCalledTimes(1)
    expect(updateTeam).toHaveBeenCalledWith({ name: 'Acme 2', slug: 'acme', logo: undefined })
    expect(notify.success).toHaveBeenCalledTimes(1)
    // currentTeam is untouched and the returned logo is null
    expect(currentTeam.value.name).toBe('Acme')
    expect(vm.hasChanges).toBe(false)
    expect(vm.canSave).toBe(false)
    expect((w.findAll('input')[0]!.element as HTMLInputElement).value).toBe('Acme 2')
  })

  // covers: T2
  it('a cleared name does not save', async () => {
    const w = mountSettings({ hideHeader: true })
    await typeName(w, '')
    await (w.vm as any).save()
    await flushPromises()
    expect(updateTeam).not.toHaveBeenCalled()
  })
})
