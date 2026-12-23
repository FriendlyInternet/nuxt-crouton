/**
 * #5620 — losing the live connection never replaces the page editor.
 *
 * T1 useLiveCopy: before the first sync it follows `connected`; once synced, a disconnect
 * and reconnect keep the SAME object; a new room resets the latch.
 * T2 Reset to last save with unsaved text while offline changes nothing (decided before
 * `restoreSettings()`, no request); restoring a version is not offered offline.
 */
import { describe, it, expect, vi } from 'vitest'
import { nextTick, ref } from 'vue'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { useLiveCopy } from '../app/composables/useLiveCopy'
import { canRestorePage, throwAwayAction } from '../app/utils/live-copy'

function fakeSource() {
  return {
    connected: ref(false),
    synced: ref(false),
    connection: { id: 'conn' },
    getXmlFragment: vi.fn((loc: string) => `fragment-${loc}`),
    getContentJson: vi.fn((loc: string) => ({ type: 'doc', loc })),
    setContentJson: vi.fn(),
  }
}

describe('useLiveCopy (#5620) — T1', () => {
  it('no source or no room → undefined', () => {
    const room = ref<string | null>('pagesPages-1')
    expect(useLiveCopy(null, room, () => ({})).liveCopy.value).toBeUndefined()
    const source = fakeSource()
    source.connected.value = true
    const noRoom = ref<string | null>(null)
    expect(useLiveCopy(source, noRoom, () => ({})).liveCopy.value).toBeUndefined()
  })

  it('before the first sync it follows connected (undefined while disconnected)', async () => {
    const source = fakeSource()
    const { liveCopy, connected } = useLiveCopy(source, ref('pagesPages-1'), () => ({ name: 'A' }))
    expect(liveCopy.value).toBeUndefined()
    expect(connected.value).toBe(false)
    source.connected.value = true
    expect(liveCopy.value).toBeDefined()
    expect(connected.value).toBe(true)
    source.connected.value = false
    expect(liveCopy.value).toBeUndefined()
  })

  it('once synced, a disconnect then reconnect returns the same object', async () => {
    const source = fakeSource()
    const user = { name: 'A' }
    const { liveCopy, connected } = useLiveCopy(source, ref('pagesPages-1'), () => user)
    source.connected.value = true
    source.synced.value = true
    await nextTick()
    const first = liveCopy.value
    expect(first).toBeDefined()

    // onclose: connected false; onopen later resets synced to false until the first room message
    source.connected.value = false
    await nextTick()
    expect(connected.value).toBe(false)
    expect(liveCopy.value).toBe(first)
    source.connected.value = true
    source.synced.value = false
    await nextTick()
    expect(liveCopy.value).toBe(first)

    // the object passes calls through to the source
    first!.setContentJson('nl', { type: 'doc' }, true)
    expect(source.setContentJson).toHaveBeenCalledWith('nl', { type: 'doc' }, true)
    expect(first!.getXmlFragment('en')).toBe('fragment-en')
    expect(first!.connection).toBe(source.connection)
    expect(first!.user).toBe(user)
  })

  it('a new room id resets the latch', async () => {
    const source = fakeSource()
    const room = ref<string | null>('pagesPages-1')
    const { liveCopy } = useLiveCopy(source, room, () => ({}))
    source.connected.value = true
    source.synced.value = true
    await nextTick()
    const first = liveCopy.value
    source.synced.value = false
    source.connected.value = false
    await nextTick()
    expect(liveCopy.value).toBe(first)

    room.value = 'pagesPages-2'
    expect(liveCopy.value).toBeUndefined()
    source.connected.value = true
    expect(liveCopy.value).toBeDefined()
    expect(liveCopy.value).not.toBe(first)
  })
})

describe('Reset / restore while offline (#5620) — T2', () => {
  it('throwAwayAction', () => {
    expect(throwAwayAction({ contentUnsaved: true, hasLiveCopy: true, connected: false })).toBe('offline')
    expect(throwAwayAction({ contentUnsaved: true, hasLiveCopy: true, connected: true })).toBe('discard-live')
    expect(throwAwayAction({ contentUnsaved: false, hasLiveCopy: true, connected: false })).toBe('settings-only')
    expect(throwAwayAction({ contentUnsaved: true, hasLiveCopy: false, connected: false })).toBe('settings-only')
  })

  it('canRestorePage needs a connection', () => {
    const base = { isUpdate: true, hasLiveCopy: true, connected: true, showBlockEditor: true, canEdit: true }
    expect(canRestorePage(base)).toBe(true)
    expect(canRestorePage({ ...base, connected: false })).toBe(false)
    expect(canRestorePage({ ...base, hasLiveCopy: false })).toBe(false)
    expect(canRestorePage({ ...base, isUpdate: false })).toBe(false)
  })

  describe('Editor.vue wiring', () => {
    const src = readFileSync(resolve(__dirname, '../app/components/Workspace/Editor.vue'), 'utf8')
    const script = src.slice(src.indexOf('<script'), src.indexOf('</script>'))
    const BRACE_DELTA: Record<string, number> = { '{': 1, '}': -1 }
    function braceDelta(ch: string | undefined): number {
      return BRACE_DELTA[ch ?? ''] ?? 0
    }
    function fnBody(name: string): string {
      const at = script.search(new RegExp(`function ${name}\\s*\\(`))
      expect(at, `function ${name} in Editor.vue`).toBeGreaterThan(-1)
      const open = script.indexOf('{', script.indexOf(')', at))
      let depth = 0
      for (let i = open; i < script.length; i++) {
        depth += braceDelta(script[i])
        if (depth === 0) return script.slice(open + 1, i)
      }
      throw new Error('unbalanced braces')
    }

    it('confirmThrowAway decides before restoreSettings() and the offline branch returns before $fetch', () => {
      const body = fnBody('confirmThrowAway')
      const decide = body.indexOf('throwAwayAction(')
      const restore = body.indexOf('restoreSettings()')
      expect(decide).toBeGreaterThan(-1)
      expect(decide).toBeLessThan(restore)
      const offline = body.indexOf("=== 'offline'")
      expect(offline).toBeGreaterThan(decide)
      const offlineReturn = body.indexOf('return', offline)
      expect(offlineReturn).toBeLessThan(restore)
      expect(offlineReturn).toBeLessThan(body.indexOf('$fetch'))
      expect(body.slice(offline, offlineReturn)).toContain("t('pages.editor.resetToLastSaveFailed')")
    })

    it('collabForI18n comes from useLiveCopy and restore checks the connection', () => {
      expect(script).toMatch(/useLiveCopy\(collabLocalizedContent, collabRoomIdForContent/)
      expect(script).toMatch(/canRestorePage\(\{[\s\S]*?connected: liveConnected\.value/)
      expect(fnBody('confirmRestore')).toContain('!liveConnected.value')
    })
  })
})
