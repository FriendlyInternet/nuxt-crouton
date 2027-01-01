<script setup lang="ts">
// Shared frame for every inbox card: title (+ optional badge, + the always-on 'run by' badge), the ask,
// the recommendation. Each card kind puts its own actions in the default slot.
// Inside the map's opened card (#6097) the panel provides its title as `mapPanelTitle`: when it is this card's
// title, the <h3> is hidden from the eye (`sr-only`, screen readers keep it) so the title shows once.
import type { Ref } from 'vue'
import type { InboxCard } from '~/utils/inbox-core'
import { claimBadge, NOBODY_BADGE } from '~/utils/claim-badge'

const props = defineProps<{ card: InboxCard, badge?: string }>()
const claim = computed(() => claimBadge(props.card))
const panelTitle = inject<Ref<string> | null>('mapPanelTitle', null)
const sameTitle = computed(() => !!panelTitle && panelTitle.value.trim() === props.card.title.trim())
</script>

<template>
  <UCard>
    <div class="space-y-3">
      <div class="flex items-start gap-2">
        <h3 class="flex-1 font-medium" :class="{ 'sr-only': sameTitle }">{{ card.title }}</h3>
        <UBadge v-if="badge" variant="subtle" color="neutral">{{ badge }}</UBadge>
        <UBadge variant="outline" color="neutral" :icon="claim === NOBODY_BADGE ? undefined : 'i-lucide-bot'">{{ claim }}</UBadge>
      </div>
      <p class="text-sm">{{ card.ask }}</p>
      <CardsPackages :card="card" />
      <CardsChanges :card="card" />
      <CardsChildren :card="card" />
      <p v-if="card.recommendation" class="text-sm text-muted">
        <span class="font-semibold">Recommended:</span> {{ card.recommendation }}
      </p>
      <slot />
    </div>
  </UCard>
</template>
