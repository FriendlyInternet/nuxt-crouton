<script setup lang="ts">
/**
 * CroutonWorkspaceLayout - Reusable split-panel workspace shell
 *
 * Provides the shared layout and state management for page-level workspaces:
 * - Resizable sidebar (UDashboardPanel) + content panel
 * - Selection state machine (view → create → edit)
 * - URL query param sync (?item=<id>)
 * - Mobile: sidebar only, content opens in USlideover
 * - Keyboard shortcuts (N to create, / to search)
 * - Leave guard (#5740): content calls `useWorkspaceLeaveGuard({ hasChanges, save, label })`;
 *   select, create, close, the slide-over dismissal and a parent v-model change then ask
 *   first and change nothing on no. `select`/`create`/`onClose` return Promise<boolean>;
 *   with no guard registered they act at once, as before.
 *
 * Consumers provide their own sidebar and content via slots.
 * Used by crouton-pages workspace and crouton-flow workspace.
 *
 * @example
 * <CroutonWorkspaceLayout
 *   query-param="page"
 *   title="Pages"
 *   v-model="selectedPageId"
 * >
 *   <template #sidebar-actions>
 *     <UButton icon="i-lucide-plus" @click="..." />
 *   </template>
 *   <template #sidebar="{ selectedId, onSelect, onCreate }">
 *     <MySidebar @select="onSelect" @create="onCreate" />
 *   </template>
 *   <template #content="{ selectedId, mode, sessionKey }">
 *     <!-- MyEditor calls useWorkspaceLeaveGuard(...) to ask before the item changes -->
 *     <MyEditor :key="sessionKey" :item-id="selectedId" />
 *   </template>
 * </CroutonWorkspaceLayout>
 *
 * sessionKey changes on select, on create, and when a create is saved — not when an existing item is saved.
 */
import { provide } from 'vue'
import { breakpointsTailwind, onKeyStroke } from '@vueuse/core'
import { createWorkspaceGuards, workspaceLeaveGuardKey } from '../utils/workspace-leave-guard'

interface Props {
  /** v-model for selected item ID */
  modelValue?: string | null
  /** UDashboardPanel id for sidebar */
  sidebarId?: string
  /** URL query param name for selection persistence */
  queryParam?: string
  /** Navbar title */
  title?: string
  /** Default sidebar size as % */
  sidebarSize?: number
  /** Min sidebar size as % */
  sidebarMinSize?: number
  /** Max sidebar size as % */
  sidebarMaxSize?: number
  /** Enable N keyboard shortcut for create */
  createShortcut?: boolean
  /** Enable / keyboard shortcut for search */
  searchShortcut?: boolean
  /**
   * The content slot renders its OWN mobile back affordance (via the `onClose`
   * slot prop), so the shell must NOT render its default back bar. Used by the
   * pages workspace, which folds the back arrow into its editor toolbar. Flow
   * leaves this false and keeps the shared back bar.
   */
  contentProvidesBack?: boolean
}

const props = withDefaults(defineProps<Props>(), {
  modelValue: null,
  sidebarId: 'workspace-sidebar',
  queryParam: 'item',
  title: '',
  sidebarSize: 25,
  sidebarMinSize: 15,
  sidebarMaxSize: 40,
  createShortcut: true,
  searchShortcut: true,
  contentProvidesBack: false,
})

const emit = defineEmits<{
  'update:modelValue': [id: string | null]
}>()

const route = useRoute()
const router = useRouter()

// Selection state
const selectedId = ref<string | null>(props.modelValue)
const mode = ref<'view' | 'create' | 'edit'>('view')
const sessionKey = ref(0)

// Leave guard (#5740): content registers here; every change of the shown item asks first
const guards = createWorkspaceGuards()
provide(workspaceLeaveGuardKey, guards.scope)

// Sync with v-model — a change the content refused is emitted back to the parent
watch(() => props.modelValue, (newVal) => {
  if (newVal !== selectedId.value) {
    void guards.request(() => {
      selectedId.value = newVal
      if (newVal) {
        mode.value = 'edit'
      }
    }).then((ok) => {
      if (!ok) emit('update:modelValue', selectedId.value)
    })
  }
})

watch(selectedId, (newVal) => {
  emit('update:modelValue', newVal)
})

// Initialize from URL query
onMounted(() => {
  const id = route.query[props.queryParam] as string | undefined
  if (id) {
    selectedId.value = id
    mode.value = 'edit'
  }
})

// Sync URL when selection changes
watch(selectedId, (newId) => {
  const query = { ...route.query }
  if (newId) {
    query[props.queryParam] = newId
  } else {
    delete query[props.queryParam]
  }
  router.replace({ query })
})

// State machine handlers — passed to slots as callbacks.
// select/create/close ask the registered guards first; resolve whether the change happened.
function handleSelect(item: any): Promise<boolean> {
  return guards.request(() => {
    selectedId.value = typeof item === 'string' ? item : item.id
    mode.value = 'edit'
    sessionKey.value++
  })
}

function handleCreate(): Promise<boolean> {
  return guards.request(() => {
    selectedId.value = null
    mode.value = 'create'
    sessionKey.value++
  })
}

function handleSave(savedItem?: any) {
  if (savedItem?.id) {
    const wasCreate = mode.value === 'create'
    selectedId.value = savedItem.id
    mode.value = 'edit'
    // A new item that became a saved one starts a fresh session, so an editor keyed on
    // sessionKey remounts and joins the saved item's live room (#5463). Saving an
    // existing item keeps the session — no remount.
    if (wasCreate) sessionKey.value++
  }
}

function handleDelete() {
  selectedId.value = null
  mode.value = 'view'
}

// Leaving create mode (a new item's ✕) asks the guards too (#5775); outside create mode: false, nothing asked.
function handleCancel(): Promise<boolean> {
  if (mode.value !== 'create') return Promise.resolve(false)
  return guards.request(() => {
    mode.value = 'view'
    selectedId.value = null
  })
}

// Show content panel?
const showContent = computed(() =>
  mode.value === 'create' || (mode.value === 'edit' && !!selectedId.value)
)

// Mobile handling
const breakpoints = useBreakpoints(breakpointsTailwind)
const isMobile = breakpoints.smaller('lg')

const isContentPanelOpen = computed({
  get: () => showContent.value,
  // Stays open until the guards said yes (the getter follows showContent)
  set: (value: boolean) => {
    if (!value) void handleClose()
  }
})

// Sidebar ref for keyboard shortcuts
const sidebarRef = ref<{ focusSearch?: () => void } | null>(null)

// Keyboard shortcuts
onKeyStroke('n', (e) => {
  if (!props.createShortcut) return
  const target = e.target as HTMLElement
  const isInput = target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable
  if (!isInput && !showContent.value) {
    e.preventDefault()
    void handleCreate()
  }
})

onKeyStroke('/', (e) => {
  if (!props.searchShortcut) return
  const target = e.target as HTMLElement
  const isInput = target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable
  if (!isInput) {
    e.preventDefault()
    sidebarRef.value?.focusSearch?.()
  }
})

// Close/deselect — collapses the detail (mobile: closes the slideover) and
// returns to the sidebar list. Exposed to the content slot so a consumer can
// render its own back affordance inside the detail (see contentProvidesBack).
function handleClose(): Promise<boolean> {
  return guards.request(() => {
    selectedId.value = null
    mode.value = 'view'
  })
}

// Slot props bundle — reused across desktop and mobile content
const contentSlotProps = computed(() => ({
  selectedId: selectedId.value,
  mode: mode.value,
  sessionKey: sessionKey.value,
  onSave: handleSave,
  onDelete: handleDelete,
  onCancel: handleCancel,
  onClose: handleClose,
}))

const sidebarSlotProps = computed(() => ({
  selectedId: selectedId.value,
  mode: mode.value,
  onSelect: handleSelect,
  onCreate: handleCreate,
}))

// Expose for programmatic control
defineExpose({
  select: handleSelect,
  create: handleCreate,
  focusSearch: () => sidebarRef.value?.focusSearch?.(),
  selectedId: readonly(selectedId),
  mode: readonly(mode),
})
</script>

<template>
  <!-- Panel 1: Resizable sidebar -->
  <!-- sidebar root fills the panel under its navbar (not h-full, which overflows by the navbar's height); its last element gets the pill space (#4571) -->
  <!-- data-crouton-fill: keep the admin layout's fixed box on phones (#4594) -->
  <UDashboardPanel
    :id="sidebarId"
    data-crouton-fill
    class="[&>:last-child]:flex-1 [&>:last-child]:min-h-0 [&>:last-child>:last-child]:pb-[var(--crouton-pill-space,0px)]"
    :default-size="sidebarSize"
    :min-size="sidebarMinSize"
    :max-size="sidebarMaxSize"
    resizable
  >
    <UDashboardNavbar :title="title">
      <template #leading>
        <UDashboardSidebarCollapse class="hidden lg:flex" />
      </template>

      <template #right>
        <slot name="sidebar-actions" v-bind="sidebarSlotProps" />
      </template>
    </UDashboardNavbar>

    <slot name="sidebar" v-bind="sidebarSlotProps" />
  </UDashboardPanel>

  <!-- Panel 2: Content (desktop) -->
  <UDashboardPanel :id="`${sidebarId}-content`" class="hidden lg:flex">
    <template v-if="showContent">
      <slot name="content" v-bind="contentSlotProps" />
    </template>

    <slot v-else name="empty" v-bind="sidebarSlotProps">
      <div class="flex-1 flex items-center justify-center text-muted">
        <div class="text-center">
          <UIcon name="i-lucide-mouse-pointer-click" class="size-12 mb-3 opacity-30" />
          <p class="text-sm">{{ $t('workspace.selectItem') }}</p>
          <p class="text-xs text-muted mt-1">{{ $t('workspace.pressNToCreate') }}</p>
        </div>
      </div>
    </slot>
  </UDashboardPanel>

  <!-- Mobile: Slideover for content -->
  <ClientOnly>
    <USlideover v-if="isMobile" v-model:open="isContentPanelOpen" side="right">
      <template #content>
        <!-- pb: the slideover ends above the user pill on phones (--crouton-pill-space, set by the pill, #5077) -->
        <div class="flex h-full flex-col pb-(--crouton-pill-space)">
          <!-- Back bar: the full-screen slideover leaves no tappable backdrop,
               so this is the only way to dismiss the detail and return to the
               sidebar list. Skipped when the content renders its own back
               affordance (contentProvidesBack) via the onClose slot prop. -->
          <div
            v-if="!contentProvidesBack"
            class="flex items-center gap-1.5 shrink-0 px-2 py-1.5 border-b border-default bg-elevated/30"
          >
            <UButton
              variant="ghost"
              color="neutral"
              icon="i-lucide-arrow-left"
              size="sm"
              :aria-label="$t('common.back')"
              @click="isContentPanelOpen = false"
            />
            <span v-if="title" class="text-sm font-medium text-muted truncate">{{ title }}</span>
          </div>

          <div class="flex-1 min-h-0 overflow-hidden">
            <slot
              v-if="showContent"
              name="content"
              v-bind="contentSlotProps"
            />
          </div>
        </div>
      </template>
    </USlideover>
  </ClientOnly>
</template>