<script setup lang="ts">
// The Map tab's opened card (#5895): a tapped ticket card or epic box grows open in place, over the
// canvas. Built on UModal with `:portal="false"`, rendered inside MapTab's `[contain:layout]` canvas box,
// so its cover and panel stay inside that box (the pattern of crouton-sales' OrderInterface). The modal
// gives role=dialog, the title as its name, Esc, close on a cover tap and the focus trap; the close button is ours.
// Only the grow is ours: the modal's own animation is off and our panel (the `#content` slot, held by a
// template ref, so nothing reaches into the modal's markup) grows from the tapped node's place on screen
// to its open size (about 200 ms), shrinking back on close; with "reduce motion" it just appears.
// The questions are the inbox cards (CardsCard, by its auto-import name) from the page's own list.
import { tapLine } from '~/utils/map-open'
import { chatHex } from '~/utils/chat-colors'
import type { FlowNode } from '~/utils/map-layout'
import type { InboxCard } from '~/utils/inbox-core'
import type { cardSendFor } from '~/utils/card-answers'

const props = defineProps<{
  node: FlowNode['data']
  /** An epic box (or any group): fills the canvas minus a margin; a ticket is as tall as its content. */
  group: boolean
  /** Where the tapped node is on screen, or null (then the panel just appears). */
  from: DOMRect | null
  cards: InboxCard[]
  pending: boolean
  error?: string | null
  sendFor: (card: InboxCard) => ReturnType<typeof cardSendFor>
}>()
const emit = defineEmits<{ close: [] }>()

const dot = computed(() => chatHex(props.node.chat))
// The modal's content box only places the panel; the panel inside it carries the look and the grow.
const ui = computed(() => ({
  overlay: 'absolute inset-0 z-20',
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
function close() {
  if (closing) return
  closing = true
  const el = panelEl.value
  const t = el && !reduceMotion() ? shrunk(el) : null
  if (!el || !t) return emit('close')
  el.style.transition = `transform ${GROW_MS}ms ease-in`
  el.style.transform = t
  setTimeout(() => emit('close'), GROW_MS)
}
</script>

<template>
  <UModal
    :open="true"
    :portal="false"
    :transition="false"
    :title="node.title"
    :ui="ui"
    @update:open="(v: boolean) => { if (!v) close() }"
  >
    <template #content="{ close: dismiss }">
      <div ref="panelEl" class="flex min-h-0 flex-1 origin-top-left flex-col divide-y divide-default overflow-hidden rounded-lg bg-default shadow-lg ring ring-default">
        <div class="flex min-h-(--ui-header-height) items-center gap-1.5 p-4 sm:px-6">
          <p class="flex-1 font-semibold text-highlighted" aria-hidden="true">{{ node.title }}</p>
          <UButton icon="i-lucide-x" color="neutral" variant="ghost" aria-label="Close" @click="dismiss()" />
        </div>
        <div class="min-h-0 flex-1 space-y-3 overflow-y-auto p-4 sm:p-6">
          <div class="flex flex-wrap items-center gap-1 text-xs">
            <span class="font-medium text-muted">#{{ node.number }}</span>
            <UBadge :color="node.labels.blocked ? 'error' : 'neutral'" variant="subtle" size="sm">{{ node.statusText }}</UBadge>
            <UBadge v-if="node.chat" color="neutral" variant="outline" size="sm">
              <span class="size-2 rounded-full" :style="{ backgroundColor: dot ?? undefined }" />{{ node.chat }}
            </UBadge>
          </div>
          <p v-if="node.cards.length === 0" class="text-sm text-muted">Nothing is asked of you here.</p>
          <p v-else-if="!cards.length && pending" class="text-sm text-muted">Loading…</p>
          <p v-else-if="!cards.length && error" class="text-sm text-error">{{ error }}</p>
          <div v-for="card in cards" :key="card.id" class="space-y-1">
            <CardsCard :card="card" :send="sendFor(card)" />
            <p v-if="tapLine(card)" class="text-xs text-muted">{{ tapLine(card) }}</p>
          </div>
          <a :href="node.url" target="_blank" rel="noopener" class="inline-flex items-center gap-1 text-sm font-medium text-primary hover:underline">
            Open on GitHub
            <UIcon name="i-lucide-external-link" class="size-4" />
          </a>
        </div>
      </div>
    </template>
  </UModal>
</template>
