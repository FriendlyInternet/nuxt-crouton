<script setup lang="ts">
// A delivery card ("try it"): open the app already signed in, then Works / Not ok + note.
// Thin on purpose — the link and the result rules live in utils/delivery-core.ts.
import type { InboxCard } from '~/utils/inbox-core'
import { deliveryOpenLink, deliveryText } from '~/utils/delivery-core'

const props = defineProps<{
  card: InboxCard
  send: (verdict: 'ok' | 'not-ok', note: string) => Promise<{ error: string | null }>
}>()

const openLink = computed(() => deliveryOpenLink(props.card))
const text = computed(() => deliveryText(props.card))
</script>

<template>
  <CardsBody :card="card">
    <div v-if="text.what" class="space-y-1">
      <p class="text-xs font-semibold text-muted">What changed</p>
      <p class="text-sm">{{ text.what }}</p>
    </div>
    <div v-if="text.steps.length" class="space-y-1">
      <p class="text-xs font-semibold text-muted">How to check</p>
      <ol class="list-decimal ps-5 text-sm space-y-0.5">
        <li v-for="(s, idx) in text.steps" :key="idx">{{ s }}</li>
      </ol>
    </div>
    <UButton
      v-if="openLink"
      block
      size="lg"
      icon="i-lucide-log-in"
      label="Open and sign in"
      :href="openLink"
      target="_blank"
    />
    <a :href="card.link" target="_blank" rel="noopener" class="block text-sm text-primary">Open the epic on GitHub</a>
    <ReplyButtons ok-label="Works" :send="send" />
  </CardsBody>
</template>
