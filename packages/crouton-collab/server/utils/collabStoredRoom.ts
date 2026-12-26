/**
 * Where a team's rooms of one type live in `yjs_collab_states` (#5815).
 *
 * `CollabRoom.persist()` stores a room as `(room_type, "<teamId>:<roomId>")`, with
 * the parts taken from `parseRoomKey`, which splits on the FIRST two colons. So a
 * team id that itself contains colons is stored under a different `room_type`:
 * `seed:org:test1` + `pagesPages` → `("org", "seed:test1:pagesPages:…")`.
 * This derives the stored type and the `room_id` prefix through the same parser,
 * so a lookup can never drift from what was written. Never filter by hand.
 *
 * Dependency-free apart from `collabToken` (which has no imports): the collab
 * Worker bundles this file directly.
 */
import { parseRoomKey } from './collabToken'

export function storedRoomPrefix(teamId: string, roomType: string): { roomType: string, prefix: string } | null {
  if (!teamId || !roomType) return null
  const p = parseRoomKey(`${teamId}:${roomType}:x`)
  if (!p) return null
  // drop the trailing placeholder "x"
  return { roomType: p.roomType, prefix: `${p.teamId}:${p.roomId}`.slice(0, -1) }
}
