<script setup lang="ts">
// Crate v2, step 1 (#5804): one public page that tests how fast a track starts
// when a thumb slides onto it. No auth, no team, no seed.
import { CREDITS, START_AT, TRACKS } from '~/utils/tracks'
import type { AudioMode } from '~/composables/useCrateAudio'

// Default = the faster strategy on desktop Chromium (see HANDOFF.md).
const DEFAULT_MODE: AudioMode = 'b'

const route = useRoute()
const mode: AudioMode = route.query.mode === 'a' || route.query.mode === 'b' ? route.query.mode : DEFAULT_MODE

const audio = useCrateAudio(mode)
const { current, playing, progress, needsUnlock, error, lastMs, slowestMs } = audio

const SINGLE = 2 // the track button holds one track
const segments = TRACKS.length

const currentTitle = computed(() => TRACKS[current.value]!.title)
const pileIndex = ref<number | null>(null)

function onPile(pos: number) {
  const i = Math.min(segments - 1, Math.floor(pos * segments))
  if (i !== pileIndex.value) {
    pileIndex.value = i
    audio.start(i)
  }
}

const pileProgress = computed(() => (current.value + 1) / segments)
const singleProgress = computed(() => (current.value === SINGLE ? progress.value : START_AT))

// The first tap anywhere turns the sound on when the browser refused it.
function onAnyTap() {
  if (needsUnlock.value) audio.unlock()
}
useEventListener(import.meta.client ? window : null, 'pointerdown', onAnyTap, { capture: true })

const ms = (v: number | null) => (v === null ? '–' : String(v))
</script>

<template>
  <UContainer class="py-8 max-w-md space-y-6">
    <h1 class="text-xl font-semibold">
      Crate
    </h1>

    <UAlert
      v-if="needsUnlock"
      color="warning"
      icon="i-lucide-volume-x"
      title="Tap once to turn the sound on"
    />
    <UAlert
      v-if="error"
      color="error"
      icon="i-lucide-triangle-alert"
      :title="error"
    />

    <SlideButton
      :label="`${playing ? 'Pause' : 'Play'} · ${currentTitle}`"
      :progress="progress"
      @tap="audio.toggle()"
      @slide="(pos) => audio.seek(pos)"
    />

    <SlideButton
      label="Pile · 5 tracks"
      :progress="pileProgress"
      :segments="segments"
      @slide="onPile"
      @slide-end="pileIndex = null"
    />

    <SlideButton
      :label="TRACKS[SINGLE]!.title"
      :progress="singleProgress"
      @tap="audio.keepPlaying(SINGLE)"
      @slide="(pos) => audio.seek(pos, SINGLE)"
    />

    <p
      class="text-sm tabular-nums"
      data-testid="start-times"
    >
      Last start: {{ ms(lastMs) }} ms · slowest of last 10: {{ ms(slowestMs) }} ms
    </p>

    <p class="text-xs text-muted">
      Mode {{ mode.toUpperCase() }} ·
      <NuxtLink :to="{ query: { mode: mode === 'a' ? 'b' : 'a' } }" external>
        try {{ mode === 'a' ? 'B' : 'A' }}
      </NuxtLink>
      · {{ CREDITS }}
    </p>
  </UContainer>
</template>
