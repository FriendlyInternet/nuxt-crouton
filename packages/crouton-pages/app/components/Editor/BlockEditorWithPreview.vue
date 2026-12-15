<script setup lang="ts">
import { computed, markRaw, provide, ref, watch } from 'vue'
import type * as Y from 'yjs'
import { useBreakpoints, breakpointsTailwind } from '@vueuse/core'
import { useActiveLayoutInserter } from '@fyit/crouton-layout/app/composables/useActiveLayoutInserter'
import { useLayoutTouchDrag } from '@fyit/crouton-layout/app/composables/useLayoutTouchDrag'
import { PageBlocks } from '../../editor/extensions/page-blocks'
/**
 * Page Block Editor with Preview
 *
 * Block editor with live preview panel showing rendered Nuxt UI Page components.
 * Uses tabs to switch between editor and preview.
 * Supports real-time collaboration via Yjs when yxmlFragment is provided.
 *
 * IMPORTANT: Extensions are created per-component-instance to avoid TipTap's
 * "Adding different instances of a keyed plugin" error that occurs when
 * module-level extensions are reused across editor remounts or HMR reloads.
 */
import { getBlockMenuItems } from '../../utils/block-registry'
import { contentPreviewPage } from '../../utils/preview-frame'

const { t } = useT()
const { blockName, blockDescription } = useBlockI18n()

// Get addon blocks from croutonBlocks registry (chart, map, etc.)
const { blocksList: addonBlocks } = useCroutonBlocks()

// Create extensions once per component instance, wrapped in markRaw to prevent
// Vue's reactivity system from proxying TipTap internals
// Note: enableSlashCommands is false because we use UEditorSuggestionMenu instead
const pageBlockExtensions = markRaw([
  PageBlocks.configure({
    enableSlashCommands: false,
    addonBlocks: addonBlocks.value
  })
])

/** TipTap JSON document structure */
type TipTapDoc = { type: 'doc'; content: unknown[] }

interface BlockSuggestionItem {
  type: string
  label: string
  description?: string
  icon?: string
  category?: string
  command: string
}

interface Props {
  modelValue?: string | TipTapDoc | null
  placeholder?: string
  editable?: boolean
  /** Default active tab */
  defaultTab?: 'editor' | 'preview'
  /**
   * Y.XmlFragment for real-time collaboration.
   * When provided, editor syncs to Yjs instead of using modelValue.
   */
  yxmlFragment?: Y.XmlFragment
  /**
   * Collab provider for cursor awareness (optional).
   */
  collabProvider?: { awareness: any }
  /**
   * User info for collaboration cursors.
   */
  collabUser?: { name: string; color?: string }
}

const props = withDefaults(defineProps<Props>(), {
  editable: true,
  defaultTab: 'editor'
})

const emit = defineEmits<{
  'update:modelValue': [value: string | TipTapDoc]
}>()

// Empty TipTap document - must have at least one paragraph node
const emptyDoc: TipTapDoc = { type: 'doc', content: [{ type: 'paragraph' }] }

// Helper to normalize content — parse JSON strings into TipTap doc objects
function normalizeContent(value: string | TipTapDoc | null | undefined): string | TipTapDoc {
  if (value) {
    // Parse JSON strings (content stored as stringified TipTap JSON in DB)
    if (typeof value === 'string') {
      try {
        const parsed = JSON.parse(value)
        if (parsed && typeof parsed === 'object' && parsed.type === 'doc') {
          return (!parsed.content || parsed.content.length === 0) ? emptyDoc : parsed
        }
      } catch {
        // Not JSON — return as-is (plain text or HTML)
      }
      return value
    }
    if (typeof value === 'object') {
      const doc = value as TipTapDoc
      if (!doc.content || doc.content.length === 0) {
        return emptyDoc
      }
    }
    return value
  }
  return emptyDoc
}

// Local content state - tracks the current editor content for immediate preview updates
// This avoids waiting for the v-model round-trip through parent components
const localContent = ref<string | TipTapDoc>(normalizeContent(props.modelValue))

// Sync local content when prop changes from parent
watch(() => props.modelValue, (newValue) => {
  localContent.value = normalizeContent(newValue)
})

// Two-way binding for editor - writes to both local state AND emits to parent
const content = computed({
  get: () => localContent.value,
  set: (value) => {
    // Update local state immediately for preview
    localContent.value = value
    // Also emit to parent for form state
    emit('update:modelValue', value)
  }
})

// Content the editor can't hold (#4799): the editor reports it via `content-error`
// and attaches nothing, so the page is shown read-only in the Preview instead.
// `lockedContent` carries the checked doc — with live editing on, `modelValue` is
// undefined, so `localContent` alone would leave the Preview blank.
const contentError = ref<string[] | null>(null)
const lockedContent = ref<Record<string, any> | null>(null)

function onContentError(payload: { problems: string[], content: Record<string, any> | null } | null) {
  if (payload) {
    contentError.value = payload.problems
    lockedContent.value = payload.content
    activeTab.value = 'preview'
  } else {
    contentError.value = null
    lockedContent.value = null
    activeTab.value = props.defaultTab
  }
}

const contentErrorText = computed(() => {
  if (!contentError.value) return ''
  return contentError.value.length
    ? t('pages.editor.unknownBlocksLocked', { types: contentError.value.join(', ') })
    : t('pages.editor.contentLocked')
})

// Preview page - uses local state for immediate updates; laid out at the picked width (#4688)
const previewPage = computed(() => contentPreviewPage(lockedContent.value ?? localContent.value))

// Tab state — only the Preview while the content is locked (#4799)
const activeTab = ref(props.defaultTab)
const tabItems = computed(() => {
  const preview = { label: t('pages.editor.tabPreview'), value: 'preview', icon: 'i-lucide-eye' }
  if (contentError.value) return [preview]
  return [
    { label: t('pages.editor.tabEditor'), value: 'editor', icon: 'i-lucide-edit-3' },
    preview
  ]
})

// Block suggestion items — core + addon blocks
const blockSuggestionItems = computed<BlockSuggestionItem[]>(() => {
  const coreItems = getBlockMenuItems()
    .filter(item => item.type !== 'richTextBlock')
    .map(item => ({
      type: item.type,
      label: blockName(item),
      description: blockDescription(item),
      icon: item.icon,
      category: getCategoryLabel(item.category),
      command: getInsertCommand(item.type)
    }))

  const addonItems = addonBlocks.value.map(def => ({
    type: def.type,
    label: blockName(def),
    description: blockDescription(def),
    icon: def.icon,
    category: getCategoryLabel(def.category),
    command: `insert${def.type.charAt(0).toUpperCase()}${def.type.slice(1)}`
  }))

  return [...coreItems, ...addonItems]
})

function getCategoryLabel(category: string): string {
  const labels: Record<string, string> = {
    hero: t('pages.blocks.categories.hero'),
    content: t('pages.blocks.categories.content'),
    cta: t('pages.blocks.categories.cta'),
    layout: t('pages.blocks.categories.layout')
  }
  return labels[category] || category
}

function getInsertCommand(type: string): string {
  return `insert${type.charAt(0).toUpperCase()}${type.slice(1)}`
}

// Phone « + » sheet (#5092): while a layout block is selected, the sheet lists that
// layout's blocks and a tap adds one. CroutonEditorBlocks ignores this at `lg`+.
const layoutInserter = useActiveLayoutInserter()
// Holding a sheet tile hands the finger to a drag into the layout (#5188)
const touchDrag = useLayoutTouchDrag()
const inserterOverride = computed(() => layoutInserter.active.value
  ? {
      items: layoutInserter.items.value.map(i => ({
        type: i.id,
        command: i.id,
        label: i.name,
        icon: i.icon,
        description: i.description,
        category: t('pages.workspace.blocksPanel.layoutBlocks')
      })),
      subtitle: t('pages.workspace.blocksPanel.addingToLayout'),
      choose: (item: BlockSuggestionItem) => { layoutInserter.add(item.command) },
      startDrag: (item: BlockSuggestionItem, e: PointerEvent) =>
        touchDrag.start(item.command, item.label, item.icon ?? 'i-lucide-square', e)
    }
  : null)

// Below `lg` the sheet above adds layout blocks, so a layout block drawn in this
// editor hides its inner strip (PaneBlockView injects this string key, #5092).
const sheetCanAddLayoutBlocks = useBreakpoints(breakpointsTailwind).smaller('lg')
provide('croutonPagesSheetAddsLayoutBlocks', sheetCanAddLayoutBlocks)

// Editor ref
const editorBlocksRef = ref()

// Fullscreen "focus mode": pop the editor (+preview tabs) into a fullscreen
// modal. We TELEPORT the same editor DOM into the modal (rather than mounting a
// second instance) so content, cursor and collab state are preserved.
const isFullscreen = ref(false)
const fsTargetRef = ref<HTMLElement | null>(null)

// Fullscreen toggle presentation, hoisted out of the template so the markup
// carries no inline ternaries: a labelled Done button while open, a plain
// maximize icon while collapsed.
const fsToggle = computed(() => isFullscreen.value
  ? { icon: 'i-lucide-check', color: 'primary' as const, variant: 'soft' as const, label: t('pages.editor.done', 'Done') }
  : { icon: 'i-lucide-maximize-2', color: 'neutral' as const, variant: 'ghost' as const, label: '' })


// Property panel state (managed here, not in CroutonEditorBlocks)
const selectedNode = ref<{ pos: number; node: any } | null>(null)
const isPropertyPanelOpen = ref(false)

function closePropertyPanel() {
  isPropertyPanelOpen.value = false
}

function updateBlockAttrs(attrs: Record<string, unknown>) {
  editorBlocksRef.value?.updateBlockAttrs(attrs)
}

function deleteBlock() {
  editorBlocksRef.value?.deleteSelectedBlock()
  closePropertyPanel()
}

// Expose editor utilities
defineExpose({
  get editor() {
    return editorBlocksRef.value?.editor
  },
  get selectedNode() {
    return selectedNode.value
  },
  openPropertyPanel() {
    if (selectedNode.value) {
      isPropertyPanelOpen.value = true
    }
  },
  updateBlockAttrs,
  deleteSelectedBlock() {
    return editorBlocksRef.value?.deleteSelectedBlock()
  },
  showEditor() {
    activeTab.value = 'editor'
  },
  showPreview() {
    activeTab.value = 'preview'
  }
})
</script>

<template>
  <div class="block-editor-with-preview w-full h-full flex flex-col">
    <!-- The editor body teleports into the fullscreen modal when expanded
         (same instance → content/cursor/collab preserved). -->
    <Teleport :to="fsTargetRef" :disabled="!isFullscreen || !fsTargetRef">
      <!-- Inline body renders at every size (the editor is hosted in a full-height
           Content tab now, so there's room even on mobile). It teleports into the
           fullscreen modal when the optional focus mode is toggled. -->
      <div class="flex h-full min-h-0 flex-col" :class="isFullscreen ? 'p-3' : ''">
        <!-- Content this editor can't hold (#4799): editing is off, Preview only -->
        <UAlert
          v-if="contentError"
          color="warning"
          variant="subtle"
          icon="i-lucide-triangle-alert"
          :description="contentErrorText"
          class="mb-2"
        />

        <!-- Tab buttons + fullscreen toggle -->
        <div class="flex items-center gap-2">
          <UTabs v-model="activeTab" :items="tabItems" :content="false" class="flex-1" :ui="{ indicator: 'bg-primary/10', trigger: 'data-[state=active]:text-primary' }" />
          <UButton
            :icon="fsToggle.icon"
            :color="fsToggle.color"
            :variant="fsToggle.variant"
            size="xs"
            :aria-label="fsToggle.label || t('pages.editor.fullscreen', 'Fullscreen')"
            @click="isFullscreen = !isFullscreen"
          >
            <span v-if="fsToggle.label" class="text-xs font-medium">{{ fsToggle.label }}</span>
          </UButton>
        </div>

        <!-- Editor Tab -->
        <div
          v-show="activeTab === 'editor'"
          class="flex-1 min-h-0 pt-2"
        >
          <CroutonEditorBlocks
            ref="editorBlocksRef"
            v-model="content"
            :placeholder="placeholder ?? t('pages.editor.blockPlaceholder')"
            :editable="editable"
            :extensions="pageBlockExtensions"
            :suggestion-items="blockSuggestionItems"
            :inserter-override="inserterOverride"
            :inserter-labels="{ insert: t('pages.editor.insertBlock'), search: t('pages.editor.searchBlocks'), empty: t('pages.editor.noBlocksFound') }"
            :yxml-fragment="yxmlFragment"
            :collab-provider="collabProvider"
            :collab-user="collabUser"
            content-type="json"
            class="h-full border border-default rounded-lg"
            @block:select="(node) => selectedNode = node"
            @block:edit="(node) => { selectedNode = node; isPropertyPanelOpen = true }"
            @content-error="onContentError"
          />
        </div>

        <!-- Preview Tab -->
        <div
          v-show="activeTab === 'preview'"
          class="flex-1 min-h-0 pt-2"
        >
          <div class="border border-default rounded-lg overflow-hidden h-full flex flex-col">
            <!-- Width-picking frame (#4688): the frame's own width row heads the box -->
            <CroutonPagesEditorPreviewFrame :page="previewPage" class="h-full" />
          </div>
        </div>
      </div>
    </Teleport>

    <!-- Inline placeholder shown while the editor is teleported into fullscreen -->
    <button
      v-if="isFullscreen"
      type="button"
      class="max-sm:hidden flex-1 min-h-[120px] flex items-center justify-center gap-2 rounded-lg border border-dashed border-default text-sm text-muted hover:text-default hover:border-primary transition-colors"
      @click="isFullscreen = true"
    >
      <UIcon name="i-lucide-maximize-2" class="size-4" />
      {{ t('pages.editor.editingFullscreen', 'Editing in fullscreen…') }}
    </button>

    <!-- Fullscreen modal: hosts the teleported editor -->
    <UModal v-model:open="isFullscreen" fullscreen :ui="{ content: 'bg-default' }">
      <template #content>
        <div ref="fsTargetRef" class="h-full pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)]" />
      </template>
    </UModal>

    <!-- Property Panel - Rendered at root level for proper z-index/overlay -->
    <USlideover
      v-model:open="isPropertyPanelOpen"
      :title="t('pages.editor.editBlock')"
      :ui="{ content: 'max-w-md' }"
    >
      <template #body>
        <CroutonPagesEditorBlockPropertyPanel
          v-if="selectedNode"
          :key="`block-panel-${selectedNode.pos}`"
          :node="selectedNode.node"
          @update="updateBlockAttrs"
          @delete="deleteBlock"
          @close="closePropertyPanel"
        />
      </template>
    </USlideover>
  </div>
</template>


