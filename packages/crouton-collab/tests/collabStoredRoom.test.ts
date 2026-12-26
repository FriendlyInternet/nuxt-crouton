// @vitest-environment node
/**
 * #5815 T1 — storedRoomPrefix matches what CollabRoom.persist() writes:
 * `(room_type, "<teamId>:<roomId>")` with the parts from parseRoomKey.
 */
import { describe, it, expect } from 'vitest'
import { storedRoomPrefix } from '../server/utils/collabStoredRoom'
import { parseRoomKey } from '../server/utils/collabToken'

const ROOM_ID = 'pagesPages-1'

/** The persist form for a real room key, minus the room id — the expected prefix. */
function persistForm(teamId: string, roomType: string) {
  const p = parseRoomKey(`${teamId}:${roomType}:${ROOM_ID}`)!
  const stored = `${p.teamId}:${p.roomId}`
  expect(stored.endsWith(ROOM_ID)).toBe(true)
  return { roomType: p.roomType, prefix: stored.slice(0, -ROOM_ID.length) }
}

// covers: T1
describe('storedRoomPrefix', () => {
  it('plain team id: stored under the room type, prefix "<team>:"', () => {
    const got = storedRoomPrefix('team_1', 'pagesPages')
    expect(got).not.toBeNull()
    expect(got).toEqual(persistForm('team_1', 'pagesPages'))
    expect(got).toEqual({ roomType: 'pagesPages', prefix: 'team_1:' })
  })

  it('team id with colons: stored under its second segment (the colon trap)', () => {
    const got = storedRoomPrefix('seed:org:test1', 'pagesPages')
    expect(got).toEqual(persistForm('seed:org:test1', 'pagesPages'))
    expect(got).toEqual({ roomType: 'org', prefix: 'seed:test1:pagesPages:' })
  })

  it('empty team or type gives null', () => {
    expect(storedRoomPrefix('', 'pagesPages')).toBeNull()
    expect(storedRoomPrefix('team_1', '')).toBeNull()
  })
})
