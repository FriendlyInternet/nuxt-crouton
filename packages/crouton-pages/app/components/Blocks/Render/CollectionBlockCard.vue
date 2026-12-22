<script setup lang="ts">
/**
 * Card used by the page collection block (#5473): the default crouton card,
 * wrapped in a link to the item's page in its binder when there is one.
 * The link comes from the block (COLLECTION_BLOCK_HREF_KEY); no binder → no link.
 */
import { computed, inject } from 'vue'
import { COLLECTION_BLOCK_HREF_KEY } from '../../../utils/collection-block'

interface Props {
  item: any
  layout: 'list' | 'grid'
  collection: string
  size?: 'compact' | 'comfortable' | 'spacious'
  stateless?: boolean
}

const props = withDefaults(defineProps<Props>(), {
  size: 'comfortable',
  stateless: true
})

const hrefFor = inject(COLLECTION_BLOCK_HREF_KEY, undefined)
const href = computed(() => (hrefFor && props.item ? hrefFor(props.item) : undefined))
</script>

<template>
  <NuxtLink
    v-if="href"
    :to="href"
    class="block"
  >
    <CroutonDefaultCard
      :item="item"
      :layout="layout"
      :collection="collection"
      :size="size"
      stateless
    />
  </NuxtLink>
  <CroutonDefaultCard
    v-else
    :item="item"
    :layout="layout"
    :collection="collection"
    :size="size"
    stateless
  />
</template>
