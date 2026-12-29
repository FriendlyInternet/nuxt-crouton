<script setup lang="ts">
/**
 * CroutonLayoutEditorButtonSplit (#5735) — one split in the page editor that draws a button and
 * has no line (#5795): stacked with a button, a row of only buttons, or a vertical split with a
 * direct buttons-only child. A side-by-side row with a pane keeps its `USplitter` instead
 * (`CroutonLayoutEditorPane`). No `USplitter` here, so no handle to drag.
 *
 * Buttons follow the page (#5912): a child that is only buttons is never drawn as its own split.
 * Its leaves (`editorButtonItems`: walk order, deeper splits flattened) are laid out by THIS
 * split, the way the page lays out an away child's hoisted buttons. Not stacked: in a vertical
 * split each such leaf sits on its own line, as wide as its button (`align-self: flex-start`,
 * the page's `BUTTON_COLUMN_STYLE`); in a row each takes its own size (`flex: 0 0 auto`); the
 * other children share the rest by their sizes. Stacked (`stacked`), the leaves of consecutive
 * button children share one wrapping row (`editor-button-row`), Fill children grow into the free
 * height (still at least `min-h-72`) and Fit children stay as tall as their content. Every leaf
 * keeps its own `CroutonLayoutEditorPane` and full path. Drawn by `CroutonLayoutEditorPane`.
 */
import { computed } from 'vue'
import type { LayoutSplit } from '@fyit/crouton-core/app/types/layout'
import { editorButtonItems, type EditorButtonItem } from '../utils/layout-splitter-items'

const props = defineProps<{
  node: LayoutSplit
  path: number[]
  /** Below the split's stack width (`splitStacks`): a column. */
  stacked: boolean
  /** Per child: is every leaf under it a button at this width? */
  childButtons: boolean[]
  /** Per child: is it a Fit pane (as tall as what it shows)? */
  stackedHug: boolean[]
}>()

/** Per child: what is drawn for it — its leaves when it is only buttons, else the child itself. */
const childItems = computed<EditorButtonItem[][]>(() =>
  props.node.children.map((child, i) => (props.childButtons[i]
    ? editorButtonItems(child, [...props.path, i])
    : [{ node: child, path: [...props.path, i] }])),
)

/** Not stacked: one entry per drawn item, with the child it comes from. */
const sideItems = computed<(EditorButtonItem & { child: number })[]>(() =>
  childItems.value.flatMap((items, i) => items.map(item => ({ ...item, child: i }))),
)

/** The page's button item in a column (`BUTTON_COLUMN_STYLE`): its own line, as wide as its button. */
const BUTTON_COLUMN_STYLE = { flex: '0 0 auto', alignSelf: 'flex-start', maxWidth: '100%', minWidth: '0' }

/** Not stacked: a button is as big as it is; the others share the rest. */
function sideStyle(i: number): Record<string, string> {
  if (props.childButtons[i]) return props.node.direction === 'vertical' ? BUTTON_COLUMN_STYLE : { flex: '0 0 auto' }
  const size = props.node.children[i]?.defaultSize ?? 100 / props.node.children.length
  return { flex: `${size} 1 0%`, minWidth: '0', minHeight: '0' }
}

/** Stacked: the children in runs, consecutive buttons in one run (with all their leaves). */
const runs = computed<{ buttons: boolean, first: number, items: EditorButtonItem[] }[]>(() => {
  const out: { buttons: boolean, first: number, items: EditorButtonItem[] }[] = []
  props.childButtons.forEach((b, i) => {
    const last = out[out.length - 1]
    if (b && last?.buttons) last.items.push(...childItems.value[i]!)
    else out.push({ buttons: b, first: i, items: [...childItems.value[i]!] })
  })
  return out
})

/** Stacked: a Fit child stays its own height; a Fill child grows, with the 288px floor. */
function stackClass(i: number): string {
  return props.stackedHug[i] ? 'w-full shrink-0' : 'w-full min-h-72 grow shrink-0 basis-auto'
}
</script>

<template>
  <div
    v-if="stacked"
    data-testid="editor-stack"
    class="flex h-full w-full flex-col gap-(--ui-layout-gap) overflow-y-auto"
  >
    <template
      v-for="run in runs"
      :key="run.first"
    >
      <div
        v-if="run.buttons"
        data-testid="editor-button-row"
        class="flex w-full shrink-0 flex-wrap gap-(--ui-layout-gap)"
      >
        <div
          v-for="item in run.items"
          :key="item.path.join('.')"
        >
          <CroutonLayoutEditorPane
            :node="item.node"
            :path="item.path"
          />
        </div>
      </div>
      <div
        v-else
        :class="stackClass(run.first)"
      >
        <CroutonLayoutEditorPane
          :node="node.children[run.first]!"
          :path="[...path, run.first]"
        />
      </div>
    </template>
  </div>
  <div
    v-else
    data-testid="editor-button-split"
    class="flex h-full w-full gap-(--ui-layout-gap)"
    :class="node.direction === 'vertical' ? 'flex-col' : 'flex-row'"
  >
    <div
      v-for="item in sideItems"
      :key="item.path.join('.')"
      class="relative"
      :style="sideStyle(item.child)"
    >
      <CroutonLayoutEditorPane
        :node="item.node"
        :path="item.path"
      />
    </div>
  </div>
</template>
