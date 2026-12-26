import { describe, expect, it } from 'vitest'
import { CHAT_COLORS } from '../app/utils/claim-badge'
import { CHAT_COLOR_HEX, chatHex } from '../app/utils/chat-colors'

// The Map tab's one chat-colour map (#5749).
describe('chatHex', () => {
  it('every chat colour name has its own hex colour', () => {
    expect(Object.keys(CHAT_COLOR_HEX).sort()).toEqual([...CHAT_COLORS].sort())
    for (const name of CHAT_COLORS) expect(chatHex(name)).toMatch(/^#[0-9a-f]{6}$/)
    expect(new Set(Object.values(CHAT_COLOR_HEX)).size).toBe(CHAT_COLORS.length)
  })

  it('reads a name in any case with spaces around it; no chat or an unknown name gives null', () => {
    expect(chatHex(' Sky ')).toBe(CHAT_COLOR_HEX.sky)
    expect(chatHex(null)).toBeNull()
    expect(chatHex('')).toBeNull()
    expect(chatHex('magenta')).toBeNull()
  })
})
