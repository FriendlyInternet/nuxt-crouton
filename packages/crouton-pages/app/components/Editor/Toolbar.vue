<script setup lang="ts">
/**
 * PageEditor Toolbar
 *
 * One bar at the top of the page editor (#5196, #5416):
 *   back · page name · language · Ouvrir · ⋯ (status + visibility marks) · Save
 * with the Content / Settings / SEO tabs (default slot) on their own row on a
 * phone and sharing the row from @2xl. The title is the only thing that shrinks.
 *
 * - Back shows at every width when the host can close (`showClose`, the public
 *   edit drawer: emits `close`); otherwise only below @lg with `showBack`
 *   (the workspace slideover: emits `back`). There is no separate ×.
 * - « Ouvrir » is its own button (#5416): opens the public page in a new tab
 *   (drafts too; disabled for archived pages; not in create mode).
 * - The ⋯ button always shows the current status (a dot below @md, the word from
 *   @md) and the visibility icon, with aria-label `More · <status> · <visibility>`.
 *   It holds status, visibility, Preview, History (with Activité), Generate (AI)
 *   and Delete (asks first). Below `lg` it is a
 *   bottom sheet: status and visibility update in place (each with a line saying
 *   what it means), History and Preview open inside the sheet as a second screen
 *   (the host fills the `#history` / `#preview` slots; ← returns to the menu), and
 *   Generate / Delete close it. From `lg` it is a dropdown menu with
 *   status / visibility sub-menus, and History / Preview emit to the host's panels.
 * - Save carries the one "not saved yet" dot.
 *
 * @example
 * <CroutonPagesEditorToolbar
 *   :action="action"
 *   :title="currentTitle"
 *   v-model:status="state.status"
 *   v-model:visibility="state.visibility"
 *   :is-regular-page="isRegularPage"
 *   :is-saving="isSaving"
 *   :unsaved="isUnsaved"
 *   :show-close="showClose"
 *   :page-id="state.id"
 *   :public-url="publicUrl"
 *   @show-ai-generator="showAiGenerator = true"
 *   @show-preview="showPreview = true"
 *   @show-history="showHistory = true"
 *   @cancel="emit('cancel')"
 *   @delete="handleDelete"
 *   @close="emit('close')"
 * />
 */
import { ref, computed, watch, useSlots } from 'vue'
import { useBreakpoints, breakpointsTailwind } from '@vueuse/core'

type StatusColor = 'warning' | 'success' | 'error'

interface StatusConfigEntry {
  color: StatusColor
  icon: string
  label: string
}

interface VisibilityConfigEntry {
  icon: string
  label: string
}

interface ActionItem {
  key: 'preview' | 'history' | 'generate'
  label: string
  icon: string
  disabled?: boolean
  onSelect: () => void
}

interface Props {
  /** 'create' or 'update' */
  action: 'create' | 'update'
  /** The page name in the editing locale, shown truncated in the bar (#5196) */
  title?: string
  /** Current page status */
  status: string
  /** Current page visibility */
  visibility: string
  /** Whether to show the AI generator action (regular pages only) */
  isRegularPage: boolean
  /** Whether AI package is available */
  hasAi?: boolean
  /** Whether the save action is in progress */
  isSaving: boolean
  /** Something is unsaved: a loud Save carrying the one "not saved yet" dot (#4743, #5196) */
  unsaved?: boolean
  /** The host can close the editor (InlineEditor): back shows at every width and emits `close` */
  showClose?: boolean
  /** Whether to show the leading back arrow below @lg (mobile workspace slideover) */
  showBack?: boolean
  /** Current page ID (used for delete check) */
  pageId?: string | null
  /** Public URL for the open-in-public action */
  publicUrl?: string | null
  /** Locales the page can be edited in; the language menu shows only when there are 2+ */
  localeOptions?: Array<{ value: string, label: string }>
}

const props = withDefaults(defineProps<Props>(), {
  title: '',
  showClose: false,
  showBack: false,
  pageId: null,
  publicUrl: null,
  hasAi: false,
  unsaved: false,
  localeOptions: () => []
})

/** The locale all translatable fields follow (v-model:editing-locale) */
const editingLocale = defineModel<string>('editingLocale', { default: '' })

/**
 * The phone ⋯ sheet: closed, the menu, or one of its second screens (History /
 * Preview). A model so the host can close it (e.g. after restoring a version) and
 * keep its live preview running while the Preview screen shows.
 */
type MoreSheet = 'closed' | 'menu' | 'history' | 'preview'
const sheet = defineModel<MoreSheet>('sheet', { default: 'closed' })

const slots = useSlots()

const emit = defineEmits<{
  'update:status': [value: string]
  'update:visibility': [value: string]
  'show-ai-generator': []
  'show-preview': []
  'cancel': []
  'delete': []
  'close': []
  'back': []
  'reset-to-save': []
  'show-history': []
}>()

const { t } = useT()

// History reads the Activité log, so the History action only shows when that app is installed (#5025)
const hasHistory = useCroutonApps().hasApp('events')

// Phone vs laptop (#5196): ⋯ is a bottom sheet below `lg`, a dropdown menu from `lg`.
const isPhone = useBreakpoints(breakpointsTailwind).smaller('lg')

// The status / visibility choices (#2326): the toolbar owns their labels and
// icons; picking one emits the new value, the editor writes it into the record.
const statusConfig: Record<string, StatusConfigEntry> = {
  draft: { color: 'warning', icon: 'i-lucide-pencil', label: t('pages.status.draft') },
  published: { color: 'success', icon: 'i-lucide-check', label: t('pages.status.published') },
  archived: { color: 'error', icon: 'i-lucide-archive', label: t('pages.status.archived') },
}
const visibilityConfig: Record<string, VisibilityConfigEntry> = {
  public: { icon: 'i-lucide-globe', label: t('pages.visibility.public') },
  members: { icon: 'i-lucide-users', label: t('pages.visibility.members') },
  admin: { icon: 'i-lucide-shield', label: t('pages.visibility.admin') },
  scoped: { icon: 'i-lucide-key-round', label: t('pages.visibility.scoped') },
  hidden: { icon: 'i-lucide-eye-off', label: t('pages.visibility.hidden') },
}
// The ⋯ button's marks (#5416): always the current status and visibility
const statusColor = computed<StatusColor | 'neutral'>(() => statusConfig[props.status]?.color ?? 'neutral')
const statusLabel = computed(() => statusConfig[props.status]?.label ?? props.status)
// A plain 10px dot, centred inline with the globe and ⋯ (#5416); static token classes so Tailwind sees them
const statusDotClasses: Record<StatusColor | 'neutral', string> = {
  warning: 'bg-(--ui-warning)',
  success: 'bg-(--ui-success)',
  error: 'bg-(--ui-error)',
  neutral: 'bg-(--ui-text-muted)',
}
const statusDotClass = computed(() => statusDotClasses[statusColor.value])
const visibilityIcon = computed(() => visibilityConfig[props.visibility]?.icon ?? 'i-lucide-eye')
const stateLabel = computed(() => [
  t('common.more', 'More'),
  statusLabel.value,
  visibilityConfig[props.visibility]?.label ?? props.visibility,
].join(' · '))

const statusKeys = Object.keys(statusConfig)
const visibilityKeys = Object.keys(visibilityConfig)

const statusItems = computed(() => statusKeys.map(s => ({
  label: statusConfig[s]!.label,
  type: 'checkbox' as const,
  checked: s === props.status,
  onSelect: () => emit('update:status', s),
})))
const visibilityItems = computed(() => visibilityKeys.map(v => ({
  label: visibilityConfig[v]!.label,
  icon: visibilityConfig[v]!.icon,
  type: 'checkbox' as const,
  checked: v === props.visibility,
  onSelect: () => emit('update:visibility', v),
})))

const showAiAction = computed(() => props.isRegularPage && props.hasAi)
const canDelete = computed(() => props.action === 'update' && !!props.pageId)
// « Ouvrir », the bar's own button (#5416): open the public page (published or
// draft, not archived) in a new tab.
const showOpen = computed(() => !!props.publicUrl && props.action !== 'create')
const openDisabled = computed(() => props.status === 'archived')
function openPublic() {
  if (props.status !== 'archived' && props.publicUrl && typeof window !== 'undefined') {
    window.open(props.publicUrl, '_blank', 'noopener')
  }
}

// The ⋯ actions, shared by the laptop menu and the phone sheet (where Preview /
// History open a second screen instead, see sheetActionRows).
const actionItems = computed<ActionItem[]>(() => {
  const items: ActionItem[] = [
    { key: 'preview', label: t('pages.editor.preview'), icon: 'i-lucide-eye', onSelect: () => emit('show-preview') },
  ]
  if (hasHistory && props.action === 'update') {
    items.push({ key: 'history', label: t('pages.editor.history'), icon: 'i-lucide-history', onSelect: () => emit('show-history') })
  }
  if (showAiAction.value) {
    items.push({ key: 'generate', label: t('pages.editor.generate'), icon: 'i-lucide-sparkles', onSelect: () => emit('show-ai-generator') })
  }
  return items
})

// Delete keeps a guard: a nested "Delete? → confirm" step.
const deleteGroup = computed(() => [{
  label: t('common.delete'),
  icon: 'i-lucide-trash-2',
  color: 'error',
  children: [{
    label: t('pages.editor.confirmDelete'),
    icon: 'i-lucide-trash-2',
    color: 'error',
    onSelect: () => emit('delete')
  }]
}])

// Laptop ⋯ menu: status + visibility sub-menus · actions · delete
const overflowItems = computed(() => {
  const current = [
    {
      label: statusConfig[props.status]?.label ?? props.status,
      icon: statusConfig[props.status]?.icon,
      children: statusItems.value,
    },
    {
      label: visibilityConfig[props.visibility]?.label ?? props.visibility,
      icon: visibilityConfig[props.visibility]?.icon,
      children: visibilityItems.value,
    },
  ]
  const groups: any[][] = [current, actionItems.value]
  if (canDelete.value) groups.push(deleteGroup.value)
  return groups
})

// Phone ⋯ sheet: status / visibility update in place; History / Preview open a
// second screen; Generate / Delete close it; the first Delete tap only asks.
const moreOpen = computed({
  get: () => sheet.value !== 'closed',
  set: (open: boolean) => { sheet.value = open ? 'menu' : 'closed' }
})
const confirmDelete = ref(false)
watch(moreOpen, (o) => {
  if (!o) confirmDelete.value = false
})
/** History or Preview showing inside the sheet: it grows to almost full height. */
const sheetPanel = computed(() => (sheet.value === 'history' || sheet.value === 'preview') ? sheet.value : null)
const sheetPanelTitle = computed(() => {
  if (sheetPanel.value === 'history') return t('pages.editor.history')
  return props.status === 'draft' ? t('pages.editor.draftPreview') : t('pages.editor.pagePreview')
})
const drawerUi = computed(() => sheetPanel.value
  ? { content: 'h-[95dvh] max-h-[95dvh]', body: 'flex flex-col flex-1 min-h-0 gap-3' }
  : { content: 'max-h-[85dvh]', body: 'flex flex-col gap-4 min-h-0 overflow-y-auto' })

interface SheetRow {
  key: string
  label: string
  icon: string
  color: 'neutral' | 'error'
  variant: 'ghost' | 'solid'
  class?: string
  trailingIcon?: string
  disabled?: boolean
  /** false: the tap keeps the sheet open (the first Delete tap only asks) */
  closes?: boolean
  onSelect: () => void
}

// Status row: the active one solid in its colour, the others outline neutral
const sheetStatusButtons = computed(() => statusKeys.map((s) => {
  const active = s === props.status
  return {
    key: s,
    label: statusConfig[s]!.label,
    icon: statusConfig[s]!.icon,
    variant: active ? 'solid' as const : 'outline' as const,
    color: active ? statusConfig[s]!.color : 'neutral',
    closes: false,
    onSelect: () => emit('update:status', s),
  }
}))

// Visibility: each option with its one grey line; picking keeps the sheet open
const sheetVisibilityRows = computed<Array<SheetRow & { hint: string }>>(() => visibilityKeys.map(v => ({
  key: `visibility-${v}`,
  label: visibilityConfig[v]!.label,
  hint: t(`pages.visibilityHint.${v}`),
  icon: visibilityConfig[v]!.icon,
  color: 'neutral',
  variant: 'ghost',
  trailingIcon: v === props.visibility ? 'i-lucide-check' : undefined,
  closes: false,
  onSelect: () => emit('update:visibility', v),
})))

// Actions · delete (+ confirm once asked). Preview / History open their second
// screen when the host fills the slot; otherwise they emit like the laptop menu.
const sheetActionRows = computed<SheetRow[]>(() => {
  const actions: SheetRow[] = actionItems.value.map((item) => {
    const row: SheetRow = { ...item, color: 'neutral', variant: 'ghost' }
    if ((item.key === 'history' || item.key === 'preview') && slots[item.key]) {
      const panel = item.key
      row.closes = false
      row.trailingIcon = 'i-lucide-chevron-right'
      row.onSelect = () => { sheet.value = panel }
    }
    return row
  })
  return [...actions, ...deleteRows.value]
})

const deleteRows = computed<SheetRow[]>(() => {
  if (!canDelete.value) return []
  const rows: SheetRow[] = [{
    key: 'delete',
    label: t('common.delete'),
    icon: 'i-lucide-trash-2',
    color: 'error',
    variant: 'ghost',
    class: 'mt-2 border-t border-default pt-3',
    closes: false,
    onSelect: () => { confirmDelete.value = true },
  }]
  if (confirmDelete.value) {
    rows.push({
      key: 'delete-confirm',
      label: t('pages.editor.confirmDelete'),
      icon: 'i-lucide-trash-2',
      color: 'error',
      variant: 'solid',
      onSelect: () => emit('delete'),
    })
  }
  return rows
})

function pick(row: { onSelect: () => void, closes?: boolean }) {
  row.onSelect()
  if (row.closes !== false) moreOpen.value = false
}

// Save: loud while unsaved
const saveVariant = computed(() => (props.unsaved ? 'solid' : 'outline'))
const saveColor = computed(() => (props.unsaved ? 'primary' : 'neutral'))

// Back: at every width when the host can close (emits close), else below @lg only (emits back)
const showBackButton = computed(() => props.showBack || props.showClose)
const backClass = computed(() => (props.showClose ? 'shrink-0' : 'shrink-0 @lg:hidden'))
function onBack() {
  if (props.showClose) emit('close')
  else emit('back')
}

// Language menu: short code on the trigger, full name as the aria-label.
const showLanguage = computed(() => props.localeOptions.length > 1)
const currentLocale = computed(() => props.localeOptions.find(o => o.value === editingLocale.value))
const languageItems = computed(() => [
  props.localeOptions.map(o => ({
    label: o.label,
    type: 'checkbox' as const,
    checked: o.value === editingLocale.value,
    onSelect: () => { editingLocale.value = o.value }
  }))
])
</script>

<template>
  <!-- One bar (#5196, #5416): back · title · language · Ouvrir · ⋯ (status + visibility marks) · save; tabs below on a phone -->
  <div class="@container flex flex-wrap @2xl:flex-nowrap items-center gap-1 min-h-11 px-2 py-1.5 border-b border-default bg-elevated/30">
    <!-- Back — replaces the ×: every width when the host can close, else mobile workspace only -->
    <UButton
      v-if="showBackButton"
      :class="backClass"
      variant="ghost"
      color="neutral"
      icon="i-lucide-arrow-left"
      size="sm"
      :aria-label="t('common.back')"
      data-review="editor-back"
      @click="onBack"
    />

    <!-- Page name in the editing locale -->
    <span class="min-w-0 flex-1 truncate text-sm font-medium @2xl:flex-none @2xl:max-w-48" data-review="editor-title">{{ title }}</span>

    <!-- Tabs (#2114) — share the row with the controls from @2xl up; on a phone
         the slot drops to its own full-width row below (order-last + basis-full); -my-1.5 + items-end lets its underline sit on the bar's border-b (#5139). -->
    <div class="order-last basis-full min-w-0 @2xl:order-none @2xl:basis-0 @2xl:flex-1 overflow-x-auto -my-1.5 self-stretch flex items-end">
      <slot />
    </div>

    <!-- Language — icon + short code; multi-locale apps only -->
    <UDropdownMenu v-if="showLanguage" :items="languageItems" :content="{ align: 'end' }">
      <UButton
        class="shrink-0 px-1.5"
        variant="ghost"
        color="neutral"
        size="xs"
        icon="i-lucide-languages"
        :aria-label="currentLocale?.label"
      >
        <span class="uppercase">{{ editingLocale }}</span>
      </UButton>
    </UDropdownMenu>

    <!-- « Ouvrir » — its own button (#5416); not in create mode, disabled for archived pages -->
    <UButton
      v-if="showOpen"
      class="shrink-0"
      variant="ghost"
      color="neutral"
      size="xs"
      icon="i-lucide-external-link"
      :disabled="openDisabled"
      :aria-label="t('pages.editor.open')"
      data-review="editor-open"
      @click="openPublic"
    >
      <span class="hidden @md:inline">{{ t('pages.editor.open') }}</span>
    </UButton>

    <!-- ⋯ — shows the current status + visibility (#5416); a bottom sheet on a phone, a menu from lg -->
    <UButton
      v-if="isPhone"
      class="shrink-0"
      variant="ghost"
      color="neutral"
      trailing-icon="i-lucide-ellipsis-vertical"
      size="xs"
      :aria-label="stateLabel"
      data-review="editor-more"
      @click="moreOpen = true"
    >
      <span class="flex items-center gap-1" data-review="editor-status-mark"><span :class="['@md:hidden inline-block size-2.5 shrink-0 rounded-full', statusDotClass]" :data-color="statusColor" data-status-dot /><UBadge variant="subtle" size="sm" :color="statusColor" class="hidden @md:inline-flex">{{ statusLabel }}</UBadge></span>
      <UIcon :name="visibilityIcon" class="size-4" data-review="editor-visibility-mark" />
    </UButton>
    <UDropdownMenu v-else :items="overflowItems" :content="{ align: 'end' }">
      <UButton
        class="shrink-0"
        variant="ghost"
        color="neutral"
        trailing-icon="i-lucide-ellipsis-vertical"
        size="xs"
        :aria-label="stateLabel"
        data-review="editor-more"
      >
        <span class="flex items-center gap-1" data-review="editor-status-mark"><span :class="['@md:hidden inline-block size-2.5 shrink-0 rounded-full', statusDotClass]" :data-color="statusColor" data-status-dot /><UBadge variant="subtle" size="sm" :color="statusColor" class="hidden @md:inline-flex">{{ statusLabel }}</UBadge></span>
        <UIcon :name="visibilityIcon" class="size-4" data-review="editor-visibility-mark" />
      </UButton>
    </UDropdownMenu>

    <!-- Create mode: Cancel + Create -->
    <template v-if="action === 'create'">
      <UButton
        class="shrink-0"
        color="error"
        variant="ghost"
        icon="i-lucide-x"
        size="xs"
        :aria-label="t('common.cancel')"
        @click="emit('cancel')"
      />
      <UButton
        type="submit"
        class="shrink-0"
        variant="solid"
        color="primary"
        size="xs"
        icon="i-lucide-save"
        :loading="isSaving"
      >
        <span class="hidden @md:inline">{{ t('common.create') }}</span>
      </UButton>
    </template>

    <!-- With Activité (#5025, #5196): one plain Save carrying the "not saved yet" dot;
         History is a ⋯ item and Reset to last save lives in History's unsaved card. -->
    <UChip v-else-if="hasHistory" :show="unsaved" color="warning" size="sm" inset class="shrink-0" data-review="editor-not-saved">
      <UButton
        type="submit"
        class="shrink-0"
        :variant="saveVariant"
        :color="saveColor"
        size="xs"
        icon="i-lucide-save"
        :loading="isSaving"
        :aria-label="t('common.save')"
      >
        <span class="hidden @md:inline">{{ t('common.save') }}</span>
      </UButton>
    </UChip>

    <!-- Without Activité: Save split button (#4743) — dot on Save + an arrow with only Reset to last save -->
    <CroutonPagesEditorSaveSplitButton
      v-else
      :unsaved="unsaved"
      :is-saving="isSaving"
      @reset-to-save="emit('reset-to-save')"
    />

    <!-- Phone ⋯ sheet: status / visibility in place; History / Preview as a second screen -->
    <UDrawer
      v-if="isPhone"
      v-model:open="moreOpen"
      direction="bottom"
      :title="t('common.more', 'More')"
      :ui="drawerUi"
    >
      <template #body>
        <!-- Second screen: ← back to the menu, then the host's History / Preview -->
        <template v-if="sheetPanel">
          <div class="flex items-center gap-1 shrink-0">
            <UButton
              variant="ghost"
              color="neutral"
              size="sm"
              icon="i-lucide-arrow-left"
              data-review="editor-more-back"
              @click="sheet = 'menu'"
            >
              {{ sheetPanelTitle }}
            </UButton>
          </div>
          <div class="flex flex-col flex-1 min-h-0 overflow-y-auto" :data-review="`editor-more-panel-${sheetPanel}`">
            <!-- sheetPanel is 'history' or 'preview': render the host's matching slot -->
            <slot :name="sheetPanel" />
          </div>
        </template>

        <!-- Menu screen: status · visibility · actions · delete -->
        <CroutonPagesEditorMoreSheetMenu
          v-else
          :status="status"
          :status-buttons="sheetStatusButtons"
          :visibility-rows="sheetVisibilityRows"
          :action-rows="sheetActionRows"
          @pick="pick"
        />
      </template>
    </UDrawer>
  </div>
</template>
