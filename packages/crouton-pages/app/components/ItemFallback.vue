<script setup lang="ts">
/**
 * Item Fallback (#5452)
 *
 * The visitor view of a binder or publishable collection item when the
 * collection has no `{Collection}Detail` of its own. Shows only what a reader
 * needs: an optional back link, the title, the subtitle and the image, all
 * picked by `useDisplayConfig`, and then every `blocks` field (#4440) in schema
 * order — drawn by the block renderer, or the HTML renderer for old HTML, with
 * empty texts skipped. Everything is read in the page language with `tContent`.
 *
 * Deliberately never the admin `CroutonDetail`: no edit button, no other
 * fields, no ids, no dates, no JSON.
 */
import { detectContentFormat, isEmptyBlockContent } from '../utils/content-detector'

interface Props {
  item: Record<string, any>
  collection: string
  /** List path for the back link; no link when unset (publishable pages have no list) */
  backTo?: string
}

const props = defineProps<Props>()

const display = useDisplayConfig(props.collection)
const { t, tContent } = useT()

const title = computed(() => (display.title ? tContent(props.item, display.title) : '') || t('pages.untitled'))
const subtitle = computed(() => (display.subtitle ? tContent(props.item, display.subtitle) : '') || '')
const image = computed(() => (display.image ? props.item[display.image] : null) || null)

// Every `blocks` field of the collection, in schema order, in the page language
const blocks = computed(() => {
  const fields = useCollections().getConfig(props.collection)?.fields ?? []
  return fields
    .filter(f => f.type === 'blocks')
    .map(f => ({ name: f.name, value: tContent(props.item, f.name) }))
    .filter(b => !isEmptyBlockContent(b.value))
    .map(b => ({ ...b, format: detectContentFormat(b.value) }))
})
</script>

<template>
  <article class="max-w-2xl mx-auto py-8 px-4 flex flex-col gap-4">
    <div v-if="backTo">
      <UButton
        :to="backTo"
        variant="ghost"
        size="sm"
        icon="i-lucide-arrow-left"
        data-testid="item-fallback-back"
      >
        {{ t('pages.collection.backToList') }}
      </UButton>
    </div>

    <h1 class="text-2xl font-bold break-words">
      {{ title }}
    </h1>

    <p v-if="subtitle" class="text-muted">
      {{ subtitle }}
    </p>

    <img v-if="image" :src="image" alt="" class="w-full rounded-xl">

    <div
      v-for="b in blocks"
      :key="b.name"
      data-testid="item-fallback-blocks"
      :data-field="b.name"
    >
      <CroutonPagesBlockContent v-if="b.format === 'blocks'" :content="b.value" />
      <CroutonPagesRegularContent v-else-if="b.format === 'html'" :content="b.value" />
    </div>
  </article>
</template>
