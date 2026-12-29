/**
 * Auth/RouteModal.vue › a request that gets no answer (#5941).
 *
 * Rule: an auth request that gets no answer always ends in a visible message.
 *  - login: the spinner stops, the red alert says the site did not answer, the
 *    same form stays mounted with e-mail + password filled, and a retry works;
 *  - forgot password: a timeout shows that message instead of "check your inbox".
 *
 * Mounts the real RouteModal.vue; `useT` resolves real en strings (setup.ts).
 * Stubs follow RouteModal.forgotPassword.test.ts, except UAuthForm also renders
 * its `validation` slot (where the alert lives) and the mode comes from a ref.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { ref, computed, watch, nextTick, useTemplateRef, defineComponent, h } from 'vue'
import { mount } from '@vue/test-utils'

const login = vi.fn()
const forgotPassword = vi.fn()
const notify = { success: vi.fn(), error: vi.fn() }
const mode = ref<'login' | 'forgot-password'>('login')

vi.stubGlobal('ref', ref)
vi.stubGlobal('computed', computed)
vi.stubGlobal('watch', watch)
vi.stubGlobal('useTemplateRef', useTemplateRef)
vi.stubGlobal('useNotify', () => notify)
vi.stubGlobal('useAuthModal', () => ({
  state: ref({ open: true, mode: mode.value, dismissible: false, redirectTo: '/' }),
  setMode: vi.fn(),
  close: vi.fn()
}))
vi.stubGlobal('useAuthConfig', () => ({}))
vi.stubGlobal('useRouter', () => ({ resolve: (p: string) => ({ fullPath: p }) }))
vi.stubGlobal('navigateTo', vi.fn())
vi.stubGlobal('siteHomePath', () => '/')
vi.stubGlobal('useAuth', () => ({
  login,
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
// Auto-imported utils the login view uses — the real ones
const { isMagicLinkMode } = await import('../../../app/utils/loginMode')
const { applyLoginPrefill } = await import('../../../app/utils/loginPrefill')
vi.stubGlobal('isMagicLinkMode', isMagicLinkMode)
vi.stubGlobal('applyLoginPrefill', applyLoginPrefill)

const RouteModal = (await import('../../../app/components/Auth/RouteModal.vue')).default

const TIMEOUT_TEXT = 'The site did not answer. Check your connection and try again.'
// What a browser's aborted fetch rejects with: a DOMException named AbortError,
// which in browsers IS `instanceof Error` (WebIDL). jsdom's DOMException is not
// linked to this realm's Error, so build the browser shape explicitly: an Error
// named AbortError with Chromium's text.
const abort = () => Object.assign(new Error('signal is aborted without reason'), { name: 'AbortError' })

// Validate-before-submit like Nuxt UI's UForm, plus the `validation` slot.
const UAuthForm = defineComponent({
  props: ['fields', 'submit', 'validate', 'disabled', 'title', 'icon'],
  emits: ['submit'],
  data: () => ({ email: '', password: '', errors: [] as { name: string, message: string }[] }),
  methods: {
    go() {
      const data = { email: this.email, password: this.password }
      const errors = typeof this.validate === 'function' ? this.validate(data) : []
      this.errors = errors ?? []
      if (!this.errors.length) this.$emit('submit', { data })
    }
  },
  render() {
    return h('form', [
      this.$slots.validation?.(),
      ...this.errors.map(e => h('p', { class: 'field-error' }, e.message)),
      h('button', { 'type': 'button', 'class': 'send', 'data-loading': String(!!this.submit?.loading), 'onClick': () => this.go() })
    ])
  }
})

const UAlert = defineComponent({
  props: ['title', 'color', 'icon'],
  render() {
    return h('div', { class: 'u-alert', title: this.title }, this.title)
  }
})

const stubs = {
  UModal: { template: '<div><slot name="content" /><slot name="body" /></div>' },
  UAuthForm,
  UButton: { template: '<button type="button"><slot /></button>' },
  UIcon: true,
  UAlert,
  ULink: { template: '<a><slot /></a>' },
  UCheckbox: true,
  UInput: true,
  USeparator: true,
  Transition: false
}

async function flush() {
  await nextTick()
  await nextTick()
  await new Promise(r => setTimeout(r, 0))
  await nextTick()
}

async function click(w: ReturnType<typeof mount>) {
  // Native click: test-utils' trigger() can't build events in this jsdom setup
  ;(w.find('button.send').element as HTMLElement).click()
  await flush()
}

beforeEach(() => {
  login.mockReset()
  forgotPassword.mockReset()
  notify.success.mockReset()
  notify.error.mockReset()
})

describe('Auth/RouteModal.vue request with no answer (#5941)', () => {
  // covers: T3
  it('login: spinner stops, the timeout message shows, fields stay filled, retry works', async () => {
    mode.value = 'login'
    login.mockRejectedValue(abort())
    const w = mount(RouteModal as any, { global: { stubs } })
    const form = w.findComponent(UAuthForm)
    ;(form.vm as any).email = 'me@friendlyinter.net'
    ;(form.vm as any).password = 'secret123'

    await click(w)

    expect(login).toHaveBeenCalledTimes(1)
    expect(w.find('button.send').attributes('data-loading')).toBe('false')
    expect(w.find('.u-alert').attributes('title')).toBe(TIMEOUT_TEXT)
    expect(w.text()).not.toContain('signal is aborted')
    expect(notify.error).toHaveBeenCalledWith('Error', { description: TIMEOUT_TEXT })

    const sameForm = w.findComponent(UAuthForm)
    expect(sameForm.vm).toBe(form.vm)
    expect((sameForm.vm as any).email).toBe('me@friendlyinter.net')
    expect((sameForm.vm as any).password).toBe('secret123')

    await click(w)
    expect(login).toHaveBeenCalledTimes(2)
  })

  // covers: T3
  it('forgot password: a timeout shows the message, not "check your inbox"', async () => {
    mode.value = 'forgot-password'
    forgotPassword.mockRejectedValue(abort())
    const w = mount(RouteModal as any, { global: { stubs } })
    ;(w.findComponent(UAuthForm).vm as any).email = 'nobody@friendlyinter.net'

    await click(w)

    expect(forgotPassword).toHaveBeenCalledWith('nobody@friendlyinter.net')
    expect(w.find('.u-alert').exists()).toBe(true)
    expect(w.find('.u-alert').attributes('title')).toBe(TIMEOUT_TEXT)
    expect(w.text()).not.toContain('Check your inbox')
    expect(notify.success).not.toHaveBeenCalled()
    expect(w.find('button.send').attributes('data-loading')).toBe('false')
  })

  // covers: T3 — a retry that works clears the old message
  it('forgot password: a retry that works clears the timeout message', async () => {
    mode.value = 'forgot-password'
    forgotPassword.mockRejectedValueOnce(abort()).mockResolvedValueOnce(undefined)
    const w = mount(RouteModal as any, { global: { stubs } })
    ;(w.findComponent(UAuthForm).vm as any).email = 'nobody@friendlyinter.net'

    await click(w)
    expect(w.find('.u-alert').exists()).toBe(true)

    await click(w)
    expect(w.find('.u-alert').exists()).toBe(false)
    expect(w.text()).toContain('Check your inbox')
  })
})
