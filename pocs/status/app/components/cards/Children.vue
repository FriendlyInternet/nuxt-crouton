<script setup lang="ts">
// The muted "N tickets in this epic" list on an epic's ready card (#5007): up to five tickets, then "and N more".
import type { InboxCard } from '~/utils/inbox-core'
import { childrenLines } from '~/utils/children-line'

const props = defineProps<{ card: InboxCard }>()
const lines = computed(() => childrenLines(props.card))
</script>

<template>
  <div v-if="lines" class="text-sm text-muted">
    <p>{{ lines.heading }}</p>
    <ul class="list-disc ps-5">
      <li v-for="item in lines.items" :key="item">{{ item }}</li>
    </ul>
    <p v-if="lines.more">{{ lines.more }}</p>
  </div>
</template>
