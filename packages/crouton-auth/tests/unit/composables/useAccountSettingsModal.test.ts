/**
 * useAccountSettingsModal — the single account-settings overlay (#3239, T1)
 *
 * Rule: opening account settings never creates a second overlay. The composable
 * is called in every user pill's setup (also during the server render), so
 * calling it must do nothing; the overlay is created on the first open() and
 * reused, with a fresh openCount each time so the content restarts on the tab.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'

vi.mock('../../../app/components/Account/SettingsModal.vue', () => ({
  default: { name: 'AccountSettingsModalStub' }
}))

const handle = { open: vi.fn(), close: vi.fn() }
const create = vi.fn(() => handle)
const useOverlay = vi.fn(() => ({ create }))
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
    vi.stubGlobal('useOverlay', useOverlay)
    vi.stubGlobal('useState', useState)
  })

  it('creates nothing when called (safe during the server render) and keeps no useState', async () => {
    const { useAccountSettingsModal } = await load()
    const modal = useAccountSettingsModal()
    expect(useOverlay).not.toHaveBeenCalled()
    expect(create).not.toHaveBeenCalled()
    expect(useState).not.toHaveBeenCalled()
    expect(modal).not.toHaveProperty('isOpen')
    expect(Object.keys(modal).sort()).toEqual(['close', 'open'])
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
})
