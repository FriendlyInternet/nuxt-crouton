// Crate audio (#5804) — two start strategies behind one interface, so the
// owner's phone can compare them (`?mode=a` / `?mode=b`):
//
//  A  one warm <audio preload="auto" crossorigin="anonymous"> per track,
//     primed with a seek to 30% as soon as its metadata is known.
//  B  Web Audio: for each track, a ~20 s byte range around 30% is fetched,
//     decoded with decodeAudioData and started with AudioBufferSourceNode.start().
//     Seeking inside a track (player / track button) hands over to that track's
//     <audio> element, because a clip only covers ~20 s.
//
// A start is timed from the moment it is asked for (thumb enters a pile
// segment / tap) to audio actually playing: the `playing` event (A) or the
// AudioContext clock moving past the scheduled start (B) — never the play() call.
// Refused playback (autoplay rule) sets `needsUnlock`; `unlock()` must be
// called from a tap to resume/retry. Nothing here fails silently.

import { START_AT, TRACKS } from '../utils/tracks'

export type AudioMode = 'a' | 'b'

/** ~20 s of audio at the tracks' ~256 kbps. */
const CLIP_SECONDS = 20

interface Clip { buffer: AudioBuffer, offset: number }

export function useCrateAudio(mode: AudioMode) {
  const current = ref(0)
  const playing = ref(false)
  const progress = ref(START_AT)
  const needsUnlock = ref(false)
  const error = ref<string | null>(null)
  const lastMs = ref<number | null>(null)
  const recent = ref<number[]>([])
  const slowestMs = computed(() => (recent.value.length ? Math.max(...recent.value) : null))

  let elements: HTMLAudioElement[] = []
  let ctx: AudioContext | null = null
  const clips = new Map<number, Promise<Clip>>()
  let source: AudioBufferSourceNode | null = null
  let clipStartedAt = 0 // ctx time at which the clip's offset 0 played
  let clipOffset = 0 // seconds into the track where the clip begins
  let usingClip = false
  let pending: (() => void) | null = null
  let raf = 0
  let token = 0 // latest start wins

  function record(ms: number) {
    lastMs.value = Math.round(ms)
    recent.value = [...recent.value, Math.round(ms)].slice(-10)
  }

  function refused(retry: () => void) {
    needsUnlock.value = true
    pending = retry
  }

  function el(i: number) {
    const a = elements[i]!
    if (!a.src) a.src = TRACKS[i]!.url // B: the full file is only fetched when a seek needs it
    return a
  }

  function stopClip() {
    if (source) {
      source.onended = null
      try { source.stop() } catch { /* already stopped */ }
      source.disconnect()
      source = null
    }
    usingClip = false
  }

  function pauseAll(except = -1) {
    elements.forEach((a, i) => { if (i !== except && !a.paused) a.pause() })
  }

  // ── A: warm <audio> elements ────────────────────────────────────────────
  function startElement(i: number, at: number | null, t0: number, my: number) {
    const a = el(i)
    stopClip()
    pauseAll(i)
    if (at !== null && Number.isFinite(a.duration)) a.currentTime = a.duration * at
    else if (at !== null) a.dataset.seekTo = String(at)
    const onPlaying = () => {
      a.removeEventListener('playing', onPlaying)
      if (my === token) record(performance.now() - t0)
    }
    a.addEventListener('playing', onPlaying)
    a.play().then(() => {
      playing.value = true
      needsUnlock.value = false
    }).catch((e: unknown) => {
      a.removeEventListener('playing', onPlaying)
      if (e instanceof DOMException && e.name === 'NotAllowedError') refused(() => startElement(i, at, performance.now(), my))
      else if (!(e instanceof DOMException && e.name === 'AbortError')) error.value = `Could not play ${TRACKS[i]!.title}: ${String(e)}`
    })
  }

  // ── B: Web Audio clips ──────────────────────────────────────────────────
  function audioContext() {
    if (!ctx) ctx = new AudioContext()
    return ctx
  }

  function loadClip(i: number): Promise<Clip> {
    let p = clips.get(i)
    if (!p) {
      const t = TRACKS[i]!
      const bytesPerSec = t.bytes / t.duration
      const start = Math.floor(t.bytes * START_AT)
      const end = Math.min(t.bytes - 1, start + Math.ceil(bytesPerSec * CLIP_SECONDS))
      p = fetch(t.url, { headers: { Range: `bytes=${start}-${end}` } })
        .then((r) => {
          if (r.status !== 206) throw new Error(`range request answered ${r.status}`)
          return r.arrayBuffer()
        })
        .then(buf => audioContext().decodeAudioData(buf))
        .then(buffer => ({ buffer, offset: t.duration * START_AT }))
      p.catch((e) => {
        clips.delete(i)
        error.value = `Could not load clip of ${t.title}: ${String(e)}`
      })
      clips.set(i, p)
    }
    return p
  }

  async function startClip(i: number, t0: number, my: number) {
    const c = audioContext()
    if (c.state === 'suspended') {
      await c.resume().catch(() => {})
      if (c.state === 'suspended') {
        refused(() => startClip(i, performance.now(), my))
        return
      }
    }
    let clip: Clip
    try { clip = await loadClip(i) } catch { return }
    if (my !== token) return
    pauseAll()
    stopClip()
    const node = c.createBufferSource()
    node.buffer = clip.buffer
    node.connect(c.destination)
    const when = c.currentTime
    node.start(when)
    node.onended = () => { if (source === node) { playing.value = false; usingClip = false } }
    source = node
    usingClip = true
    clipStartedAt = when
    clipOffset = clip.offset
    playing.value = true
    needsUnlock.value = false
    const wait = () => {
      if (my !== token) return
      if (c.currentTime > when) record(performance.now() - t0)
      else requestAnimationFrame(wait)
    }
    requestAnimationFrame(wait)
  }

  // ── progress loop ───────────────────────────────────────────────────────
  function tick() {
    const t = TRACKS[current.value]!
    if (usingClip && ctx) progress.value = Math.min(1, (clipOffset + ctx.currentTime - clipStartedAt) / t.duration)
    else {
      const a = elements[current.value]
      if (a && Number.isFinite(a.duration) && a.duration > 0) progress.value = a.currentTime / a.duration
    }
    raf = requestAnimationFrame(tick)
  }

  // ── public interface ────────────────────────────────────────────────────
  /** Start track `i` at 30% in (pile). Timed. */
  function start(i: number) {
    const my = ++token
    const t0 = performance.now()
    current.value = i
    progress.value = START_AT
    if (mode === 'b') void startClip(i, t0, my)
    else startElement(i, START_AT, t0, my)
  }

  /** Move within track `i` (default: current) to `fraction` and keep playing. */
  function seek(fraction: number, i = current.value) {
    const my = ++token
    const a = el(i)
    current.value = i
    progress.value = fraction
    if (usingClip || a.paused) {
      startElement(i, fraction, performance.now(), my)
      return
    }
    if (Number.isFinite(a.duration)) a.currentTime = a.duration * fraction
  }

  /** Tap on the player: play/pause the current track. */
  function toggle() {
    if (playing.value) {
      ++token
      stopClip()
      pauseAll()
      playing.value = false
      return
    }
    if (mode === 'b' && !usingClip && el(current.value).currentTime === 0) start(current.value)
    else startElement(current.value, null, performance.now(), ++token)
  }

  /** Keep the current track playing (tap on the track button). */
  function keepPlaying(i: number) {
    if (!playing.value || current.value !== i) {
      if (current.value !== i) start(i)
      else toggle()
    }
  }

  /** Call from a tap: allow sound, then retry what was refused. */
  function unlock() {
    const retry = pending
    pending = null
    needsUnlock.value = false
    if (ctx && ctx.state === 'suspended') void ctx.resume()
    retry?.()
  }

  // Wikimedia answers 429 (and blocks the IP for ~10 min) when one client
  // pulls many media files at once (#5804, seen from CI). So loads are spread:
  // A staggers its five preloads, B fetches its five clips one after another.
  const timers: ReturnType<typeof setTimeout>[] = []

  onMounted(() => {
    elements = TRACKS.map((t, i) => {
      const a = new Audio()
      a.crossOrigin = 'anonymous'
      a.preload = mode === 'a' ? 'auto' : 'metadata'
      a.addEventListener('loadedmetadata', () => {
        const asked = a.dataset.seekTo
        delete a.dataset.seekTo
        if (asked) a.currentTime = a.duration * Number(asked)
        else if (a.paused) a.currentTime = a.duration * START_AT
      })
      a.addEventListener('pause', () => { if (!usingClip && elements.every(x => x.paused)) playing.value = false })
      a.addEventListener('error', () => {
        error.value = `Could not load ${t.title} (code ${a.error?.code ?? '?'}; the music host may be rate-limiting, try again in a few minutes)`
      })
      if (mode === 'a') timers.push(setTimeout(() => { if (!a.src) a.src = t.url }, i * 400))
      return a
    })
    if (mode === 'b') {
      TRACKS.reduce<Promise<unknown>>((prev, _, i) => prev.then(() => loadClip(i)).catch(() => {}), Promise.resolve())
    }
    raf = requestAnimationFrame(tick)
  })

  onBeforeUnmount(() => {
    timers.forEach(clearTimeout)
    cancelAnimationFrame(raf)
    stopClip()
    elements.forEach((a) => { a.pause(); a.removeAttribute('src'); a.load() })
    void ctx?.close()
  })

  return { current, playing, progress, needsUnlock, error, lastMs, slowestMs, start, seek, toggle, keepPlaying, unlock }
}
