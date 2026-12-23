import * as Y from 'yjs'
import { ref, computed, toRaw, type Ref, type ComputedRef } from 'vue'
import { tryOnMounted, tryOnUnmounted } from '@vueuse/core'
import { useCollabTeamId } from './useCollabTeamId'
import { isCollabEnabled } from './collabGate'
import type { CollabConnectionState, CollabRoomMessage, CollabAwarenessState } from '../types/collab'
import { createCollabAwareness, type CollabAwarenessAdapter } from '../utils/collabAwareness'

/** Token answers that mean "signed out / no access" — retrying won't help (#5619) */
const REFUSED_STATUSES = new Set([400, 401, 403, 404])

/** The HTTP status of a failed $fetch (ofetch sets both `statusCode` and `status`) */
function httpStatus(err: unknown): number | null {
  const e = (err ?? {}) as { statusCode?: unknown, status?: unknown }
  const status = e.statusCode ?? e.status
  return typeof status === 'number' ? status : null
}

export interface UseCollabConnectionOptions {
  /** Unique room identifier. Can be null to create inactive connection. */
  roomId: string | null
  /** Room type (e.g., 'page', 'flow', 'document') */
  roomType: string
  /**
   * Team ID (or slug). Rooms are namespaced by team and the server rejects non-members.
   * Defaults to the current team from crouton-auth; no connection is made without one.
   */
  teamId?: string | null
  /** Auto-connect on mount (default: true) */
  autoConnect?: boolean
}

export interface UseCollabConnectionReturn {
  // State
  connected: ComputedRef<boolean>
  synced: ComputedRef<boolean>
  error: ComputedRef<Error | null>

  // WebSocket
  ws: Ref<WebSocket | null>

  // Actions
  connect: () => void
  disconnect: () => void
  send: (data: string | ArrayBuffer | Uint8Array) => void

  // Awareness
  sendAwareness: (state: CollabAwarenessState) => void
  onAwareness: (callback: (users: CollabAwarenessState[]) => void) => void
  /**
   * y-protocols-style Awareness over this connection (#3984) — pass the connection as
   * TipTap's `collab-provider` and y-tiptap's `yCursorPlugin` draws peers' carets.
   */
  awareness: CollabAwarenessAdapter

  // Yjs
  ydoc: Y.Doc
}

/**
 * Low-level composable for managing WebSocket connections to CollabRoom
 *
 * Handles:
 * - WebSocket connection with exponential backoff reconnection, a fresh token per
 *   connect, and an immediate reconnect on tab resume / back online (#5619)
 * - Yjs document sync (binary messages)
 * - Awareness/presence (JSON messages)
 *
 * @example
 * ```ts
 * const {
 *   connected,
 *   synced,
 *   ydoc,
 *   connect,
 *   disconnect
 * } = useCollabConnection({
 *   roomId: 'page-123',
 *   roomType: 'page'
 * })
 * ```
 */
export function useCollabConnection(options: UseCollabConnectionOptions): UseCollabConnectionReturn {
  const { roomId, roomType, autoConnect = true } = options
  const requestedTeamId = options.teamId ?? useCollabTeamId()
  // Canonical team id — replaced by the id the token endpoint returns (the input may be a slug)
  let resolvedTeamId: string | null = requestedTeamId

  // Skip on SSR (check for window/document availability)
  const isServer = typeof window === 'undefined'

  // Yjs document
  const ydoc = new Y.Doc()

  // Editor caret/selection awareness, sent through sendAwareness (#3984)
  const awareness = createCollabAwareness({ clientID: ydoc.clientID, send: sendAwareness })

  // Connection state
  const state = ref<CollabConnectionState>({
    connected: false,
    synced: false,
    error: null
  })

  // WebSocket reference
  const ws = ref<WebSocket | null>(null)

  // Reconnection logic
  let reconnectTimeout: ReturnType<typeof setTimeout> | null = null
  let reconnectAttempts = 0
  const MAX_RECONNECT_ATTEMPTS = 10
  const BASE_RECONNECT_DELAY = 1000 // 1 second

  // Awareness callbacks
  const awarenessCallbacks: ((users: CollabAwarenessState[]) => void)[] = []

  // Track if intentionally disconnected
  let intentionalDisconnect = false
  // Bumped by every connect()/disconnect(); a connect that awaited the token checks it (#5619)
  let generation = 0
  // A token request is in flight
  let pending = false
  // Token refused (4xx) — no automatic retry until the user comes back
  let stopped = false
  // This instance has applied the room's state at least once (so a later socket is a reconnect)
  let hadRoomState = false
  // visibilitychange/online listeners are registered
  let resumeListening = false

  /**
   * Build WebSocket URL from roomId, roomType, and optional teamId.
   *
   * In dev: connects to same-origin Nitro crossws handler at /api/collab/{roomId}/ws
   * In production with collabWorkerUrl: connects directly to the collab worker
   *   at wss://{worker}/{roomKey}/ws?{params} — bypasses Nitro which can't proxy WS frames
   */
  function buildWebSocketUrl(): string {
    if (isServer || !roomId || !resolvedTeamId) return ''

    const config = useRuntimeConfig()
    const workerUrl = config.public.collabWorkerUrl as string

    const params = new URLSearchParams({ type: roomType })
    params.set('teamId', resolvedTeamId)
    params.set('roomId', roomId)

    if (workerUrl) {
      // Production: connect directly to the collab worker
      // Worker expects: /{roomKey}/{action}?{params}
      const roomKey = encodeURIComponent(`${resolvedTeamId}:${roomType}:${roomId}`)
      const wsUrl = workerUrl.replace(/^https?:/, 'wss:')
      return `${wsUrl}/${roomKey}/ws?${params.toString()}`
    }

    // Dev: connect to same-origin Nitro crossws handler
    const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:'
    const host = window.location.host
    return `${protocol}//${host}/api/collab/${roomId}/ws?${params.toString()}`
  }

  /**
   * Fetch a short-lived collab token from the app (same-origin, cookies sent).
   * Called on EVERY connect — the token expires after 60 s, so a cached one makes
   * every later reconnect fail with 401 (#5619).
   */
  async function fetchCollabToken(): Promise<{ token: string } | { status: number | null }> {
    try {
      const result = await $fetch<{ token: string, teamId: string }>('/api/collab/token', {
        query: { teamId: requestedTeamId, room: `${requestedTeamId}:${roomType}:${roomId}` }
      })
      resolvedTeamId = result.teamId
      return { token: result.token }
    } catch (err) {
      return { status: httpStatus(err) }
    }
  }

  function setError(message: string): void {
    state.value = { ...state.value, error: new Error(message) }
  }

  /** In the browser and opted into live sync? Otherwise behave as if collab isn't there (#3810) */
  function isLiveSyncOn(): boolean {
    return !isServer && isCollabEnabled(useRuntimeConfig().public.collabWorkerUrl, import.meta.env.DEV)
  }

  /** May this instance open a socket at all? */
  function canConnect(): boolean {
    if (!roomId || !isLiveSyncOn()) return false
    if (!requestedTeamId) {
      setError('No team to scope the collab room to')
      return false
    }
    return true
  }

  /**
   * One connection at a time: a newer connect() or disconnect() cancels this one (#5619).
   * Returns this attempt's generation.
   */
  function beginAttempt(): number {
    if (reconnectTimeout) {
      clearTimeout(reconnectTimeout)
      reconnectTimeout = null
    }
    // Clean up existing connection — its late events are ignored (ws.value !== socket)
    const old = ws.value
    ws.value = null
    old?.close()
    intentionalDisconnect = false
    stopped = false
    addResumeListeners()
    return ++generation
  }

  /**
   * For cross-origin connections, fetch a fresh token. `undefined` = stop this attempt
   * (cancelled, refused, or a retry is scheduled); `''` = no token needed (same origin).
   */
  async function acquireToken(gen: number, workerUrl: string): Promise<string | undefined> {
    if (!workerUrl) return ''
    pending = true
    const result = await fetchCollabToken()
    if (gen !== generation) return undefined
    pending = false
    if ('token' in result) return result.token
    handleTokenFailure(result.status)
    return undefined
  }

  /** A refused token (4xx) stops retrying; anything else (network, 5xx) retries with backoff */
  function handleTokenFailure(status: number | null): void {
    if (REFUSED_STATUSES.has(status ?? 0)) {
      // Signed out or no access — retrying won't help until the user comes back
      setError(`Collab token refused (${status})`)
      stopped = true
      return
    }
    setError('Failed to get collab token')
    scheduleReconnect()
  }

  /**
   * Connect to the collaboration room
   */
  async function connect(): Promise<void> {
    if (!canConnect()) return
    const gen = beginAttempt()
    const workerUrl = useRuntimeConfig().public.collabWorkerUrl as string
    const token = await acquireToken(gen, workerUrl)
    if (token === undefined) return
    // Append token for cross-origin auth
    const url = buildWebSocketUrl() + (token ? `&token=${encodeURIComponent(token)}` : '')
    try {
      openSocket(url)
      // Send local Yjs updates to server (lib0 keeps handlers in a Set — never registered twice)
      ydoc.on('update', handleYjsUpdate)
    } catch (error) {
      console.error('[useCollabConnection] Failed to create WebSocket:', error)
      state.value = {
        ...state.value,
        error: error instanceof Error ? error : new Error('Failed to connect')
      }
    }
  }

  /** Create the socket and wire its handlers; events from a replaced socket are ignored */
  function openSocket(url: string): void {
    const socket = new WebSocket(url)
    socket.binaryType = 'arraybuffer'
    ws.value = socket
    const isCurrent = () => toRaw(ws.value) === socket
    // The room's first binary message on a socket is its full state (#5619)
    let awaitingRoomState = true

    socket.onopen = () => {
      if (!isCurrent()) return
      state.value = { connected: true, synced: false, error: null }
      reconnectAttempts = 0
      // Re-announce this editor's caret/selection after a (re)connect
      awareness.resend()
    }

    socket.onmessage = (event) => {
      if (!isCurrent()) return
      const isRoomState = awaitingRoomState && event.data instanceof ArrayBuffer
      handleMessage(event)
      if (!isRoomState) return
      awaitingRoomState = false
      sendWhatRoomLacks(socket, new Uint8Array(event.data))
    }

    socket.onclose = () => {
      if (!isCurrent()) return
      state.value = { ...state.value, connected: false }
      ws.value = null
      // Attempt reconnect unless intentionally disconnected (scheduleReconnect checks)
      scheduleReconnect()
    }

    socket.onerror = (event) => {
      if (!isCurrent()) return
      console.error('[useCollabConnection] WebSocket error:', event)
      setError('WebSocket connection failed')
    }
  }

  /**
   * After a reconnect, send what the room lacks (edits made while offline).
   * Never on the first connect, so filling an empty room still works (#3983).
   */
  function sendWhatRoomLacks(socket: WebSocket, roomState: Uint8Array): void {
    const isReconnect = hadRoomState
    hadRoomState = true
    if (!isReconnect) return
    const diff = Y.encodeStateAsUpdate(ydoc, Y.encodeStateVectorFromUpdate(roomState))
    // An empty update encodes as [0, 0]
    if (diff.length > 2) socket.send(diff)
  }

  /** Is a socket already open/opening, or a token request in flight? */
  function isConnectingOrOpen(): boolean {
    const rs = ws.value?.readyState
    return pending || rs === WebSocket.OPEN || rs === WebSocket.CONNECTING
  }

  /**
   * Coming back to the tab or going back online: reconnect at once, with a fresh
   * backoff — also after a refused token or the retry limit (#5619).
   */
  function onResume(): void {
    if (intentionalDisconnect || document.visibilityState === 'hidden') return
    if (isConnectingOrOpen()) return
    reconnectAttempts = 0
    stopped = false
    connect()
  }

  function addResumeListeners(): void {
    if (resumeListening) return
    resumeListening = true
    document.addEventListener('visibilitychange', onResume)
    window.addEventListener('online', onResume)
  }

  function removeResumeListeners(): void {
    if (!resumeListening) return
    resumeListening = false
    document.removeEventListener('visibilitychange', onResume)
    window.removeEventListener('online', onResume)
  }

  /**
   * Handle Yjs updates and send to server
   */
  function handleYjsUpdate(update: Uint8Array, origin: unknown): void {
    // Don't send updates that came from the server
    if (origin === 'remote') {
      return
    }

    // Send to server if connected
    if (ws.value?.readyState === WebSocket.OPEN) {
      ws.value.send(update)
    }
  }

  /**
   * Handle incoming WebSocket messages
   */
  function handleMessage(event: MessageEvent): void {
    if (event.data instanceof ArrayBuffer) {
      // Binary message = Yjs update
      const update = new Uint8Array(event.data)
      Y.applyUpdate(ydoc, update, 'remote')

      // Mark as synced after first Yjs update
      if (!state.value.synced) {
        state.value = {
          ...state.value,
          synced: true
        }
      }
    } else if (typeof event.data === 'string') {
      // JSON message
      try {
        const message: CollabRoomMessage = JSON.parse(event.data)
        handleJsonMessage(message)
      } catch (error) {
        console.error('[useCollabConnection] Failed to parse message:', error)
      }
    }
  }

  /**
   * Handle JSON messages (awareness, ping/pong)
   */
  function handleJsonMessage(message: CollabRoomMessage): void {
    switch (message.type) {
      case 'awareness':
        // Broadcast to awareness callbacks
        if (message.users) {
          // Called directly, not via onAwareness: disconnect() empties those callbacks
          awareness.receive(message.users)
          for (const callback of awarenessCallbacks) {
            callback(message.users)
          }
        }
        break

      case 'pong':
        // Heartbeat response - connection is alive
        break
    }
  }

  /**
   * Schedule a reconnection attempt with exponential backoff
   */
  function scheduleReconnect(): void {
    if (stopped || intentionalDisconnect) return
    if (reconnectAttempts >= MAX_RECONNECT_ATTEMPTS) {
      state.value = {
        ...state.value,
        error: new Error('Max reconnection attempts reached')
      }
      return
    }

    // Exponential backoff: 1s, 2s, 4s, 8s, ...
    const delay = BASE_RECONNECT_DELAY * Math.pow(2, reconnectAttempts)

    reconnectTimeout = setTimeout(() => {
      reconnectAttempts++
      connect()
    }, delay)
  }

  /**
   * Disconnect from the collaboration room
   */
  function disconnect(): void {
    intentionalDisconnect = true
    generation++
    pending = false
    removeResumeListeners()

    if (reconnectTimeout) {
      clearTimeout(reconnectTimeout)
      reconnectTimeout = null
    }

    if (ws.value) {
      // Only close if the WebSocket is OPEN or CLOSING
      // Closing a CONNECTING WebSocket causes console errors
      if (ws.value.readyState === WebSocket.OPEN || ws.value.readyState === WebSocket.CLOSING) {
        ws.value.close()
      } else if (ws.value.readyState === WebSocket.CONNECTING) {
        // WebSocket is still connecting - set up handler to close when it opens
        const socket = ws.value
        socket.onopen = () => {
          socket.close()
        }
      }
      ws.value = null
    }

    // Clear awareness callbacks to prevent memory leaks on reconnect
    awarenessCallbacks.length = 0

    state.value = {
      connected: false,
      synced: false,
      error: null
    }
  }

  /**
   * Send raw data to the server
   */
  function send(data: string | ArrayBuffer | Uint8Array): void {
    if (ws.value?.readyState === WebSocket.OPEN) {
      ws.value.send(data)
    }
  }

  /**
   * Send awareness state update
   */
  function sendAwareness(awarenessState: CollabAwarenessState): void {
    if (ws.value?.readyState === WebSocket.OPEN) {
      const message: CollabRoomMessage = {
        type: 'awareness',
        userId: awarenessState.user.id,
        state: awarenessState
      }
      ws.value.send(JSON.stringify(message))
    }
  }

  /**
   * Register a callback for awareness updates
   */
  function onAwareness(callback: (users: CollabAwarenessState[]) => void): void {
    awarenessCallbacks.push(callback)
  }

  // Lifecycle
  tryOnMounted(() => {
    if (autoConnect && roomId) {
      connect()
    }
  })

  tryOnUnmounted(() => {
    disconnect()
    ydoc.destroy()
  })

  return {
    // State
    connected: computed(() => state.value.connected),
    synced: computed(() => state.value.synced),
    error: computed(() => state.value.error),

    // WebSocket
    ws,

    // Actions
    connect,
    disconnect,
    send,

    // Awareness
    sendAwareness,
    onAwareness,
    awareness,

    // Yjs
    ydoc
  }
}

// generateUserColor is now in app/utils/avatar.ts (auto-imported)
