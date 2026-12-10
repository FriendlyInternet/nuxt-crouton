/**
 * /account page — redirect to the after-login page with the settings overlay open (#3241).
 *
 * Rule: opening /account (a bookmark, an email link) lands on the after-login
 * page with the account-settings overlay open on the section `?tab=` names
 * (no tab when absent — the overlay's default view, #3240). The URL is replaced, not pushed, and the page renders
 * nothing of its own. Mounts the real pages/account/index.vue and drives the
 * real useAccountSettingsModal; only Nuxt's router/overlay primitives are stubbed
 * (they need a running Nuxt app).
 *
 * Covers the ticket's "How to test" steps:
 *  1. /account                 → after-login page, overlay with no tab (default view)
 *  2. /account?tab=sessions    → after-login page, overlay on Sessions
 *  3. the old full page (its own body / back link to /admin) is gone
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { onMounted } from 'vue'
import { mount, flushPromises } from '@vue/test-utils'

vi.mock('../../app/components/Account/SettingsModal.vue', () => ({
  default: { name: 'AccountSettingsModalStub' }
}))

const calls: string[] = []
const overlayHandle = {
  open: vi.fn((props: { defaultTab?: string }) => { calls.push(`open:${props.defaultTab}`) }),
  close: vi.fn()
}
const route = { query: {} as Record<string, string> }
const navigateTo = vi.fn(async (to: string) => { calls.push(`navigate:${to}`) })
const definePageMeta = vi.fn()

vi.stubGlobal('onMounted', onMounted)
vi.stubGlobal('definePageMeta', definePageMeta)
vi.stubGlobal('useRoute', () => route)
vi.stubGlobal('navigateTo', navigateTo)
vi.stubGlobal('useAuthRedirects', () => ({ afterLogin: '/dashboard' }))
vi.stubGlobal('useOverlay', () => ({ create: () => overlayHandle }))

const { useAccountSettingsModal } = await import('../../app/composables/useAccountSettingsModal')
vi.stubGlobal('useAccountSettingsModal', useAccountSettingsModal)

const AccountPage = (await import('../../app/pages/account/index.vue')).default

async function visit(query: Record<string, string> = {}) {
  route.query = query
  const wrapper = mount(AccountPage)
  await flushPromises()
  return wrapper
}

describe('/account page redirect (#3241)', () => {
  beforeEach(() => {
    calls.length = 0
    vi.clearAllMocks()
  })

  it('keeps the auth middleware on the page', async () => {
    await visit()
    expect(definePageMeta).toHaveBeenCalledWith({ middleware: ['auth'] })
  })

  it('/account → replaces the URL with the after-login page, then opens the overlay with no tab (default view, #3240)', async () => {
    await visit()
    expect(navigateTo).toHaveBeenCalledWith('/dashboard', { replace: true })
    expect(overlayHandle.open).toHaveBeenCalledTimes(1)
    expect(overlayHandle.open.mock.calls[0][0].defaultTab).toBeUndefined()
    // Order matters: opening before navigating would show the overlay over /account.
    expect(calls).toEqual(['navigate:/dashboard', 'open:undefined'])
  })

  it('/account?tab=sessions → after-login page with the overlay on Sessions', async () => {
    await visit({ tab: 'sessions' })
    expect(navigateTo).toHaveBeenCalledWith('/dashboard', { replace: true })
    expect(calls).toEqual(['navigate:/dashboard', 'open:sessions'])
  })

  it('renders nothing of its own — no old settings body, no back link to /admin', async () => {
    const wrapper = await visit()
    expect(wrapper.html()).toBe('<div></div>')
    expect(wrapper.find('a[href="/admin"]').exists()).toBe(false)
  })
})
