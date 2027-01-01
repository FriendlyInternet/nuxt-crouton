<script setup lang="ts">
// The Map tab's opened card (#5895): a tapped ticket card or epic box grows open in place, over the
// canvas. Built on UModal with `:portal="false"`, rendered inside MapTab's `[contain:layout]` canvas box,
// so its cover and panel stay inside that box (the pattern of crouton-sales' OrderInterface). The modal
// gives role=dialog, the title as its name, Esc, close on a cover tap and the focus trap; the close button is ours.
// Only the grow is ours: the modal's own animation is off and our panel (the `#content` slot, held by a
// template ref, so nothing reaches into the modal's markup) grows from the tapped node's place on screen
// to its open size (about 200 ms), shrinking back on close; with "reduce motion" it just appears.
// The questions are the inbox cards (CardsCard, by its auto-import name) from the page's own list.
// Each ticket it waits on (on the map) is a line with "Show on map" (#5994): the card closes, then emits
// `show` with that number so MapTab moves the camera there.
// A question with no place on the map (#6002, a loose pill in the strip) opens the same panel with `loose`
// instead of `node`: its number and title, no status badge, no "Waits on" lines, just the question.
// The map shows a status as a bare icon (#6071); here each keeps its word with its icon in front, from the
// same `status` list, so this is where an icon is explained.
// The title shows once (#6097): the panel provides its title as `mapPanelTitle`; a question card (cards/Body.vue)
// with the same title hides its <h3> from the eye. Each question card keeps its own GitHub link, so the panel's
// own "Open on GitHub" shows only when no question is shown.
import { tapLine } from '~/utils/map-open'
import { chatHex } from '~/utils/chat-colors'
import { statusTone } from '~/utils/map-layout'
import type { FlowNode } from '~/utils/map-layout'
import type { InboxCard } from '~/utils/inbox-core'
import type { cardSendFor } from '~/utils/card-answers'

const props = withDefaults(defineProps<{
  /** The opened map node; absent for a loose question (then `loose` is set). */
  node?: FlowNode['data'] | null
  /** A question with no place on the map: the card's source number and title. */
  loose?: { number: number, title: string } | null
  /** An epic box (or any group): fills the canvas minus a margin; a ticket is as tall as its content. */
  group: boolean
  /** Where the tapped node is on screen, or null (then the panel just appears). */
  from: DOMRect | null
  cards: InboxCard[]
  pending: boolean
  error?: string | null
  sendFor: (card: InboxCard) => ReturnType<typeof cardSendFor>
  /** The tickets it waits on that are on the map, in `blockedBy` order. */
  waits?: { number: number, title: string }[]
}>(), { node: null, loose: null, error: null, waits: () => [] })
const emit = defineEmits<{ close: [], show: [number] }>()

const tone = computed(() => props.node ? statusTone(props.node) : null)
const head = computed(() => props.node ?? props.loose ?? { number: 0, title: '' })
provide('mapPanelTitle', computed(() => head.value.title))
// The status words with their icons (#6071): "Waits on you" (yellow, with the dot, #6097) first, then one per `status`
// entry, then the chat's name with a dot in its colour (#6097). A badge with `dot` draws that dot before its word.
type Badge = { key: string, color: 'warning' | 'success' | 'neutral', icon?: string, label: string, dot?: { class?: string, style?: { backgroundColor?: string } } }
const badges = computed<Badge[]>(() => {
  const you: Badge[] = tone.value === 'you' ? [{ key: 'you', color: 'warning', label: 'Waits on you', dot: { class: 'bg-warning' } }] : []
  const rest: Badge[] = (props.node?.status ?? []).map(s => ({ key: s.kind, color: s.kind === 'test' ? 'success' : 'neutral', icon: s.icon ?? undefined, label: s.label }))
  const chat = props.node?.chat
  const chatBadge: Badge[] = chat ? [{ key: 'chat', color: 'neutral', label: chat, dot: { style: { backgroundColor: chatHex(chat) ?? undefined } } }] : []
  return [...you, ...rest, ...chatBadge]
})
// "Open on GitHub": the node's url, or the loose question's own link.
const url = computed(() => props.node?.url ?? props.cards[0]?.link ?? '')
// Each question card has its own GitHub link, so the panel's shows only without one (#6097).
const showLink = computed(() => !!url.value && !props.cards.length)
// The one grey/red line above the questions: nothing asked here, still loading, or the load error.
const note = computed<{ text: string, error: boolean } | null>(() => {
  if (props.node && props.node.cards.length === 0) {
    return { text: tone.value === 'hold' ? 'On hold. This app has no question for you here; the notes on GitHub say more.' : 'Nothing is asked of you here.', error: false }
  }
  if (props.cards.length) return null
  if (props.pending) return { text: 'Loading…', error: false }
  return props.error ? { text: props.error, error: true } : null
})
// The modal's content box only places the panel; the panel inside it carries the look and the grow.
const ui = computed(() => ({
  overlay: 'absolute inset-0 z-20 bg-default/75',
  content: [
    'absolute z-30 translate-x-0 translate-y-0 w-auto max-w-none bg-transparent divide-y-0 rounded-none shadow-none ring-0',
    props.group
      ? 'inset-3 max-h-none'
      : 'inset-x-3 top-3 max-h-[calc(100%-1.5rem)]'
  ].join(' ')
}))

const GROW_MS = 200
const reduceMotion = () => typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
const panelEl = useTemplateRef<HTMLElement>('panelEl')

/** The transform that puts the open panel over the tapped node's rectangle. */
function shrunk(el: HTMLElement): string | null {
  if (!props.from) return null
  const to = el.getBoundingClientRect()
  if (!to.width || !to.height) return null
  const f = props.from
  return `translate(${f.left - to.left}px, ${f.top - to.top}px) scale(${f.width / to.width}, ${f.height / to.height})`
}

onMounted(async () => {
  await nextTick()
  const el = panelEl.value
  if (!el || reduceMotion()) return
  const t = shrunk(el)
  if (!t) return
  el.style.transition = 'none'
  el.style.transform = t
  void el.offsetWidth // apply the start position before the grow
  el.style.transition = `transform ${GROW_MS}ms ease-out`
  el.style.transform = ''
})

let closing = false
// The ticket "Show on map" asked for: shown once the card has closed.
let target: number | null = null
function finish() {
  emit('close')
  if (target != null) emit('show', target)
}
function close() {
  if (closing) return
  closing = true
  const el = panelEl.value
  const t = el && !reduceMotion() ? shrunk(el) : null
  if (!el || !t) return finish()
  el.style.transition = `transform ${GROW_MS}ms ease-in`
  el.style.transform = t
  setTimeout(finish, GROW_MS)
}
function showOn(n: number) {
  if (closing) return
  target = n
  close()
}
</script>

<template>
  <UModal
    :open="true"
    :portal="false"
    :transition="false"
    :title="head.title"
    :ui="ui"
    @update:open="(v: boolean) => { if (!v) close() }"
  >
    <template #content="{ close: dismiss }">
      <div ref="panelEl" class="flex min-h-0 flex-1 origin-top-left flex-col overflow-hidden rounded-lg bg-elevated shadow-lg">
        <div class="flex min-h-(--ui-header-height) items-center gap-1.5 p-4 sm:px-6">
          <p class="flex-1 font-semibold text-highlighted" aria-hidden="true">{{ head.title }}</p>
          <UButton icon="i-lucide-x" color="neutral" variant="ghost" aria-label="Close" @click="dismiss()" />
        </div>
        <div class="min-h-0 flex-1 space-y-3 overflow-y-auto p-4 sm:p-6">
          <div class="flex flex-wrap items-center gap-1 text-xs">
            <span class="font-medium text-muted">#{{ head.number }}</span>
            <template v-if="node">
              <UBadge v-for="b in badges" :key="b.key" :color="b.color" variant="subtle" size="sm" :icon="b.icon">
                <span v-if="b.dot" class="size-2 rounded-full" :class="b.dot.class" :style="b.dot.style" />{{ b.label }}
              </UBadge>
            </template>
          </div>
          <div v-for="w in waits" :key="w.number" class="flex flex-wrap items-center gap-x-2 text-sm">
            <p class="text-muted">Waits on #{{ w.number }} · {{ w.title }}</p>
            <UButton variant="link" size="xs" label="Show on map" @click="showOn(w.number)" />
          </div>
          <p v-if="note" class="text-sm" :class="note.error ? 'text-error' : 'text-muted'">{{ note.text }}</p>
          <div v-for="card in cards" :key="card.id" class="space-y-1">
            <CardsCard :card="card" :send="sendFor(card)" />
            <p v-if="tapLine(card)" class="text-xs text-muted">{{ tapLine(card) }}</p>
          </div>
          <a v-if="showLink" :href="url" target="_blank" rel="noopener" class="inline-flex items-center gap-1 text-sm font-medium text-primary hover:underline">
            Open on GitHub
            <UIcon name="i-lucide-external-link" class="size-4" />
          </a>
        </div>
      </div>
    </template>
  </UModal>
</template>
