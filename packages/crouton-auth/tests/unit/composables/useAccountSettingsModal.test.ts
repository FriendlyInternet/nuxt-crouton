/**
 * useAccountSettingsModal — the single account-settings overlay (#3239, T1)
 *
 * Rule: opening account settings never creates a second overlay. The composable
 * is called in every user pill's setup (also during the server render), so
 * calling it must do nothing; the overlay is created on the first open() and
 * reused, with a fresh openCount each time so the content restarts on the tab.
 * isOpen follows the overlay's own open state, so the user pill can step under
 * the sheet (#5077, T2).
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { ref } from 'vue'

vi.mock('../../../app/components/Account/SettingsModal.vue', () => ({
  default: { name: 'AccountSettingsModalStub' }
}))

const overlayId = Symbol('account-settings')
const handle = { id: overlayId, open: vi.fn(), close: vi.fn() }
const create = vi.fn(() => handle)
// The overlay's own open state — reactive, like Nuxt UI's useOverlay().isOpen(id)
const overlayOpen = ref(false)
const isOpenFn = vi.fn((id: symbol) => id === overlayId && overlayOpen.value)
const useOverlay = vi.fn(() => ({ create, isOpen: isOpenFn }))
const useState = vi.fn()

async function load() {
  vi.resetModules()
  const mod = await import('../../../app/composables/useAccountSettingsModal')
  const SettingsModal = (await import('../../../app/components/Account/SettingsModal.vue')).default
  return { useAccountSettingsModal: mod.useAccountSettingsModal, SettingsModal }
}

describe('useAccountSettingsModal (T1)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    overlayOpen.value = false
    vi.stubGlobal('useOverlay', useOverlay)
    vi.stubGlobal('useState', useState)
  })

  it('creates nothing when called (safe during the server render) and keeps no useState', async () => {
    const { useAccountSettingsModal } = await load()
    const modal = useAccountSettingsModal()
    expect(useOverlay).not.toHaveBeenCalled()
    expect(create).not.toHaveBeenCalled()
    expect(useState).not.toHaveBeenCalled()
    expect(Object.keys(modal).sort()).toEqual(['close', 'isOpen', 'open'])
  })

  it('first open creates exactly one SettingsModal overlay and opens it on the tab', async () => {
    const { useAccountSettingsModal, SettingsModal } = await load()
    useAccountSettingsModal().open('sessions')
    expect(create).toHaveBeenCalledTimes(1)
    expect(create).toHaveBeenCalledWith(SettingsModal)
    expect(handle.open).toHaveBeenCalledWith({ defaultTab: 'sessions', openCount: 1 })
  })

  // covers: T5
  it('later opens — from any caller — reuse the same overlay with a new openCount; open() with no tab leaves defaultTab undefined (#3240)', async () => {
    const { useAccountSettingsModal } = await load()
    useAccountSettingsModal().open('sessions')
    expect(handle.open).toHaveBeenLastCalledWith({ defaultTab: 'sessions', openCount: 1 })
    useAccountSettingsModal().open()
    expect(create).toHaveBeenCalledTimes(1)
    expect(handle.open).toHaveBeenLastCalledWith({ defaultTab: undefined, openCount: 2 })
  })

  it('close() closes that overlay, and is a no-op before any open', async () => {
    const { useAccountSettingsModal } = await load()
    const modal = useAccountSettingsModal()
    modal.close()
    expect(handle.close).not.toHaveBeenCalled()
    modal.open('profile')
    modal.close()
    expect(handle.close).toHaveBeenCalledTimes(1)
  })

  // covers: T2
  it('isOpen is false before any open without calling useOverlay, true after open(), false once the overlay closes (#5077)', async () => {
    const { useAccountSettingsModal } = await load()
    const modal = useAccountSettingsModal()
    expect(modal.isOpen.value).toBe(false)
    expect(useOverlay).not.toHaveBeenCalled()
    modal.open()
    overlayOpen.value = true // what handle.open does to the real overlay
    expect(modal.isOpen.value).toBe(true)
    expect(isOpenFn).toHaveBeenCalledWith(overlayId)
    overlayOpen.value = false // swipe/Escape: v-model:open sets the overlay's isOpen false
    expect(modal.isOpen.value).toBe(false)
  })
})
