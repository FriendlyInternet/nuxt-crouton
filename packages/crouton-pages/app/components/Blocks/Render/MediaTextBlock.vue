<script setup lang="ts">
/**
 * Image + Text Block Renderer (#4599)
 *
 * Wide container (≥ 40rem): photo and text side by side; the photo can stay in
 * view while the text scrolls. Narrow container: stacked, photo first. Sized to
 * the block's container (@container), not the viewport — see the block-authoring
 * skill. The text is the block's own child blocks, rendered by
 * CroutonPagesBlockContent (recursion).
 *
 * Layout lives in scoped CSS rather than Tailwind classes: the consuming app's
 * Tailwind does not reliably generate classes that only appear in this package.
 *
 * NOTE: no top-level await — rendered via dynamic <component :is> in BlockContent.vue.
 */
import type { MediaTextBlockAttrs, PageBlock, PageBlockContent } from '../../../types/blocks'
import { hasImageFrame, mediaTextImageFirst } from '../../../utils/block-display'

const props = defineProps<{
  attrs: MediaTextBlockAttrs
  /** The block's child content (passed by BlockContent for this block type only) */
  blocks?: PageBlock[]
}>()

const sticky = computed(() => props.attrs.sticky !== false)
const framed = computed(() => hasImageFrame(props.attrs))
const imageRight = computed(() => !mediaTextImageFirst(props.attrs))
const doc = computed<PageBlockContent>(() => ({ type: 'doc', content: props.blocks || [] }))
</script>

<template>
  <div class="media-text-wrap">
    <div class="media-text" :class="{ 'media-text--right': imageRight, 'media-text--sticky': sticky }">
      <div v-if="attrs.src" class="media-text__media">
        <img
          :src="attrs.src"
          :alt="attrs.alt || ''"
          class="media-text__img"
          :class="{ 'media-text__img--framed': framed }"
        >
      </div>
      <div class="media-text__text">
        <CroutonPagesBlockContent :content="doc" />
      </div>
    </div>
  </div>
</template>

<style scoped>
.media-text-wrap {
  container-type: inline-size;
}
.media-text {
  display: flex;
  flex-direction: column;
  gap: 2rem;
}
.media-text__img {
  display: block;
  width: 100%;
  height: auto;
}
.media-text__img--framed {
  border-radius: 0.75rem;
  border: 1px solid var(--ui-border);
  box-shadow: 0 1px 2px rgb(0 0 0 / 0.05);
}
.media-text__text {
  min-width: 0;
}

@container (min-width: 40rem) {
  .media-text {
    display: grid;
    grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
    column-gap: 2.5rem;
    align-items: start;
  }
  .media-text--right .media-text__media {
    order: 2;
  }
  .media-text--sticky .media-text__media {
    position: sticky;
    top: var(--crouton-top-offset, 1rem);
    align-self: start;
  }
  /* No photo: the text takes the full width */
  .media-text:not(:has(.media-text__media)) {
    grid-template-columns: minmax(0, 1fr);
  }
}
</style>
