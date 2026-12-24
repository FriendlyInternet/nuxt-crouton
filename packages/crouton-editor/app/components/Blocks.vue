<script setup lang="ts">
/**
 * CroutonEditorBlocks
 *
 * A block-based editor built on UEditor with slash command support.
 * Supports custom NodeView blocks with property panel editing.
 * Supports real-time collaboration via Yjs when yxmlFragment is provided.
 *
 * Usage:
 * <CroutonEditorBlocks
 *   v-model="content"
 *   :extensions="[MyBlockExtension]"
 *   :suggestion-items="blockItems"
 *   content-type="json"
 * />
 *
 * With collaboration:
 * <CroutonEditorBlocks
 *   :yxml-fragment="collabFragment"
 *   :extensions="[MyBlockExtension]"
 *   content-type="json"
 * />
 */
import { ref, shallowRef, computed, onMounted, onUnmounted, watch, markRaw, toRaw } from 'vue'
import type { Editor } from '@tiptap/vue-3'
import type { Schema } from '@tiptap/pm/model'
import type { EditorSuggestionMenuItem, EditorToolbarItem } from '@nuxt/ui'
import type * as Y from 'yjs'
import {
  undoRedoGroup,
  blockTypesGroup,
  marksGroup,
  linkGroup,
  bubbleTurnIntoSlim,
  bubbleMarksSlim
} from '../utils/toolbarPresets'
import {
  buildInserterGroups,
  insertBlockFromList,
  insertTargetTransaction,
  shouldShowInsertButton
} from '../utils/block-inserter'
import type { BlockSuggestionItem as InserterItem } from '../utils/block-inserter'
import { checkEditorContent } from '../utils/content-check'
import { isMarkupString, isSameEditorDoc, toEditorDoc } from '../utils/editor-doc'
import { registerBlockInserter, unregisterBlockInserter } from '../composables/useActiveBlockInserter'
import type { ContentCheck } from '../utils/content-check'

/** A block offered by the « / » menu and the « + » insert buttons (see utils/block-inserter). */
type BlockSuggestionItem = InserterItem

/**
 * Phone-only replacement for the « + » sheet's list (#5092): the sheet lists `items`
 * with `subtitle` under the title, and choosing calls `choose(item)` instead of
 * inserting into the editor. Ignored at `lg`+.
 * With `startDrag` (#5188), a long press on a tile closes the sheet and calls
 * `startDrag(item, pointerEvent)` so the finger can drag the block somewhere.
 */
interface InserterOverride {
  items: BlockSuggestionItem[]
  subtitle?: string
  choose: (item: BlockSuggestionItem) => void
  startDrag?: (item: BlockSuggestionItem, event: PointerEvent) => void
}

/** TipTap JSON document structure */
type TipTapDoc = { type: 'doc', content: unknown[] }

interface Props {
  modelValue?: string | TipTapDoc | null
  placeholder?: string
  contentType?: 'html' | 'markdown' | 'json'
  editable?: boolean
  autofocus?: boolean | 'start' | 'end' | 'all' | number
  /** Custom TipTap extensions for blocks */
  extensions?: any[]
  /** Show the default toolbar */
  showToolbar?: boolean
  /** Show bubble toolbar on selection */
  showBubbleToolbar?: boolean
  /** Block items for the slash menu and the « + » insert buttons */
  suggestionItems?: BlockSuggestionItem[]
  /**
   * Labels for the « + » insert buttons and the phone sheet (English defaults).
   * `insert` is the buttons' aria-label and the sheet title, `search` the search
   * placeholder, `empty` the text when the search finds nothing.
   */
  inserterLabels?: { insert?: string, search?: string, empty?: string }
  /**
   * Below `lg` only: replaces the « + » sheet's list (#5092). « + » shows even with
   * no `suggestionItems`, and choosing calls `choose(item)` instead of inserting.
   */
  inserterOverride?: InserterOverride | null
  /**
   * Y.XmlFragment for real-time collaboration.
   * When provided, editor syncs to Yjs instead of using modelValue.
   * Content is stored in the Y.XmlFragment and synced via WebSocket.
   */
  yxmlFragment?: Y.XmlFragment
  /**
   * Collab provider for cursor awareness (optional).
   * Pass a crouton-collab connection (it carries `awareness`). Shows other people's
   * carets/selections via y-tiptap and shares this editor's selection while focused.
   */
  collabProvider?: { awareness?: any }
  /**
   * User info for collaboration cursors.
   */
  collabUser?: { id?: string, name: string, color?: string }
}

const props = withDefaults(defineProps<Props>(), {
  contentType: 'json',
  editable: true,
  showToolbar: true,
  showBubbleToolbar: true,
  suggestionItems: () => [],
  inserterOverride: null
})

// Dynamically load Collaboration extension if yxmlFragment is provided
const collabExtensions = ref<any[]>([])
const collabReady = ref(false)
const collabLoading = ref(false)
const lastFragmentId = ref<string | null>(null)

// ── Pre-open content check (#4799) ───────────────────────────────────────────
// TipTap empties a doc holding a node it doesn't know, and y-tiptap deletes such
// nodes straight out of the shared live copy — read-only or not. So the content
// (stored JSON or live copy) is checked against the editor's own schema first:
// live editing attaches only once it passes, and on a failure UEditor is not
// rendered at all, so nothing can be written back.
//
// The schema is kept apart from the editor so content can be re-checked after
// the editor is unmounted (one instance serves every language tab).
const editorSchema = shallowRef<Schema | null>(null)
// The last string this component emitted: the editor's own output always fits
// its schema, so typing doesn't re-parse the page on every keystroke.
let lastEmitted: unknown

// ── Stored HTML / plain text (#5615) ─────────────────────────────────────────
// Content saved before the editor stored JSON is a markup string. It is converted
// with the running editor's own schema (so images and known blocks survive), and
// put into the editor without an update event: opening never emits or saves.
const markupSource = computed(() =>
  props.contentType === 'json' && !props.yxmlFragment && isMarkupString(props.modelValue)
    ? props.modelValue
    : null
)
const converted = computed(() =>
  markupSource.value && editorSchema.value ? toEditorDoc(markupSource.value, editorSchema.value) : null
)
// What the running editor holds after the converted doc was put in (its own getJSON,
// trailing paragraph included), so UEditor's modelValue watcher sees equal content.
const fed = shallowRef<{ source: string, doc: TipTapDoc } | null>(null)

// A computed (not a watcher): when the language switches to a bad one, the same
// render that delivers the new content removes UEditor, so UEditor's own
// modelValue watcher — whose setContent would emit an emptied doc — never runs.
const contentCheck = computed<'pending' | 'ok' | ContentCheck>(() => {
  if (props.contentType !== 'json') return 'ok'
  const schema = editorSchema.value
  if (!schema) return 'pending'
  if (markupSource.value) {
    const c = converted.value
    if (!c) return 'pending'
    return c.lost ? { problems: [], attachCollab: false, doc: null } : 'ok'
  }
  const input = props.yxmlFragment ?? props.modelValue
  if (!props.yxmlFragment && input === lastEmitted) return 'ok'
  const result = checkEditorContent(schema, input)
  return result.attachCollab ? 'ok' : result
})
const contentFits = computed(() => contentCheck.value === 'ok')
const showEditor = computed(() => contentCheck.value === 'ok' || contentCheck.value === 'pending')

// In collab mode, live editing (and the remount that attaches it) waits for both the
// extension load and a passing check. Requiring collabReady too means the previous
// language's stale extensions are never re-attached during a language switch.
const collabAttach = computed(() => collabReady.value && contentFits.value)

// Live editing is still attaching (#4453): the editor that exists now holds an empty
// placeholder doc, not the page. It is hidden behind a spinner (never unmounted —
// its schema feeds the pre-open check) and kept read-only. False on a failed check,
// so a failed check never leaves a spinner turning.
const collabWaiting = computed(() => !!props.yxmlFragment && showEditor.value && !collabAttach.value)

// Template bindings for the editor, kept in script so the template stays under the
// complexity limit. Read-only until the content fits and (in collab) live editing attaches.
const editorEditable = computed(() => props.editable && contentFits.value && (!props.yxmlFragment || collabAttach.value))
const editorClass = computed(() => ['h-full', { invisible: collabWaiting.value }])
const editorAriaHidden = computed(() => collabWaiting.value || undefined)

// Key to force editor recreation when collab mode changes
// This ensures the Collaboration extension is properly initialized
const editorKey = computed(() => {
  const fragmentId = props.yxmlFragment ? 'collab' : 'local'
  const ready = props.yxmlFragment ? collabAttach.value : collabReady.value
  const readyState = ready ? 'ready' : 'loading'
  return `${fragmentId}-${readyState}`
})

// Load Collaboration extension when yxmlFragment is provided
// Guard against multiple simultaneous loads (can happen with i18n tabs)
watch(() => props.yxmlFragment, async (fragment) => {
  if (fragment) {
    // Generate a unique ID for this fragment to detect duplicate loads
    const fragmentId = (fragment as any)._item?.id?.toString() || String(Date.now())

    // Skip if we're already loading this fragment or have already loaded it
    if (collabLoading.value || lastFragmentId.value === fragmentId) {
      return
    }

    collabLoading.value = true
    collabReady.value = false
    lastFragmentId.value = fragmentId

    try {
      // Dynamically import TipTap Collaboration extension
      const { Collaboration } = await import('@tiptap/extension-collaboration')
      // Blocks a collaborator adds get a short-lived line on their left
      const { RemoteChangeHighlight } = await import('../utils/remote-change-highlight')
      const extensions: any[] = [
        Collaboration.configure({
          fragment
        }),
        RemoteChangeHighlight
      ]

      // Other people's carets/selections (#3984): crouton-collab's connection carries a
      // y-protocols-style awareness that y-tiptap's cursor plugin reads directly.
      const awareness = props.collabProvider?.awareness
      if (awareness && typeof awareness.getStates === 'function') {
        awareness.setLocalStateField('user', props.collabUser ?? { name: 'Anonymous' })
        const [{ yCursorPlugin }, { Extension }] = await Promise.all([
          import('@tiptap/y-tiptap'),
          import('@tiptap/core')
        ])
        extensions.push(Extension.create({
          name: 'croutonCollabCaret',
          addProseMirrorPlugins: () => [yCursorPlugin(awareness)]
        }))
      }

      collabExtensions.value = markRaw(extensions)
      collabReady.value = true
    } catch (e) {
      // TipTap collab extensions are provided by @fyit/crouton-collab package.
      // If that package isn't installed, this is expected and collab is simply disabled.
      console.warn('[CroutonEditorBlocks] Collaboration disabled - @fyit/crouton-collab not installed')
      if (import.meta.dev) {
        console.debug('[CroutonEditorBlocks] Dynamic import error:', e)
      }
      collabReady.value = true // Still mark ready so editor can render
    } finally {
      collabLoading.value = false
    }
  } else {
    collabExtensions.value = []
    collabReady.value = true
    lastFragmentId.value = null
  }
}, { immediate: true })

// Combine base extensions with collab extensions
const allExtensions = computed(() => {
  const base = props.extensions || []
  return collabAttach.value ? [...base, ...collabExtensions.value] : [...base]
})

// In collab mode, we don't use v-model - content syncs via Yjs
const isCollabMode = computed(() => !!props.yxmlFragment)

// StarterKit options - disable undoRedo when collaboration is enabled
// TipTap's Collaboration extension has built-in history via y-prosemirror
// that conflicts with the standard undo-redo extension
const starterKitOptions = computed(() => {
  if (isCollabMode.value) {
    return { undoRedo: false }
  }
  return {}
})

const emit = defineEmits<{
  'update:modelValue': [value: string | TipTapDoc]
  'create': [{ editor: Editor }]
  'update': [{ editor: Editor }]
  'block:select': [{ node: any, pos: number } | null]
  'block:edit': [{ node: any, pos: number }]
  /**
   * The content (stored JSON, live copy, or the language just switched to) doesn't
   * fit the editor's schema: no editor and no live editing are attached. `null` =
   * it fits again (#4799).
   */
  'content-error': [{ problems: string[], content: Record<string, any> | null } | null]
}>()

// Empty TipTap document - must have at least one paragraph node
const emptyDoc: TipTapDoc = { type: 'doc', content: [{ type: 'paragraph' }] }

// Stored markup (HTML) converted to a doc: the doc we last fed back, else the conversion.
function contentFromMarkup() {
  const c = converted.value
  if (!c || c.lost) return emptyDoc
  return fed.value?.source === markupSource.value ? fed.value.doc : c.doc
}

// JSON content: parse strings (UEditor expects objects) and never hand over an
// empty doc (TipTap needs at least one node).
function contentFromJson(raw: string | TipTapDoc): TipTapDoc {
  let val: string | TipTapDoc = raw
  if (typeof val === 'string') {
    try {
      val = JSON.parse(val) as TipTapDoc
    } catch {
      return emptyDoc
    }
  }
  if (!val?.content?.length) return emptyDoc
  return val
}

// Two-way binding for editor content
// Returns appropriate empty value based on content type
const content = computed({
  get: () => {
    if (markupSource.value) return contentFromMarkup()
    const isJson = props.contentType === 'json'
    if (props.modelValue) return isJson ? contentFromJson(props.modelValue) : props.modelValue
    // Return appropriate empty value for content type ('' for html and markdown)
    return isJson ? emptyDoc : ''
  },
  set: (value) => {
    // UEditor sends the doc back on opening (an empty paragraph added after a last
    // block that isn't one) and on every content swap (block defaults filled in).
    // Nobody typed that, so it is not an edit (#5669).
    if (props.contentType === 'json' && !props.yxmlFragment
      && isSameEditorDoc(editorSchema.value, content.value, value)) return
    const isJsonObject = props.contentType === 'json' && typeof value === 'object'
    const out = isJsonObject ? JSON.stringify(value) : value
    lastEmitted = out
    emit('update:modelValue', out)
  }
})

// Editor instance (populated via @create event)
const editorInstance = ref<Editor | null>(null)

// Unique ID for this editor instance (used to scope block-edit-request events)
const editorId = `crouton-editor-${Math.random().toString(36).slice(2, 11)}`

// State for property panel
const selectedNode = ref<{ pos: number, node: any } | null>(null)
const isPropertyPanelOpen = ref(false)

// Listen for block edit requests from NodeView components
// (They can't use provide/inject due to VueNodeViewRenderer boundary)
// IMPORTANT: Only handle events for THIS editor instance (check editorId)
function handleBlockEditRequest(event: Event) {
  const customEvent = event as CustomEvent<{ node: any, pos: number, editorId?: string }>
  const eventEditorId = customEvent.detail.editorId

  // Only handle if event has an editorId that matches this editor
  // If editorId is missing (DOM traversal failed), skip to avoid duplicate handling
  if (!eventEditorId || eventEditorId !== editorId) {
    return
  }

  selectedNode.value = { pos: customEvent.detail.pos, node: customEvent.detail.node }
  isPropertyPanelOpen.value = true
  emit('block:edit', customEvent.detail)
}

onMounted(() => {
  document.addEventListener('block-edit-request', handleBlockEditRequest)
})

onUnmounted(() => {
  document.removeEventListener('block-edit-request', handleBlockEditRequest)
})

// Handle editor creation
function handleEditorCreate(event: { editor: Editor }) {
  editorInstance.value = event.editor
  emit('create', event)
}

// UEditor declares no `create`/`update` events (only update:modelValue), and
// its internal useEditor options clobber a consumer-passed onCreate/onUpdate —
// so @create above never fires. Capture the instance from UEditor's exposed
// `editor` ref instead; the :key remount (collab extensions loading) swaps the
// template ref, so this also re-captures the recreated editor.
const ueditorRef = ref<{ editor?: unknown } | null>(null)
watch(() => ueditorRef.value?.editor, (ed) => {
  // UEditor's exposed editor comes from @nuxt/ui's own tiptap type tree, which
  // vue-tsc treats as structurally different from our @tiptap/vue-3 Editor —
  // it's the same runtime object, so cast across the duplicate type identity.
  const editor = ed as Editor | undefined
  // Keep the schema for the pre-open check (#4799). Taken from the editor UEditor
  // builds (StarterKit included), never from getSchema(allExtensions).
  if (editor?.schema) editorSchema.value = editor.schema as unknown as Schema
  if (editor && editor !== editorInstance.value) {
    handleEditorCreate({ editor })
    // A :key remount destroys this editor (#5620). TipTap emits `destroy` before it nulls
    // `extensionManager`, so clear everything bound to it in the same tick and the
    // toolbar never renders a destroyed editor. `toRaw`: the ref holds a proxy, so a
    // plain `===` is always false. An older editor's destroy leaves a newer one alone.
    editor.on('destroy', () => {
      if (toRaw(editorInstance.value) !== toRaw(editor)) return
      editorInstance.value = null
      selectedNode.value = null
      isPropertyPanelOpen.value = false
      insertBtn.value = null
    })
    editor.on('update', () => handleEditorUpdate({ editor }))
    // Share this editor's selection with the live room while it is the focused one
    // (#3984). Not cleared on blur: the owner selects text, then switches to the chat.
    const share = () => props.collabProvider?.awareness?.setEditorSelection?.({
      focused: editor.isFocused,
      fragment: props.yxmlFragment,
      state: editor.state
    })
    editor.on('selectionUpdate', share)
    editor.on('focus', share)
    // Publish this editor to a list outside it (workspace Blocks panel, #5060):
    // on mount when none is active, and on focus (the last focused wins).
    publishInserter(false)
    editor.on('focus', () => publishInserter(true))
  }
})

// UEditor hands `editable` to TipTap once, at creation (#5615): the editor is created
// read-only while the content check is pending, so pass every later change on. `false`
// = no update event. Watching the instance too covers a re-created editor (:key).
watch(
  [() => ueditorRef.value?.editor as Editor | undefined, editorEditable],
  ([ed, on]) => {
    if (ed && !ed.isDestroyed && ed.isEditable !== on) ed.setEditable(on, false)
  },
  { immediate: true }
)

// Put converted stored HTML into the running editor without an update event (#5615).
// `sync`, so the editor holds it before UEditor's own modelValue watcher runs — that
// watcher then compares equal content and does nothing.
watch(converted, (c) => {
  const ed = ueditorRef.value?.editor as Editor | undefined
  if (!c || c.lost || !ed || ed.isDestroyed) return
  ed.commands.setContent(c.doc as any, { emitUpdate: false })
  fed.value = { source: markupSource.value!, doc: ed.getJSON() as TipTapDoc }
}, { flush: 'sync' })

// The active-inserter registration for this editor (#5060). Only while editable.
const inserterId = Symbol('crouton-editor-blocks')
function publishInserter(force: boolean) {
  if (!props.editable || !props.suggestionItems?.length) return
  registerBlockInserter({
    id: inserterId,
    items: () => props.suggestionItems || [],
    editor: () => editorInstance.value as Editor | null,
    handlers: () => blockHandlers.value
  }, { force })
}
watch(() => props.editable, (editable) => {
  if (editable) publishInserter(false)
  else unregisterBlockInserter(inserterId)
})
onUnmounted(() => unregisterBlockInserter(inserterId))

// Tell the parent both ways (#4799): a failure, then `null` once content fits again.
// On a failure the editor is unmounted, so drop the stale instance (toolbar, « + »).
watch(
  () => (contentCheck.value === 'ok' || contentCheck.value === 'pending') ? null : contentCheck.value,
  (result, prev) => {
    if (result) {
      editorInstance.value = null
      selectedNode.value = null
      isPropertyPanelOpen.value = false
      emit('content-error', { problems: result.problems, content: result.doc })
    } else if (prev) {
      emit('content-error', null)
    }
  }
)

// Track selection changes to find selected block
function handleEditorUpdate(event: { editor: Editor }) {
  const editor = event.editor
  const { from } = editor.state.selection
  const $pos = editor.state.doc.resolve(from)

  // Find the nearest block node
  for (let depth = $pos.depth; depth > 0; depth--) {
    const node = $pos.node(depth)
    if (node.type.name.endsWith('Block')) {
      const pos = $pos.before(depth)
      selectedNode.value = { pos, node }
      emit('block:select', selectedNode.value)
      emit('update', event)
      return
    }
  }

  selectedNode.value = null
  emit('block:select', null)
  emit('update', event)
}

// Open property panel for selected block
function openPropertyPanel() {
  if (selectedNode.value) {
    isPropertyPanelOpen.value = true
    emit('block:edit', selectedNode.value)
  }
}

// Close property panel
function closePropertyPanel() {
  isPropertyPanelOpen.value = false
}

// Find the block at `pos`; if the position is stale (e.g. document changed), fall back to
// the first block of the same type. Best-effort: might pick the wrong block if several exist.
function locateBlock(doc: any, pos: number, expectedType: string | undefined) {
  const node = doc.nodeAt(pos)
  if (node && !node.isText && node.type.name === expectedType) return { node, pos }
  let found: { node: any, pos: number } | null = null
  doc.descendants((n: any, p: number) => {
    if (found) return false
    if (n.type.name !== expectedType) return true
    found = { node: n, pos: p }
    return false
  })
  return found as { node: any, pos: number } | null
}

// Update block attributes
function updateBlockAttrs(attrs: Record<string, unknown>) {
  if (!editorInstance.value || !selectedNode.value) return

  const { pos, node: originalNode } = selectedNode.value
  const expectedType = originalNode?.type?.name

  // Get fresh state from editor (important for collaborative editing where state can change)
  const view = editorInstance.value.view
  const state = view.state

  try {
    const located = locateBlock(state.doc, pos, expectedType)
    if (!located) {
      console.warn('[CroutonEditorBlocks] Cannot update attrs: block not found in document')
      return
    }
    const { node, pos: actualPos } = located

    // Use TipTap's chain for reliable NodeView updates
    // setNodeSelection ensures the block is selected, updateAttributes applies the change
    editorInstance.value
      .chain()
      .setNodeSelection(actualPos)
      .updateAttributes(expectedType, attrs)
      .run()

    // Update selectedNode with the correct position
    selectedNode.value = { pos: actualPos, node }
  } catch (error) {
    // Position errors can occur during collaborative editing when document changes
    console.warn('[CroutonEditorBlocks] Failed to update block attrs (document may have changed):', error)
  }
}

// Delete selected block
function deleteSelectedBlock() {
  if (!editorInstance.value || !selectedNode.value) return

  const { pos } = selectedNode.value
  editorInstance.value.chain()
    .focus()
    .setNodeSelection(pos)
    .deleteSelection()
    .run()

  selectedNode.value = null
  isPropertyPanelOpen.value = false
}

// Convert block items to suggestion menu items with handlers.
// Grouping is shared with the phone sheet (buildInserterGroups) so both lists match.
const suggestionMenuItems = computed<EditorSuggestionMenuItem[][]>(() => {
  if (!props.suggestionItems?.length) return []

  // Build menu structure
  const result: EditorSuggestionMenuItem[][] = []

  for (const { category, items } of buildInserterGroups(props.suggestionItems)) {
    const group: EditorSuggestionMenuItem[] = [
      { type: 'label', label: category }
    ]

    for (const item of items) {
      group.push({
        label: item.label,
        icon: item.icon,
        // Use custom kind that maps to our handler
        kind: item.command as any
      })
    }

    result.push(group)
  }

  return result
})

// Custom handlers for block insertion
// These are passed to UEditor and used by UEditorSuggestionMenu
// Format: { [kind]: { execute: (editor) => chain, isActive?: (editor) => boolean } }
const blockHandlers = computed(() => {
  const handlers: Record<string, { execute: (editor: Editor) => any, isActive?: (editor: Editor) => boolean }> = {}

  for (const item of props.suggestionItems || []) {
    handlers[item.command] = {
      execute: (editor: Editor) => {
        // Try to call the registered command on the editor
        // Primary: use the specified command name (e.g., 'insertFaqBlock')
        let command = (editor.commands as any)[item.command]

        // Fallback: if command not found, try the standard insert prefix pattern
        // e.g., 'faqBlock' → 'insertFaqBlock' (handles stale command name mappings)
        if (!command && item.command.endsWith('Block')) {
          const insertCmd = 'insert' + item.command.charAt(0).toUpperCase() + item.command.slice(1)
          command = (editor.commands as any)[insertCmd]
        }

        if (command) {
          command()
        }
        // Return a chain for compatibility with UEditor handler system
        return editor.chain().focus()
      },
      isActive: (editor: Editor) => {
        // Check if this block type is currently selected
        return editor.isActive(item.type)
      }
    }
  }

  return handlers
})

// ── « + » insert buttons (#4614) ──
// A round « + » next to the cursor on an empty line, and one leading the toolbar.
// Below `lg` they open a bottom sheet with the block list; at `lg`+ the « / » popup.
const labels = computed(() => ({
  insert: props.inserterLabels?.insert || 'Insert block',
  search: props.inserterLabels?.search || 'Search blocks…',
  empty: props.inserterLabels?.empty || 'No blocks found'
}))

// Same breakpoint as the workspace (Tailwind `lg`, useBreakpoints().smaller('lg'))
const isSmallScreen = ref(false)
let smallScreenQuery: MediaQueryList | null = null
function onSmallScreenChange() {
  isSmallScreen.value = !!smallScreenQuery?.matches
}
onMounted(() => {
  smallScreenQuery = window.matchMedia('(max-width: 1023.98px)')
  onSmallScreenChange()
  smallScreenQuery.addEventListener('change', onSmallScreenChange)
})
onUnmounted(() => smallScreenQuery?.removeEventListener('change', onSmallScreenChange))

const editorWrapRef = ref<HTMLElement | null>(null)
const insertBtn = ref<{ top: number, left: number } | null>(null)
const INSERT_BTN_SIZE = 32

function updateInsertButton(editor: Editor | null, focused?: boolean) {
  const wrap = editorWrapRef.value
  if (!editor || !wrap || editor.isDestroyed || !props.suggestionItems?.length) {
    insertBtn.value = null
    return
  }
  const show = shouldShowInsertButton(editor.state, {
    editable: props.editable && editor.isEditable,
    focused: focused ?? editor.view.hasFocus()
  })
  if (!show) {
    insertBtn.value = null
    return
  }
  try {
    const coords = editor.view.coordsAtPos(editor.state.selection.from)
    const rect = wrap.getBoundingClientRect()
    insertBtn.value = {
      top: (coords.top + coords.bottom) / 2 - rect.top - INSERT_BTN_SIZE / 2,
      left: coords.left - rect.left + 6
    }
  } catch {
    insertBtn.value = null
  }
}

// Re-place the empty-line « + » whenever the editor changes, focuses, blurs or scrolls
let detachInsertListeners: (() => void) | null = null
watch(editorInstance, (ed) => {
  detachInsertListeners?.()
  detachInsertListeners = null
  // The ref unwraps the Editor class type; it is the same runtime object
  const editor = ed as Editor | null
  if (!editor) return
  const refresh = () => updateInsertButton(editor)
  const onBlur = () => updateInsertButton(editor, false)
  const onFocus = () => updateInsertButton(editor, true)
  editor.on('transaction', refresh)
  editor.on('selectionUpdate', refresh)
  editor.on('focus', onFocus)
  editor.on('blur', onBlur)
  const scroller = editor.view.dom.parentElement
  scroller?.addEventListener('scroll', refresh, { passive: true })
  detachInsertListeners = () => {
    editor.off('transaction', refresh)
    editor.off('selectionUpdate', refresh)
    editor.off('focus', onFocus)
    editor.off('blur', onBlur)
    scroller?.removeEventListener('scroll', refresh)
  }
})
onUnmounted(() => detachInsertListeners?.())

const drawerOpen = ref(false)
const inserterQuery = ref('')
// The phone-only override (#5092): null at `lg`+ or when unset, so today's sheet applies
const override = computed(() => isSmallScreen.value && props.inserterOverride ? props.inserterOverride : null)
const inserterGroups = computed(() => buildInserterGroups(override.value?.items ?? props.suggestionItems ?? [], inserterQuery.value))
watch(drawerOpen, (open) => {
  if (!open) inserterQuery.value = ''
})

/** Shared by both « + » buttons. */
function openInserter() {
  const editor = editorInstance.value as Editor | null
  if (!editor) return
  if (override.value) {
    editor.commands.blur()
    drawerOpen.value = true
    return
  }
  if (!props.suggestionItems?.length) return
  if (isSmallScreen.value) {
    // Close the keyboard; the selection stays in editor.state. The target line is only
    // made when a row is chosen, so closing the sheet leaves the document untouched.
    editor.commands.blur()
    drawerOpen.value = true
    return
  }
  // Computer: move to an empty line, then type « / » so the usual popup opens there
  const tr = insertTargetTransaction(editor.state)
  if (tr) editor.view.dispatch(tr)
  editor.chain().focus().insertContent('/').run()
}

function chooseFromSheet(item: BlockSuggestionItem) {
  const editor = editorInstance.value as Editor | null
  if (override.value) {
    override.value.choose(item)
  } else {
    if (!editor) return
    insertBlockFromList(editor, item, blockHandlers.value)
  }
  drawerOpen.value = false
  inserterQuery.value = ''
}

// A long press on a sheet tile (#5188): close the sheet, hand the finger to the drag
function holdFromSheet(item: BlockSuggestionItem, event: PointerEvent) {
  drawerOpen.value = false
  inserterQuery.value = ''
  override.value?.startDrag?.(item, event)
}

// Base toolbar items - computed to conditionally include undo/redo
// In collab mode, undo/redo is handled by y-prosemirror which doesn't
// register the same commands, so we hide the buttons to avoid errors
const toolbarItems = computed<EditorToolbarItem[][]>(() => {
  const items: EditorToolbarItem[][] = []

  // « + » insert button leads the bar when there are blocks to insert (#4614)
  if (props.editable && (props.suggestionItems?.length || override.value)) {
    items.push([{
      'icon': 'i-lucide-plus',
      'tooltip': { text: labels.value.insert },
      'aria-label': labels.value.insert,
      'onClick': () => openInserter()
    } as EditorToolbarItem])
  }

  // Only include undo/redo when NOT in collab mode — and only once the bound editor has the
  // command: leaving collab flips isCollabMode before the :key remount swaps the editor, and
  // a collab editor has no `undo`, so the toolbar would throw on it (#5620).
  if (!isCollabMode.value && typeof editorInstance.value?.commands?.undo === 'function') {
    items.push(undoRedoGroup)
  }

  // Formatting groups (always shown) — composed from shared presets
  items.push(blockTypesGroup, marksGroup, linkGroup)

  return items
})

// Bubble toolbar items — composed from shared presets
const bubbleToolbarItems: EditorToolbarItem[][] = [
  bubbleTurnIntoSlim,
  bubbleMarksSlim,
  linkGroup
]

// Expose editor instance and utilities
defineExpose({
  editor: editorInstance,
  editorId,
  selectedNode,
  isPropertyPanelOpen,
  isCollabMode,
  openPropertyPanel,
  closePropertyPanel,
  updateBlockAttrs,
  deleteSelectedBlock,
  openInserter
})
</script>

<template>
  <div
    class="crouton-editor-blocks h-full flex flex-col overflow-hidden"
    :class="{ 'crouton-insert-visible': !!insertBtn }"
    :data-editor-id="editorId"
  >
    <!-- Toolbar using captured editor instance -->
    <UEditorToolbar
      v-if="editorInstance && showToolbar"
      :editor="(editorInstance as any)"
      :items="toolbarItems"
      :class="{ invisible: collabWaiting }"
      class="border-b border-default px-2 py-1.5 flex-shrink-0 flex-nowrap overflow-x-auto overscroll-x-contain touch-pan-x"
      :ui="{ group: 'shrink-0' }"
    />

    <!-- Editor with slash command suggestion menu -->
    <!-- In collab mode, content syncs via Yjs, not v-model -->
    <!-- Key forces recreation when collab extensions load -->
    <!-- Not rendered when the content doesn't fit the schema (#4799): an unmounted
       editor can never write an emptied doc back. The toolbar goes too, because
       the failure watcher clears editorInstance. -->
    <!-- While live editing attaches (#4453) the editor is hidden with `invisible`, not
       v-if: it must stay mounted because its schema feeds the pre-open check. A
       spinner covers the wait, and the toolbar is hidden too (it keeps its height). -->
    <div
      v-if="showEditor"
      ref="editorWrapRef"
      class="relative flex-1 min-h-0"
    >
      <!-- Empty-line « + » (#4614): no breakpoint class — it must show on phones.
         pointerdown.prevent keeps the editor focused so the tap reaches click. -->
      <UButton
        v-if="insertBtn"
        icon="i-lucide-plus"
        color="primary"
        variant="outline"
        size="sm"
        square
        class="crouton-insert-btn rounded-full absolute z-10"
        :style="{ top: `${insertBtn.top}px`, left: `${insertBtn.left}px` }"
        :aria-label="labels.insert"
        @pointerdown.prevent
        @mousedown.prevent
        @click="openInserter"
      />
      <div
        v-if="collabWaiting"
        class="absolute inset-0 flex items-center justify-center"
        role="status"
      >
        <UIcon
          name="i-lucide-loader-2"
          class="size-6 animate-spin text-muted"
        />
      </div>
      <!-- The scroll area keeps a stable scrollbar gutter (#5628): a layout box's height follows
           its width, so with a classic scrollbar the page could otherwise flip between two widths forever. -->
      <UEditor
        ref="ueditorRef"
        v-slot="{ editor, handlers }"
        :key="editorKey"
        v-model="(content as any)"
        :content-type="contentType"
        :placeholder="placeholder"
        :editable="editorEditable"
        :autofocus="autofocus"
        :starter-kit="(starterKitOptions as any)"
        :extensions="allExtensions"
        :handlers="(blockHandlers as any)"
        :class="editorClass"
        :aria-hidden="editorAriaHidden"
        :ui="{
          root: 'h-full flex flex-col',
          content: 'flex-1 min-h-0 p-4 pl-10 prose prose-sm dark:prose-invert max-w-none overflow-auto [scrollbar-gutter:stable]'
        }"
        @create="handleEditorCreate as any"
        @update="handleEditorUpdate as any"
      >
        <!-- Global drag handle for all blocks -->
        <UEditorDragHandle
          v-if="editable"
          v-slot="{ ui, onClick }"
          :editor="editor"
        >
          <!-- Plus button to add blocks -->
          <UButton
            icon="i-lucide-plus"
            color="neutral"
            variant="ghost"
            size="xs"
            :class="ui.handle()"
            @click="(e: MouseEvent) => {
              e.stopPropagation()
              const selected = onClick()
              if (suggestionMenuItems.length > 0) {
                handlers.suggestion?.execute(editor, { pos: selected?.pos }).run()
              }
            }"
          />
          <!-- Drag grip -->
          <UButton
            icon="i-lucide-grip-vertical"
            color="neutral"
            variant="ghost"
            size="xs"
            :class="ui.handle()"
          />
        </UEditorDragHandle>

        <!-- Slash command menu for block insertion -->
        <UEditorSuggestionMenu
          v-if="suggestionMenuItems.length > 0"
          :editor="editor"
          :items="suggestionMenuItems"
        />

        <!-- Bubble toolbar on text selection -->
        <UEditorToolbar
          v-if="showBubbleToolbar"
          :editor="editor"
          :items="bubbleToolbarItems"
          layout="bubble"
          :should-show="({ view, state }: any) => {
            if (!view.docView) return false
            const { selection } = state
            return view.hasFocus() && !selection.empty
          }"
        />
      </UEditor>
    </div>

    <!-- Phone block list (#4614): opened by the « + » buttons below `lg` -->
    <UDrawer
      v-model:open="drawerOpen"
      direction="bottom"
      :title="labels.insert"
      :close="true"
      :ui="{ content: 'max-h-[85dvh]', body: 'flex flex-col gap-3 min-h-0 overflow-y-auto' }"
    >
      <template #body>
        <p
          v-if="override?.subtitle"
          class="text-sm text-muted"
        >
          {{ override.subtitle }}
        </p>
        <UInput
          v-model="inserterQuery"
          icon="i-lucide-search"
          :placeholder="labels.search"
          :aria-label="labels.search"
          class="w-full"
        />
        <CroutonEditorInserterList
          :groups="inserterGroups"
          :empty-label="labels.empty"
          :holdable="!!override?.startDrag"
          @choose="chooseFromSheet"
          @hold="holdFromSheet"
        />
      </template>
    </UDrawer>

    <!-- Property Panel Slot -->
    <slot
      name="property-panel"
      :selected-node="selectedNode"
      :is-open="isPropertyPanelOpen"
      :close="closePropertyPanel"
      :update-attrs="updateBlockAttrs"
      :delete-block="deleteSelectedBlock"
    >
      <!-- Default: no property panel, consumer provides via slot -->
    </slot>
  </div>
</template>

<style>
/* Other people's carets (y-tiptap yCursorPlugin, #3984). Rendered inside the
   ProseMirror DOM, so this block stays unscoped. Colour comes inline per user. */
.ProseMirror-yjs-cursor {
  position: relative;
  margin: 0 -1px;
  border-left: 2px solid;
  word-break: normal;
  pointer-events: none;
}

.ProseMirror-yjs-cursor > div {
  position: absolute;
  bottom: 100%;
  left: -2px;
  padding: 0 0.375rem;
  border-radius: 0.25rem 0.25rem 0.25rem 0;
  color: white;
  font-size: 0.75rem;
  line-height: 1.25rem;
  font-weight: 500;
  white-space: nowrap;
  user-select: none;
}

/* While the empty-line « + » shows, move the placeholder hint past it (#4614) */
.crouton-insert-visible .ProseMirror :is(p, h1, h2, h3, h4, h5, h6).is-empty::before {
  margin-inline-start: 2.5rem;
}

/* Block selection styling */
.crouton-editor-blocks :deep(.ProseMirror-selectednode) {
  outline: 2px solid var(--ui-primary);
  outline-offset: 2px;
  border-radius: 0.5rem;
}

/* Block wrapper in editor */
.crouton-editor-blocks :deep(.block-wrapper) {
  position: relative;
  margin: 1rem 0;
}

.crouton-editor-blocks :deep(.block-wrapper:hover .block-actions) {
  opacity: 1;
}

.crouton-editor-blocks :deep(.block-actions) {
  position: absolute;
  top: 0.5rem;
  right: 0.5rem;
  opacity: 0;
  transition: opacity 0.2s;
}

/* Remote changes (collab): a block someone else added gets a thin primary line on its left for ~2s, then the line fades */
.crouton-remote-new { position: relative }
.crouton-remote-new::before { content: ''; position: absolute; top: 0; bottom: 0; left: -0.75rem; width: 2px; border-radius: 1px; background: var(--ui-primary); opacity: 1; transition: opacity .6s ease-out; pointer-events: none }
.crouton-remote-fading::before { opacity: 0 }
/* Reduced motion: the line still shows, it just goes without the fade */
@media (prefers-reduced-motion: reduce) {
  .crouton-remote-new::before { transition: none }
}
</style>
