<script setup lang="ts">
// One ticket card (#4349): number, title, time in this column, package, red-check badge.
// On the Pipeline tab the whole card is a link to GitHub (new tab); the Map passes `link: false` and
// gets a button (#5895), so a tap opens the card in place. Rendered by CroutonKanban's card slot
// on the Pipeline tab, and by MapTicketNode on the Map tab (#5749), which passes `fill` (the card
// fills its fixed-size node, title on two lines at most) and extra badges in the default slot.
// Two more slots, empty by default (so the Pipeline tab's card is unchanged): `#lead` before the number
// (the map's grey status icons) and `#line` under the title (the map's yellow "Waits on you" line, #6071).
import type { BoardRow } from '~/utils/dashboard'

// The kanban also passes `layout` and `collection`; this card needs neither, so they are not
// declared and must not land on the <a> as attributes.
defineOptions({ inheritAttrs: false })
withDefaults(defineProps<{
  item: Pick<BoardRow, 'number' | 'title' | 'url' | 'checksRed'> & { pkg?: string | null, age?: string }
  fill?: boolean
  link?: boolean
}>(), { fill: false, link: true })
</script>

<template>
  <ULink
    raw
    :to="link ? item.url : undefined"
    :target="link ? '_blank' : undefined"
    :rel="link ? 'noopener' : undefined"
    class="block w-full rounded-md bg-elevated shadow-xs p-2 text-left hover:bg-accented/50 focus-visible:outline-2 focus-visible:outline-primary"
    :class="{ 'h-full overflow-hidden': fill }"
  >
    <span class="flex items-center gap-1 text-xs text-muted"><slot name="lead" />#{{ item.number }}</span>
    <!-- line-clamp sets its own display, so `block` only when the title may run long -->
    <span class="text-sm font-medium break-words" :class="fill ? 'line-clamp-2' : 'block'">{{ item.title }}</span>
    <slot name="line" />
    <span class="mt-1 flex flex-wrap items-center gap-1 text-xs text-muted">
      <span v-if="item.age">{{ item.age }}</span>
      <slot />
      <UBadge v-if="item.pkg" color="neutral" variant="subtle" size="sm">{{ item.pkg }}</UBadge>
      <UBadge v-if="item.checksRed" color="error" variant="subtle" size="sm" icon="i-lucide-circle-x">red check</UBadge>
    </span>
  </ULink>
</template>
