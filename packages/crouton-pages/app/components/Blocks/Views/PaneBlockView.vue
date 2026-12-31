<script setup lang="ts">
/**
 * Pane Block Editor View (#706 / #716) — the in-editor pane composer.
 *
 * Unlike most block views (a compact glyph + a side property panel), a pane
 * block is composed INLINE: it embeds the editable `CroutonLayout` (crouton-core)
 * so the author drags registered blocks into panes, resizes, nests, and
 * configures them right in the document. Edits write back to the node's `layout`
 * attribute, so they persist into the page's `content` JSON on save and reload
 * into the same arrangement (the deferred half of #716).
 *
 * Not on `CroutonBlockFrame` (#2415): this view has no property panel to open and no
 * edit button — its chrome is a header over an embedded composer, not a labelled
 * preview — so the shared frame's edit/dblclick behaviour does not apply.
 *
 * The composer is wrapped in a non-editable shell (`contenteditable=false`) so
 * TipTap doesn't fight CroutonLayout's own drag/resize handling.
 *
 * The header's **Edit layout** button (#4762) opens the full-screen
 * editor (`PaneLayoutFullscreen`); its Done writes the whole tree back to
 * `attrs.layout`. Disabled until the block holds a valid layout.
 *
 * Saved blocks follow (#6081): the box and the full-screen seed show each saved block
 * on the page at its current version (`followPaneLayout` over the team's rows from
 * `useSavedLayoutBlocks`). Display only — mounting never writes, and Done without a
 * change compares to the followed seed, so it writes nothing either.
 */
import { computed, inject, ref } from 'vue'
import type { Ref } from 'vue'
import { NodeViewWrapper } from '@tiptap/vue-3'
import type { LayoutTree } from '@fyit/crouton-core/app/types/layout'
import type { CroutonLayoutBlockRegistry } from '@fyit/crouton-core/app/types/layout-block'
import type { PaneBlockAttrs } from '../../../types/blocks'
import { followPaneLayout, seedPaneLayout } from '../../../utils/pane-layout-edit'
import { useSavedLayoutBlocks } from '@fyit/crouton-layout/app/composables/useSavedLayoutBlocks'
import { PANE_HEIGHT_DEFAULT, paneBlockHeightStyle, paneBlockPx } from '../../../utils/pane-block-height'
import { useActiveLayoutInserter } from '@fyit/crouton-layout/app/composables/useActiveLayoutInserter'
import { foldsToButtons } from '@fyit/crouton-layout/app/utils/layout-folds'

const props = defineProps<{
  node: { attrs: PaneBlockAttrs }
  selected: boolean
  updateAttributes: (attrs: Partial<PaneBlockAttrs>) => void
  deleteNode: () => void
  getPos: () => number
}>()

const { t } = useT()
// The workspace Blocks panel (#5091) takes over the inner list where it exists, and so
// does the page editor's phone « + » sheet below `lg` (#5092): BlockEditorWithPreview
// provides this flag; any other editor (BlockEditor.vue) provides nothing → false.
const { panelPresent } = useActiveLayoutInserter()
const sheetCanAddLayoutBlocks = inject<Ref<boolean>>('croutonPagesSheetAddsLayoutBlocks', ref(false))

// Box height (#5286): one rule shared with the published box. « Grow with content »
// has no fixed height on the page; the composer keeps a usable 480 px to edit in.
const heightStyle = computed(() =>
  paneBlockHeightStyle(props.node.attrs.height) ?? `${PANE_HEIGHT_DEFAULT}px`)

type HeightChoice = number | 'screen' | 'content'

// The header's Height choice: Standard (480), Screen height or Grow with content. Any
// other saved px shows as itself (read-only) so it is never silently changed.
const heightValue = computed<HeightChoice>(() => {
  const h = props.node.attrs.height
  if (h === 'screen' || h === 'content') return h
  return paneBlockPx(h) ?? PANE_HEIGHT_DEFAULT
})

const heightItems = computed(() => {
  const items: { label: string, value: HeightChoice, disabled?: boolean }[] = [
    { label: t('pages.paneBlock.heightStandard'), value: PANE_HEIGHT_DEFAULT },
    { label: t('pages.paneBlock.heightScreen'), value: 'screen' },
    { label: t('pages.paneBlock.heightContent'), value: 'content' }
  ]
  const v = heightValue.value
  if (typeof v === 'number' && v !== PANE_HEIGHT_DEFAULT) {
    items.push({ label: `${v} px`, value: v, disabled: true })
  }
  return items
})

function setHeight(v: unknown) {
  if (v === heightValue.value) return
  props.updateAttributes({ height: v === 'screen' || v === 'content' ? v : PANE_HEIGHT_DEFAULT })
}

// The team's saved blocks (#6081): each one on this page is shown at its current version.
const { rows: savedRows } = useSavedLayoutBlocks({ immediate: true })
const layoutBlocks = (useAppConfig() as { croutonLayoutBlocks?: CroutonLayoutBlockRegistry }).croutonLayoutBlocks ?? {}
// Same object as the node's layout when nothing needs following (so a drag stays one edit).
const followed = computed(() => followPaneLayout(props.node.attrs.layout ?? null, savedRows.value, layoutBlocks))

// Bridge the node attribute to CroutonLayout's v-model. A saved fold reads as a button
// (#5832); a tree without folds comes back as the same object, so a drag stays one edit.
const layout = computed<LayoutTree | null>({
  get: () => foldsToButtons(followed.value as LayoutTree | null),
  set: (value) => props.updateAttributes({ layout: value })
})

// The validated layout the full-screen editor starts from (null → nothing to edit yet).
const seed = computed(() => seedPaneLayout(followed.value))
const editOpen = ref(false)

function saveLayout(tree: LayoutTree) {
  props.updateAttributes({ layout: tree })
}
</script>

<template>
  <NodeViewWrapper
    class="pane-block-view my-2"
    :class="{ 'ring-2 ring-primary/50 rounded-xl': selected }"
    data-type="pane-block"
  >
    <div
      contenteditable="false"
      class="relative rounded-xl border border-default overflow-hidden"
    >
      <!-- Header: label + remove -->
      <div class="flex items-center gap-2 border-b border-default bg-elevated/40 px-3 py-1.5">
        <UIcon name="i-lucide-layout-template" class="size-4 text-muted" />
        <span class="text-xs font-medium text-muted">
          {{ t('pages.blockLibrary.pane.name', 'Pane Layout') }}
        </span>
        <div class="flex-1" />
        <!-- Button area swallows taps so a press on the (disabled) button never
             focuses the editor text or moves the selection (phone keyboard + scroll). -->
        <div
          class="flex items-center gap-2"
          @mousedown.prevent
          @pointerdown.stop
          @click.stop
        >
          <USelect
            size="xs"
            :items="heightItems"
            :model-value="heightValue"
            :aria-label="t('pages.paneBlock.height')"
            class="w-36"
            @update:model-value="setHeight"
          />
          <!-- Visible hint: the tooltip below is hover-only and never shows on touch -->
          <span v-if="!seed" class="text-xs text-muted">
            {{ t('pages.paneBlock.placeBlockFirst') }}
          </span>
          <UTooltip :text="t('pages.paneBlock.placeBlockFirst')" :disabled="!!seed">
            <UButton
              size="xs"
              variant="soft"
              icon="i-lucide-maximize-2"
              :disabled="!seed"
              @click="editOpen = true"
            >
              {{ t('pages.paneBlock.editLayout') }}
            </UButton>
          </UTooltip>
        </div>
        <UButton
          size="xs"
          variant="ghost"
          color="error"
          icon="i-lucide-trash-2"
          :aria-label="t('pages.blocks.deleteBlock', 'Delete block')"
          @click="deleteNode"
        />
      </div>

      <!-- Inline composer: the box is as high as on the page (`canvas-height`, #5628); the
           width line and toolbar sit on top, so the block grows by them -->
      <div :data-pane-height="heightStyle">
        <CroutonLayout
          v-model="layout"
          :palette="!(panelPresent || sheetCanAddLayoutBlocks)"
          :inserter-active="selected"
          :canvas-height="heightStyle"
        />
      </div>
    </div>

    <!-- Full-screen editor (#4762) -->
    <CroutonPagesBlocksViewsPaneLayoutFullscreen
      v-if="seed"
      v-model:open="editOpen"
      :layout="seed"
      @save="saveLayout"
    />
  </NodeViewWrapper>
</template>
