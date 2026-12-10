/**
 * Account › Settings overlay title + section reset (#3240).
 *
 * Rule: the sheet has exactly one title (its header). On a phone with a
 * section open it reads "‹ <section>", and ‹ goes back to the list. The
 * drawer stays mounted after closing, so every reopen with no tab starts on
 * the list again. Mounts the real Account/SettingsModal.vue.
 */
import { describe, it, expect, vi } from 'vitest'
import { ref, computed, watch, nextTick } from 'vue'
import { mount } from '@vue/test-utils'

const isDesktop = ref(false)

vi.stubGlobal('ref', ref)
vi.stubGlobal('computed', computed)
vi.stubGlobal('watch', watch)
vi.stubGlobal('useT', () => ({ t: (k: string) => k }))
vi.stubGlobal('useMediaQuery', () => isDesktop)
vi.stubGlobal('useAuth', () => ({
  hasPassword: ref(true),
  hasOAuth: ref(false),
  hasPasskeys: ref(false),
  has2FA: ref(false)
}))

const { useAccountSettingsSections } = await import('../../../app/composables/useAccountSettingsSections')
vi.stubGlobal('useAccountSettingsSections', useAccountSettingsSections)

const SettingsModal = (await import('../../../app/components/Account/SettingsModal.vue')).default

const Overlay = {
  template: '<section><header class="title"><slot name="title" /></header><slot name="body" /></section>'
}

// Exposes the bound section and lets the test pick one
const AccountSettings = {
  props: ['section', 'defaultTab', 'stacked'],
  emits: ['update:section'],
  template: '<div class="settings" :data-section="String(section)"><button class="pick" @click="$emit(\'update:section\', \'sessions\')" /></div>'
}

const stubs = {
  UModal: Overlay,
  UDrawer: Overlay,
  UButton: {
    props: ['ariaLabel'],
    emits: ['click'],
    template: '<button class="back" :aria-label="ariaLabel" @click="$emit(\'click\')" />'
  },
  AccountSettings
}

// Native click: test-utils' trigger() can't build events in this jsdom setup
async function click(el: { element: Element }) {
  ;(el.element as HTMLElement).click()
  await nextTick()
}

function mountModal(props: Record<string, unknown> = {}) {
  return mount(SettingsModal as any, { props: { openCount: 1, ...props }, global: { stubs } })
}

describe('Account/SettingsModal.vue on a phone (#3240)', () => {
  // covers: T3
  it('no section open: the title is the overlay title; a section open: "‹ <label>"; ‹ goes back to the list', async () => {
    isDesktop.value = false
    const w = mountModal()
    expect(w.find('.title').text()).toBe('navigation.accountSettings')
    expect(w.find('.settings').attributes('data-section')).toBe('null')

    await click(w.find('.pick'))
    expect(w.find('.settings').attributes('data-section')).toBe('sessions')
    const title = w.find('.title')
    expect(title.text()).toBe('account.sessions.title')
    const back = title.find('button.back')
    expect(back.exists()).toBe(true)
    expect(back.attributes('aria-label')).toBe('common.back')

    await click(back)
    expect(w.find('.settings').attributes('data-section')).toBe('null')
    expect(w.find('.title').text()).toBe('navigation.accountSettings')
    expect(w.find('button.back').exists()).toBe(false)
  })

  // covers: T4
  it('open, pick a section, close, reopen with no tab: back on the list', async () => {
    isDesktop.value = false
    const w = mountModal({ openCount: 1 })
    await click(w.find('.pick'))
    expect(w.find('.settings').attributes('data-section')).toBe('sessions')

    await w.setProps({ openCount: 2, defaultTab: undefined })
    await nextTick()
    expect(w.find('.settings').attributes('data-section')).toBe('null')
  })

  // covers: T4
  it('reopen with a tab opens that section', async () => {
    isDesktop.value = false
    const w = mountModal({ openCount: 1 })
    await w.setProps({ openCount: 2, defaultTab: 'password' })
    await nextTick()
    expect(w.find('.settings').attributes('data-section')).toBe('password')
    expect(w.find('.title').text()).toBe('auth.password')
  })

  it('desktop: one title, never the back button', async () => {
    isDesktop.value = true
    const w = mountModal()
    await click(w.find('.pick'))
    expect(w.find('.title').text()).toBe('navigation.accountSettings')
    expect(w.find('button.back').exists()).toBe(false)
  })
})
