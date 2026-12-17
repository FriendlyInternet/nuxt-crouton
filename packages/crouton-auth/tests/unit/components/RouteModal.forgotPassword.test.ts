/**
 * Auth/RouteModal.vue › forgot password (#5434).
 *
 * Rules:
 *  - a malformed address (`kdm@maartenlauwaert`, no TLD) is refused in the
 *    form with "Invalid email address" and never sent;
 *  - every well-formed address gets the same "if an account exists…" screen
 *    and toast, whether the request succeeds or throws — so the screen never
 *    reveals whether an account exists.
 *
 * Mounts the real RouteModal.vue; `useT` resolves real en strings (setup.ts).
 * The UAuthForm stub mirrors Nuxt UI: it runs the `validate` prop before
 * emitting `submit`, and shows the returned errors under the field.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { ref, computed, watch, nextTick, useTemplateRef, defineComponent, h } from 'vue'
import { mount } from '@vue/test-utils'

const forgotPassword = vi.fn()
const notify = { success: vi.fn(), error: vi.fn() }

vi.stubGlobal('ref', ref)
vi.stubGlobal('computed', computed)
vi.stubGlobal('watch', watch)
vi.stubGlobal('useTemplateRef', useTemplateRef)
vi.stubGlobal('useNotify', () => notify)
vi.stubGlobal('useAuthModal', () => ({
  state: ref({ open: true, mode: 'forgot-password', dismissible: false, redirectTo: '/' }),
  setMode: vi.fn(),
  close: vi.fn()
}))
vi.stubGlobal('useAuthConfig', () => ({}))
vi.stubGlobal('useRouter', () => ({ resolve: (p: string) => ({ fullPath: p }) }))
vi.stubGlobal('navigateTo', vi.fn())
vi.stubGlobal('siteHomePath', () => '/')
vi.stubGlobal('useAuth', () => ({
  login: vi.fn(),
  register: vi.fn(),
  loginWithOAuth: vi.fn(),
  loginWithMagicLink: vi.fn(),
  hasPassword: ref(true),
  hasOAuth: ref(false),
  hasMagicLink: ref(false),
  oauthProviders: ref([])
}))
vi.stubGlobal('usePasswordReset', () => ({ forgotPassword }))
vi.stubGlobal('usePasskeys', () => ({
  hasPasskeys: ref(false),
  loginWithPasskey: vi.fn(),
  isWebAuthnSupported: ref(false)
}))
vi.stubGlobal('useTeam', () => ({ refreshTeams: vi.fn(async () => {}) }))

const RouteModal = (await import('../../../app/components/Auth/RouteModal.vue')).default

// Validate-before-submit, like Nuxt UI's UForm under UAuthForm
const UAuthForm = defineComponent({
  props: ['fields', 'submit', 'validate', 'disabled', 'title', 'icon'],
  emits: ['submit'],
  data: () => ({ email: '', errors: [] as { name: string, message: string }[] }),
  methods: {
    go() {
      const errors = typeof this.validate === 'function' ? this.validate({ email: this.email }) : []
      this.errors = errors ?? []
      if (!this.errors.length) this.$emit('submit', { data: { email: this.email } })
    }
  },
  render() {
    return h('form', [
      ...this.errors.map(e => h('p', { class: 'field-error' }, e.message)),
      h('button', { type: 'button', class: 'send', onClick: () => this.go() })
    ])
  }
})

const stubs = {
  UModal: { template: '<div><slot name="content" /><slot name="body" /></div>' },
  UAuthForm,
  UButton: { template: '<button type="button"><slot /></button>' },
  UIcon: true,
  UAlert: true,
  ULink: { template: '<a><slot /></a>' },
  Transition: false
}

async function submit(email: string) {
  const w = mount(RouteModal as any, { global: { stubs } })
  const form = w.findComponent(UAuthForm)
  ;(form.vm as any).email = email
  // Native click: test-utils' trigger() can't build events in this jsdom setup
  ;(w.find('button.send').element as HTMLElement).click()
  await nextTick()
  await nextTick()
  await new Promise(r => setTimeout(r, 0))
  await nextTick()
  return w
}

const SENT_TO = 'If an account exists for this address, we\'ve sent a reset link to'

beforeEach(() => {
  forgotPassword.mockReset()
  notify.success.mockReset()
  notify.error.mockReset()
})

describe('Auth/RouteModal.vue forgot password (#5434)', () => {
  // covers: T1
  it('a malformed address shows "Invalid email address" and is not sent', async () => {
    forgotPassword.mockResolvedValue(undefined)
    const w = await submit('kdm@maartenlauwaert')
    expect(w.find('.field-error').text()).toBe('Invalid email address')
    expect(forgotPassword).not.toHaveBeenCalled()
    expect(notify.success).not.toHaveBeenCalled()
    expect(w.text()).not.toContain('Check your inbox')
  })

  // covers: T2
  it('a well-formed address is sent and shows the "if an account exists" screen', async () => {
    forgotPassword.mockResolvedValue(undefined)
    const w = await submit('nobody@friendlyinter.net')
    expect(forgotPassword).toHaveBeenCalledTimes(1)
    expect(forgotPassword).toHaveBeenCalledWith('nobody@friendlyinter.net')
    expect(w.text()).toContain('Check your inbox')
    expect(w.text()).toContain(SENT_TO)
    expect(w.text()).toContain('nobody@friendlyinter.net')
  })

  // covers: T3
  it('a failed request looks exactly like a successful one', async () => {
    forgotPassword.mockResolvedValue(undefined)
    const ok = await submit('nobody@friendlyinter.net')
    const okText = ok.text()
    const okToast = notify.success.mock.calls[0]

    notify.success.mockReset()
    forgotPassword.mockReset()
    forgotPassword.mockRejectedValue(new Error('[body.email] Invalid email address'))
    const failed = await submit('nobody@friendlyinter.net')

    expect(forgotPassword).toHaveBeenCalledWith('nobody@friendlyinter.net')
    expect(failed.text()).toBe(okText)
    expect(notify.success.mock.calls[0]).toEqual(okToast)
    expect(okToast).toEqual(['Email sent', { description: 'If an account exists with this email, you will receive a reset link.' }])
  })
})
