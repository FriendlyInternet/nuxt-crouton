/**
 * `POST /_crouton/rooms` — list one team's stored rooms of one type (#5815).
 *
 * Server-to-server only: the app server signs the raw body with
 * COLLAB_TOKEN_SECRET (`signInternalRequest`); no room token, no CORS. Every
 * refusal happens before the database is touched. One D1 query, filtered in SQL
 * on the primary key (`room_type`, then a `room_id` prefix — never LIKE, whose
 * `_` is a wildcard and team ids contain underscores). Capped at MAX_ROWS rooms
 * and MAX_STATE_BYTES of raw state; over a cap the answer says `truncated: true`.
 */
import { verifyInternalRequest } from '../../server/utils/internalSignature'
import { storedRoomPrefix } from '../../server/utils/collabStoredRoom'

export const LIST_ROOMS_PATH = '/_crouton/rooms'
export const LIST_ROOMS_PURPOSE = 'list-rooms'
export const MAX_ROWS = 500
export const MAX_STATE_BYTES = 4 * 1024 * 1024

export const LIST_ROOMS_SQL = 'SELECT room_id, state, updated_at FROM yjs_collab_states WHERE room_type = ? AND substr(room_id, 1, length(?)) = ? ORDER BY updated_at DESC LIMIT ?'

interface ListRoomsEnv {
  DB: D1Database
  COLLAB_TOKEN_SECRET?: string
}

interface StoredRow {
  room_id: string
  state: ArrayLike<number> | ArrayBuffer
  updated_at: number | null
}

function toBase64(bytes: Uint8Array): string {
  let bin = ''
  const CHUNK = 0x8000
  for (let i = 0; i < bytes.length; i += CHUNK) {
    bin += String.fromCharCode(...bytes.subarray(i, i + CHUNK))
  }
  return btoa(bin)
}

const text = (body: string, status: number, headers?: Record<string, string>) =>
  new Response(body, { status, headers })

const nonEmpty = (v: unknown): v is string => typeof v === 'string' && v.length > 0

function verifySigned(request: Request, env: ListRoomsEnv, raw: string, now: number): Promise<boolean> {
  const header = (name: string) => request.headers.get(name) ?? undefined
  return verifyInternalRequest(env.COLLAB_TOKEN_SECRET, header('x-crouton-timestamp'), header('x-crouton-signature'), raw, now)
}

/** The stored type + prefix the body asks for, or null when the body is not a valid list request. */
function parseListBody(raw: string): { roomType: string, prefix: string } | null {
  const body = safeJson(raw)
  if (!isListBody(body)) return null
  return storedRoomPrefix(body.teamId, body.roomType)
}

function safeJson(raw: string): unknown {
  try {
    return JSON.parse(raw)
  } catch {
    return null
  }
}

function isListBody(body: unknown): body is { teamId: string, roomType: string } {
  const b = (body ?? {}) as { purpose?: unknown, teamId?: unknown, roomType?: unknown }
  return b.purpose === LIST_ROOMS_PURPOSE && nonEmpty(b.teamId) && nonEmpty(b.roomType)
}

/** Rows (newest first) → answer rooms, stopping at MAX_ROWS or MAX_STATE_BYTES. */
function collectRooms(rows: StoredRow[], prefix: string) {
  const rooms: { roomId: string, updatedAt: number | null, state: string }[] = []
  let totalBytes = 0
  for (const row of rows) {
    // D1 returns a BLOB as number[]
    const bytes = new Uint8Array(row.state as ArrayLike<number>)
    totalBytes += bytes.byteLength
    if (rooms.length >= MAX_ROWS || totalBytes > MAX_STATE_BYTES) return { rooms, truncated: true }
    rooms.push({ roomId: row.room_id.slice(prefix.length), updatedAt: row.updated_at, state: toBase64(bytes) })
  }
  return { rooms, truncated: false }
}

export async function handleListRooms(request: Request, env: ListRoomsEnv, now = Date.now()): Promise<Response> {
  if (request.method !== 'POST') return text('Method not allowed', 405, { Allow: 'POST' })

  const raw = await request.text()
  if (!(await verifySigned(request, env, raw, now))) return text('Unauthorized', 401)

  const stored = parseListBody(raw)
  if (!stored) return text('Bad request', 400)
  const { roomType, prefix } = stored

  const { rooms, truncated } = collectRooms(await queryRows(env, roomType, prefix), prefix)
  return Response.json({ rooms, ...truncatedFlag(truncated) })
}

async function queryRows(env: ListRoomsEnv, roomType: string, prefix: string): Promise<StoredRow[]> {
  const result = await env.DB.prepare(LIST_ROOMS_SQL)
    .bind(roomType, prefix, prefix, MAX_ROWS + 1)
    .all<StoredRow>()
  return result.results ?? []
}

/** `truncated` appears in the answer only when it is true. */
function truncatedFlag(truncated: boolean): { truncated?: true } {
  return truncated ? { truncated: true } : {}
}
