/**
 * Account › Settings sections list (#3240).
 *
 * Rule: no section label is clipped and the same sections appear as before.
 * Stacked (phone): the list OR one open section. Not stacked (desktop): the
 * list beside the open section. The component carries no heading of its own —
 * the overlay header is the only title. Mounts the real Account/Settings.vue
 * with the real useAccountSettingsSections.
 */
import { describe, it, expect, vi } from 'vitest'
import { ref, computed, watch, nextTick } from 'vue'
import { mount } from '@vue/test-utils'

vi.stubGlobal('ref', ref)
vi.stubGlobal('computed', computed)
vi.stubGlobal('watch', watch)
vi.stubGlobal('useT', () => ({ t: (k: string) => k }))
// kassa's sign-in flags: password on, OAuth/passkeys/2FA off
vi.stubGlobal('useAuth', () => ({
  hasPassword: ref(true),
  hasOAuth: ref(false),
  hasPasskeys: ref(false),
  has2FA: ref(false)
}))

const { useAccountSettingsSections } = await import('../../../app/composables/useAccountSettingsSections')
vi.stubGlobal('useAccountSettingsSections', useAccountSettingsSections)

const Settings = (await import('../../../app/components/Account/Settings.vue')).default

const LABELS = ['account.profile', 'auth.password', 'account.sessions.title', 'account.dangerZone']

const stubs = {
  UButton: {
    props: ['label', 'ariaLabel'],
    emits: ['click'],
    template: '<button class="section-item" :aria-label="ariaLabel" @click="$emit(\'click\')"><slot />{{ label }}</button>'
  },
  USeparator: true
}

// The section forms, registered under their auto-import names
const components = {
  AccountProfileForm: { template: '<div class="form-profile" />' },
  AccountPasswordForm: { template: '<div class="form-password" />' },
  AccountTwoFactorSetup: { template: '<div />' },
  AccountPasskeyManager: { template: '<div />' },
  AccountSessions: { template: '<div class="form-sessions" />' },
  AccountLinkedAccounts: { template: '<div />' },
  AccountDeleteAccount: { template: '<div class="form-danger" />' }
}

function mountSettings(props: Record<string, unknown> = {}) {
  return mount(Settings as any, { props, global: { stubs, components } })
}

describe('Account/Settings.vue (#3240)', () => {
  // covers: T1
  it('stacked with no defaultTab: every section label in full, no section content, no heading', () => {
    const w = mountSettings({ stacked: true })
    expect(w.findAll('.section-item').map(b => b.text())).toEqual(LABELS)
    expect(w.find('.form-profile').exists()).toBe(false)
    expect(w.find('.form-password').exists()).toBe(false)
    expect(w.find('h2').exists()).toBe(false)
    expect(w.text()).not.toContain('account.settings')
    expect(w.text()).not.toContain('account.settingsDescription')
  })

  // covers: T2
  it('stacked with section = profile: only the profile content, no list', () => {
    const w = mountSettings({ stacked: true, section: 'profile' })
    expect(w.find('.form-profile').exists()).toBe(true)
    expect(w.find('nav').exists()).toBe(false)
    expect(w.findAll('.section-item')).toHaveLength(0)
  })

  // covers: T2
  it('not stacked with no defaultTab: the list and the profile content both rendered', () => {
    const w = mountSettings()
    expect(w.findAll('.section-item').map(b => b.text())).toEqual(LABELS)
    expect(w.find('.form-profile').exists()).toBe(true)
    expect(w.find('h2').exists()).toBe(false)
  })

  // covers: T2
  it('stacked: tapping a section opens it and emits update:section', async () => {
    const w = mountSettings({ stacked: true })
    ;(w.findAll('.section-item')[2]!.element as HTMLElement).click()
    await nextTick()
    expect(w.emitted('update:section')?.[0]).toEqual(['sessions'])
    expect(w.find('.form-sessions').exists()).toBe(true)
    expect(w.find('nav').exists()).toBe(false)
  })
})
