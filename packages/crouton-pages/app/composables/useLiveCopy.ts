/**
 * The live copy the page editor hands to its i18n input (#5620).
 *
 * Before the live copy has loaded for this page it follows the connection, as before:
 * there while connected, gone while not. Once `synced` has been true once for this room,
 * it stays attached whatever `connected` says — the Y.Doc survives a disconnect, so the
 * editor keeps its text, typing goes on, and the reconnect merges it. A reconnect resets
 * `synced` to false, which is why a latch remembers "loaded once". A new room resets it.
 *
 * The same object is returned for a room, so watchers on it do not re-fire.
 * Contract: `test/live-copy.test.ts`.
 */
import { computed, ref, watch, type ComputedRef, type Ref } from 'vue'

export interface LiveCopySource {
  connected?: Ref<boolean>
  synced?: Ref<boolean>
  connection?: unknown
  getXmlFragment: (locale: string) => any
  getContentJson: (locale: string) => any
  setContentJson: (locale: string, content: unknown, force?: boolean) => void
}

export interface LiveCopy {
  getXmlFragment: (locale: string) => any
  getContentJson: (locale: string) => any
  setContentJson: (locale: string, content: unknown, force?: boolean) => void
  connection: unknown
  user: unknown
}

export function useLiveCopy(
  source: LiveCopySource | null | undefined,
  roomId: Ref<string | null>,
  getUser: () => unknown,
): { liveCopy: ComputedRef<LiveCopy | undefined>, connected: ComputedRef<boolean> } {
  const connected = computed(() => !!source?.connected?.value)
  const loaded = ref(false)
  let built: { room: string, copy: LiveCopy } | null = null

  // `sync`: a read right after the room changes must already see the reset latch
  watch(roomId, () => {
    loaded.value = false
    built = null
  }, { flush: 'sync' })
  watch(
    () => !!source?.synced?.value,
    (synced) => {
      if (synced) loaded.value = true
    },
    { immediate: true },
  )

  const liveCopy = computed<LiveCopy | undefined>(() => {
    const room = roomId.value
    if (!source || !room) return undefined
    if (!loaded.value && !connected.value) return undefined
    if (built?.room !== room) {
      built = {
        room,
        copy: {
          getXmlFragment: (locale: string) => source.getXmlFragment(locale),
          getContentJson: (locale: string) => source.getContentJson(locale),
          setContentJson: (locale: string, content: unknown, force?: boolean) => source.setContentJson(locale, content, force),
          connection: source.connection,
          user: getUser(),
        },
      }
    }
    return built.copy
  })

  return { liveCopy, connected }
}
