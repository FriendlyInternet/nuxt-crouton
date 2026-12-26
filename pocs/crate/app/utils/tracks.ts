// The five test tracks (#5804). Played by URL straight from Wikimedia Commons —
// never committed, never uploaded. Each URL was checked to answer a range
// request with 206 and to send `access-control-allow-origin: *`.
// `duration` (s) and `bytes` come from the Commons API (used to aim the
// Web Audio range request at ~30% in without a probe round trip).

export interface Track {
  url: string
  title: string
  artist: string
  licence: string
  source: string
  duration: number
  bytes: number
}

const COMMONS = 'https://upload.wikimedia.org/wikipedia/commons'
const licence = 'CC BY 3.0'
const artist = 'Kevin MacLeod'

export const TRACKS: Track[] = [
  {
    url: `${COMMONS}/0/09/Delightful_D_%28ISRC_USUAN1600057%29.mp3`,
    title: 'Delightful D',
    artist,
    licence,
    source: 'https://commons.wikimedia.org/wiki/File:Delightful_D_(ISRC_USUAN1600057).mp3',
    duration: 184.06,
    bytes: 5892100
  },
  {
    url: `${COMMONS}/e/e9/Lobby_Time_%28ISRC_USUAN1600054%29.mp3`,
    title: 'Lobby Time',
    artist,
    licence,
    source: 'https://commons.wikimedia.org/wiki/File:Lobby_Time_(ISRC_USUAN1600054).mp3',
    duration: 193.2,
    bytes: 6184700
  },
  {
    url: `${COMMONS}/e/e1/Funin_and_Sunin_%28ISRC_USUAN1700011%29.mp3`,
    title: 'Funin and Sunin',
    artist,
    licence,
    source: 'https://commons.wikimedia.org/wiki/File:Funin_and_Sunin_(ISRC_USUAN1700011).mp3',
    duration: 218.96,
    bytes: 7008907
  },
  {
    url: `${COMMONS}/a/ae/Crinoline_Dreams_%28ISRC_USUAN1700073%29.mp3`,
    title: 'Crinoline Dreams',
    artist,
    licence,
    source: 'https://commons.wikimedia.org/wiki/File:Crinoline_Dreams_(ISRC_USUAN1700073).mp3',
    duration: 246.44,
    bytes: 7888307
  },
  {
    url: `${COMMONS}/4/4b/Wagon_Wheel_%28ISRC_USUAN1500051%29.mp3`,
    title: 'Wagon Wheel',
    artist,
    licence,
    source: 'https://commons.wikimedia.org/wiki/File:Wagon_Wheel_(ISRC_USUAN1500051).mp3',
    duration: 303.54,
    bytes: 9715605
  }
]

/** Where a track starts when it is picked from the pile (#5804: ~30% in). */
export const START_AT = 0.3

export const CREDITS = 'Music: Kevin MacLeod (incompetech.com), CC BY 3.0'
