<script setup lang="ts">
// One question card, drawn by its view's component (#5880). The caller owns the list and builds
// `send` with `cardSendFor` (utils/card-answers.ts); a view without a sender gets only `card`.
import CardsEdit from '~/components/cards/Edit.vue'
import CardsReview from '~/components/cards/Review.vue'
import CardsIssue from '~/components/cards/Issue.vue'
import CardsDelivery from '~/components/cards/Delivery.vue'
import CardsQuizCard from '~/components/cards/QuizCard.vue'
import CardsPlaceholder from '~/components/cards/Placeholder.vue'
import { cardView, type InboxCard } from '~/utils/inbox-core'
import type { cardSendFor } from '~/utils/card-answers'

defineProps<{
  card: InboxCard
  send?: ReturnType<typeof cardSendFor>
}>()

const cardComponents = {
  edit: CardsEdit,
  review: CardsReview,
  issue: CardsIssue,
  delivery: CardsDelivery,
  quiz: CardsQuizCard,
  placeholder: CardsPlaceholder
}
</script>

<template>
  <component :is="cardComponents[cardView(card)]" v-bind="send ? { card, send } : { card }" />
</template>
