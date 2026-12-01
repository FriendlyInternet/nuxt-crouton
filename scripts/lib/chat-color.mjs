// chat-color rules (#4627) — pure, no I/O. The CLI (scripts/chat-color.mjs) reads #3999's
// comments, and these functions decide which color a chat may take.
//
// The rule that must hold: no two LIVE reservations hold the same color; when two do, the one
// with the lower comment id keeps it. Every color change is written as a NEW comment (ids rise in
// creation order), so the lower id is the chat that wrote first. A color is live until its
// reservation says state=finished or its comment is deleted — never freed by time.

/** The owner's 20 colors (30 Nov), in pick order. */
export const COLORS = [
  'red', 'orange', 'amber', 'yellow', 'lime', 'green', 'mint', 'teal', 'cyan', 'sky',
  'blue', 'navy', 'indigo', 'violet', 'purple', 'pink', 'rose', 'coral', 'brown', 'grey',
]

export const STATES = ['proposed', 'confirmed', 'finished']

/** The hidden reservation line inside a chat's own #3999 comment. */
export const MARKER_RE = /<!--\s*chat-color:\s*([^>]*?)\s*-->/

/** `<!-- chat-color: color=amber chat=abc123 state=proposed since=2026-11-30T23:21Z -->` */
export function reservationLine({ color, chat, state, since }) {
  return `<!-- chat-color: color=${color} chat=${chat} state=${state} since=${since} -->`
}

/** ISO time to the minute: 2026-11-30T23:21Z */
export function isoMinute(ms) {
  return `${new Date(ms).toISOString().slice(0, 16)}Z`
}

function parseFields(inner) {
  const out = {}
  for (const part of inner.split(/\s+/)) {
    const eq = part.indexOf('=')
    if (eq > 0) out[part.slice(0, eq)] = part.slice(eq + 1)
  }
  return out
}

/**
 * REST comments ({ id, body, updated_at }) → reservations. Comments with no marker (hand-written),
 * an unknown color or an unknown state are dropped.
 */
export function parseReservations(comments) {
  const out = []
  for (const c of comments || []) {
    const m = MARKER_RE.exec(String(c?.body || ''))
    if (!m) continue
    const f = parseFields(m[1])
    const color = String(f.color || '').toLowerCase()
    const state = String(f.state || '').toLowerCase()
    const chat = String(f.chat || '').toLowerCase()
    if (!COLORS.includes(color) || !STATES.includes(state) || !chat) continue
    out.push({ commentId: Number(c.id), color, chat, state, since: f.since || '', updatedAt: c.updated_at || '' })
  }
  return out
}

/** Live = not finished. No time limit (C2). */
export function liveReservations(list) {
  return (list || []).filter((r) => r.state !== 'finished')
}

const heldByOthers = (list, me) =>
  new Set(liveReservations(list).filter((r) => r.chat !== me).map((r) => r.color))

/** Colors no other chat holds live, in COLORS order. */
export function freeColors(list, me) {
  const held = heldByOthers(list, me)
  return COLORS.filter((c) => !held.has(c))
}

/** The first free color, or null when all 20 are held by other chats. */
export function pickColor(list, me) {
  return freeColors(list, me)[0] || null
}

/** My reservation with the highest comment id (my newest write), or null. */
export function myLatest(list, me) {
  let best = null
  for (const r of list || []) if (r.chat === me && (!best || r.commentId > best.commentId)) best = r
  return best
}

/** True when another live reservation holds my color with a lower comment id (it wrote first). */
export function loserOf(list, me) {
  const mine = myLatest(liveReservations(list), me)
  if (!mine) return false
  return liveReservations(list).some((r) => r.chat !== me && r.color === mine.color && r.commentId < mine.commentId)
}

/** The live, confirmed reservations with the oldest `since` — shown when nothing is free. */
export function quietest(list, n = 3) {
  return liveReservations(list)
    .filter((r) => r.state === 'confirmed')
    .sort((a, b) => String(a.since).localeCompare(String(b.since)) || a.commentId - b.commentId)
    .slice(0, n)
}

const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/**
 * Copy a previous comment body to a new color: `<old> chat` in the 🤖 header line and in the
 * `## <old> chat` heading become `<new> chat`; the marker line is replaced by `marker` (appended
 * when the body had none).
 */
export function swapColorWord(body, oldColor, newColor, marker) {
  const word = new RegExp(`\\b${escapeRe(oldColor)} chat\\b`)
  let headerDone = false
  const lines = String(body || '').split('\n').map((line) => {
    if (oldColor && !headerDone && line.startsWith('> 🤖')) {
      headerDone = true
      return line.replace(word, `${newColor} chat`)
    }
    if (oldColor && line.startsWith(`## ${oldColor} chat`)) return `## ${newColor} chat${line.slice(`## ${oldColor} chat`.length)}`
    return line
  })
  let out = lines.join('\n')
  if (marker) out = MARKER_RE.test(out) ? out.replace(MARKER_RE, marker) : `${out.replace(/\s*$/, '')}\n${marker}`
  return out
}

/** The body of a chat's first #3999 comment (no previous comment to copy). */
export function firstBody({ color, chat, date, marker }) {
  return [
    `> 🤖 **Claude Code** · interactive agent · ${color} chat · chat ${chat} · posted from \`@pmcp\`'s account (not Maarten) · _color reservation_`,
    '',
    `## ${color} chat · started ${date}`,
    'Works on: (not set yet)',
    marker,
  ].join('\n')
}
