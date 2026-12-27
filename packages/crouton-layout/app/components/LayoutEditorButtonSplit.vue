<script setup lang="ts">
/**
 * CroutonLayoutEditorButtonSplit (#5735) — one split in the page editor that draws a button and
 * has no line (#5795): stacked with a button, a row of only buttons, or a vertical split with a
 * direct buttons-only child. A side-by-side row with a pane keeps its `USplitter` instead
 * (`CroutonLayoutEditorPane`). No `USplitter` here, so no handle to drag. Side by side, a child
 * that is only buttons takes its own size (`flex: 0 0 auto`) and the others share the rest by
 * their sizes. Stacked (`stacked`), consecutive button children share one wrapping row
 * (`editor-button-row`), Fill children grow into the free height (still at least `min-h-72`)
 * and Fit children stay as tall as their content. Every child keeps its own
 * `CroutonLayoutEditorPane` and path. Drawn by `CroutonLayoutEditorPane`.
 */
import { computed } from 'vue'
import type { LayoutSplit } from '@fyit/crouton-core/app/types/layout'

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

/** Side by side: a button child is as big as it is; the others share the rest. */
function sideStyle(i: number): Record<string, string> {
  if (props.childButtons[i]) return { flex: '0 0 auto' }
  const size = props.node.children[i]?.defaultSize ?? 100 / props.node.children.length
  return { flex: `${size} 1 0%`, minWidth: '0', minHeight: '0' }
}

/** Stacked: the children in runs, consecutive buttons in one run. */
const runs = computed<{ buttons: boolean, items: number[] }[]>(() => {
  const out: { buttons: boolean, items: number[] }[] = []
  props.childButtons.forEach((b, i) => {
    const last = out[out.length - 1]
    if (b && last?.buttons) last.items.push(i)
    else out.push({ buttons: b, items: [i] })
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
      :key="run.items[0]"
    >
      <div
        v-if="run.buttons"
        data-testid="editor-button-row"
        class="flex w-full shrink-0 flex-wrap gap-(--ui-layout-gap)"
      >
        <div
          v-for="i in run.items"
          :key="i"
        >
          <CroutonLayoutEditorPane
            :node="node.children[i]!"
            :path="[...path, i]"
          />
        </div>
      </div>
      <div
        v-else
        :class="stackClass(run.items[0]!)"
      >
        <CroutonLayoutEditorPane
          :node="node.children[run.items[0]!]!"
          :path="[...path, run.items[0]!]"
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
      v-for="(child, i) in node.children"
      :key="i"
      class="relative"
      :style="sideStyle(i)"
    >
      <CroutonLayoutEditorPane
        :node="child"
        :path="[...path, i]"
      />
    </div>
  </div>
</template>
