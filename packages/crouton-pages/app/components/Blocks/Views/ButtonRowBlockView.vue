<script setup lang="ts">
/**
 * Button Row Block Editor View
 *
 * NodeView component for rendering button row blocks in the editor.
 * Shows button labels as badges; placeholder when empty.
 *
 * Note: Uses explicit imports because this component is loaded
 * via VueNodeViewRenderer which bypasses Nuxt auto-imports.
 */
import { computed } from 'vue'
import { NodeViewWrapper } from '@tiptap/vue-3'
import type { CroutonLayoutBlockRegistry } from '@fyit/crouton-core/app/types/layout-block'
import type { ButtonRowBlockAttrs, ButtonRowItem } from '../../../types/blocks'

const props = defineProps<{
  node: { attrs: ButtonRowBlockAttrs }
  selected: boolean
  updateAttributes: (attrs: Partial<ButtonRowBlockAttrs>) => void
  deleteNode: () => void
  getPos: () => number
}>()

const { t } = useT()
const attrs = computed(() => props.node.attrs)

const buttons = computed<ButtonRowItem[]>(() => {
  const raw = attrs.value.buttons
  if (Array.isArray(raw)) return raw
  if (typeof raw === 'string') {
    try { return JSON.parse(raw) }
    catch { return [] }
  }
  return []
})

const hasButtons = computed(() => buttons.value.length > 0)

// Block buttons (#5532) show the opened block's icon; a tap here opens nothing.
const appConfig = useAppConfig() as { croutonLayoutBlocks?: CroutonLayoutBlockRegistry }
function blockIcon(blockId: string): string | undefined {
  return appConfig.croutonLayoutBlocks?.[blockId]?.icon || undefined
}

const CHIP_TONE = {
  block: 'bg-elevated border-default text-default',
  download: 'bg-amber-50 dark:bg-amber-900/20 border-amber-200 dark:border-amber-700/50 text-amber-700 dark:text-amber-300',
  link: 'bg-blue-50 dark:bg-blue-900/20 border-blue-200 dark:border-blue-700/50 text-blue-700 dark:text-blue-300'
} as const

function chipIcon(btn: ButtonRowItem): string {
  if (btn.blockId) return btn.icon || blockIcon(btn.blockId) || 'i-lucide-panel-right-open'
  return btn.download ? 'i-lucide-download' : 'i-lucide-link'
}

/** One chip per button: its tone, icon and label, worked out here (#5532). */
const chips = computed(() => buttons.value.map((btn) => {
  const kind = btn.blockId ? 'block' : (btn.download ? 'download' : 'link')
  return { tone: CHIP_TONE[kind], icon: chipIcon(btn), label: btn.label || t('pages.untitled') }
}))
</script>

<template>
  <NodeViewWrapper data-type="button-row-block">
    <CroutonBlockFrame
      :node="node"
      :get-pos="getPos"
      :selected="selected"
      icon="i-lucide-rows-2"
      :label="t('pages.blockLibrary.buttonRow.name')"
      @delete="deleteNode"
    >

        <!-- Preview Content -->
        <div class="bg-gray-50/50 dark:bg-gray-800/30 rounded-lg border border-gray-100 dark:border-gray-700/50 overflow-hidden">
          <!-- Button previews -->
          <div v-if="hasButtons" class="flex flex-wrap items-center gap-2 px-4 py-3">
            <span
              v-for="(chip, i) in chips"
              :key="i"
              class="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-medium border"
              :class="chip.tone"
            >
              <UIcon :name="chip.icon" class="size-3" />
              {{ chip.label }}
            </span>
          </div>

          <!-- Empty placeholder -->
          <div
            v-else
            class="flex flex-col items-center justify-center gap-2 py-8 text-gray-400"
          >
            <svg class="w-8 h-8" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5">
              <rect x="3" y="3" width="18" height="6" rx="1" />
              <rect x="3" y="15" width="18" height="6" rx="1" />
            </svg>
            <span class="text-sm font-medium">{{ t('pages.blockViews.noButtons') }}</span>
          </div>
        </div>
    </CroutonBlockFrame>
  </NodeViewWrapper>
</template>
