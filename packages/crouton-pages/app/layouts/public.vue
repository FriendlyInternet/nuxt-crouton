<script setup lang="ts">
/**
 * Public Layout
 *
 * Layout for public-facing pages like /[team]/[slug].
 * Features a floating pill-style navigation inspired by Nuxt UI portfolio template.
 *
 * Supports three layout modes via pageLayout injection:
 * - default: Normal scrollable content with max-width and padding
 * - full-height: Fixed viewport height, content fills remaining space (for apps like bookings)
 * - full-screen: No padding, full viewport (for landing pages)
 *
 * Inline editing:
 * - A UDrawer slides up from the bottom with scale-background effect.
 * - Tree panel on the left (desktop), editor on the right.
 * - On mobile the tree is hidden, editor fills full width.
 */
import { useMediaQuery } from '@vueuse/core'

// Get page layout from shared state (set by page component via useState)
const { t } = useT()
const pageLayout = useState<'default' | 'full-height' | 'full-screen'>('pageLayout', () => 'default')

// Detect single-page mode — content starts higher (in line with the right utility pill)
const { navigation } = useNavigation()
const isSinglePage = computed(() => !navigation.value || navigation.value.length <= 1)

// Per-page chrome (set by the page route from config.hideNav): when the nav
// pill is hidden there's nothing to clear below, so content starts at the
// utility-pill height — same as single-page mode.
const pageChrome = useState<{ hideNav: boolean, hideAuthControls: boolean }>('pageChrome', () => ({ hideNav: false, hideAuthControls: false }))
const navPillHidden = computed(() => isSinglePage.value || pageChrome.value.hideNav)

// Inline editing state (shared with page route via useState)
const isEditing = useState<boolean>('pageEditing', () => false)
const editingPageId = useState<string | null>('editingPageId', () => null)

// An edit panel (crouton form panel or the page drawer) is open → messages show in the status bar (#5685)
const editPanelOpen = usePublicEditPanelOpen()

// Responsive: hide tree on mobile
const isDesktop = useMediaQuery('(min-width: 1024px)')

// Handle tree page selection
function onTreeSelect(page: any) {
  editingPageId.value = page?.id ?? null
  isCreating.value = false
}

// Create mode state
const isCreating = ref(false)
const createParentId = ref<string | null>(null)

// Ghost page state for sidebar tree
const { setGhost, clearGhost } = useGhostPage()

// Handle create from sidebar tree
function onTreeCreate(parentId?: string | null) {
  // Guard against PointerEvent being passed from @click handlers
  const resolvedParentId = (parentId && typeof parentId === 'string') ? parentId : null
  editingPageId.value = null
  createParentId.value = resolvedParentId
  isCreating.value = true
  setGhost(resolvedParentId)
}

// Handle editor save — stay in drawer, switch to editing the saved page
function handleEditorSave(page: any) {
  isCreating.value = false
  clearGhost()
  if (page?.id) {
    editingPageId.value = page.id
  }
}

// Handle editor close
function handleEditorClose() {
  isEditing.value = false
  editingPageId.value = null
  isCreating.value = false
  clearGhost()
}

// Handle editor cancel — stay in drawer, clear creation state
function handleEditorCancel() {
  editingPageId.value = null
  isCreating.value = false
  clearGhost()
}

// Handle editor delete — clear selection but keep drawer open
function handleEditorDelete() {
  editingPageId.value = null
  isCreating.value = false
}

// Drawer open state wrapping isEditing
const drawerOpen = computed({
  get: () => isEditing.value,
  set: (val: boolean) => {
    if (!val) {
      handleEditorClose()
    }
  }
})

// Refs for manual DOM update after hydration (to fix SSR mismatch)
const containerRef = ref<HTMLElement>()
const mainRef = ref<HTMLElement>()

// Skip link (WCAG 2.4.1): move focus straight to <main> instead of relying on
// the hash jump, so the router's scroll behaviour stays out of it (#4422).
function focusMain() {
  mainRef.value?.focus()
}

// Top padding: when there's no center nav pill (single page, or hidden via
// page chrome), content starts at same height as the utility pill
// Nav pill is at top-4 sm:top-6, so content aligns with it instead of clearing below it
// The crouton-pt-* class publishes the same padding as --crouton-top-offset (see <style>),
// so a photo header can pull itself up behind the nav in the server HTML — no page state, no jump.
const topPadding = computed(() => navPillHidden.value ? 'pt-4 sm:pt-6 crouton-pt-bare' : 'pt-20 sm:pt-24 crouton-pt-nav')

// Apply layout classes to DOM elements
// Needed because: 1) SSR hydration mismatch, 2) navigation between pages
function applyLayoutClasses() {
  if (!containerRef.value || !mainRef.value) return

  const container = containerRef.value
  const main = mainRef.value
  const pt = topPadding.value

  switch (pageLayout.value) {
    case 'full-height':
      container.className = 'bg-background h-screen flex flex-col overflow-hidden'
      main.className = `flex-1 overflow-hidden ${pt} px-4 sm:px-6 lg:px-8 max-w-6xl mx-auto w-full`
      break
    case 'full-screen':
      container.className = 'bg-background min-h-screen'
      // Uniform inset so a full-bleed module (kassa) breathes on every side
      // instead of touching the viewport edges. The kassa measures its own
      // top and fills to ~1rem above the bottom, so this gives symmetric gaps.
      main.className = 'p-3 sm:p-4'
      break
    default:
      // overflow-x-clip: a full-width photo header (100vw) adds no horizontal scroll;
      // clip (not hidden) keeps position: sticky working inside the page.
      container.className = 'bg-background min-h-screen overflow-x-clip'
      main.className = `max-w-6xl mx-auto px-4 sm:px-6 lg:px-8 ${pt} pb-8`
  }
}

// Apply on mount (fixes SSR hydration mismatch)
onMounted(() => {
  nextTick(applyLayoutClasses)
})

// Watch for layout changes (handles navigation between pages)
watch([pageLayout, navPillHidden], () => {
  nextTick(applyLayoutClasses)
})

// Compute layout-specific classes (used for SSR, then manually fixed after hydration)
const containerClasses = computed(() => {
  switch (pageLayout.value) {
    case 'full-height':
      return 'h-screen flex flex-col overflow-hidden'
    case 'full-screen':
      return 'min-h-screen'
    default:
      return 'min-h-screen overflow-x-clip'
  }
})

const mainClasses = computed(() => {
  const pt = topPadding.value
  switch (pageLayout.value) {
    case 'full-height':
      return `flex-1 overflow-hidden ${pt} px-4 sm:px-6 lg:px-8 max-w-3xl mx-auto w-full`
    case 'full-screen':
      return 'p-3 sm:p-4'
    default:
      return `max-w-6xl mx-auto px-4 sm:px-6 lg:px-8 ${pt} pb-8`
  }
})
</script>

<template>
  <div ref="containerRef" class="bg-background" :class="containerClasses">
    <!-- Skip link: first Tab stop, visible only when focused (#4422) -->
    <a
      href="#main-content"
      class="sr-only focus:not-sr-only focus:fixed focus:top-4 focus:left-4 focus:z-[60] focus:px-4 focus:py-2 focus:rounded-md focus:bg-default focus:text-highlighted focus:ring-2 focus:ring-primary"
      @click.prevent="focusMain"
    >{{ t('pages.nav.skipToContent') }}</a>

    <!-- Floating navigation -->
    <CroutonPagesNav />

    <!-- While an edit panel is open, messages show in the status bar, in #teleports so it draws over the panel (#5685; admin does the same, #5077/#5193) -->
    <ClientOnly>
      <Teleport v-if="editPanelOpen" to="#teleports">
        <LazyCroutonStatusBar />
      </Teleport>
    </ClientOnly>

    <!-- Page content (attributes only: applyLayoutClasses overwrites className) -->
    <main id="main-content" ref="mainRef" tabindex="-1" :class="mainClasses">
      <slot />
    </main>

    <!-- Footer (renders nothing if no footer page exists) -->
    <CroutonPagesFooter />

    <!-- Editing drawer (slides up from bottom with scale-background effect) -->
    <UDrawer
      v-model:open="drawerOpen"
      should-scale-background
      :dismissible="false"
      :handle="false"
      inset
      :ui="{ content: 'h-[85vh]' }"
    >
      <template #content>
        <div class="flex h-full">
          <!-- Tree (desktop only) -->
          <div v-if="isDesktop" class="w-72 shrink-0 overflow-y-auto border-r border-default">
            <LazyCroutonPagesWorkspaceSidebar
              :model-value="editingPageId"
              @update:model-value="editingPageId = $event"
              @select="onTreeSelect"
              @create="onTreeCreate"
            />
          </div>

          <!-- Editor -->
          <div class="flex-1 min-w-0 overflow-y-auto">
            <!-- runtime-cost-ok: the key changes when the selected page changes; the editor must rebuild so it never shows or saves the previous page's text (#4906) -->
            <LazyCroutonPagesInlineEditor
              v-if="editingPageId || isCreating"
              :key="editingPageId ?? 'create'"
              :page-id="editingPageId"
              :default-parent-id="isCreating ? createParentId : null"
              @save="handleEditorSave"
              @cancel="handleEditorCancel"
              @delete="handleEditorDelete"
              @close="handleEditorClose"
            />
            <div v-else class="flex items-center justify-center h-full text-muted">
              <div class="text-center space-y-2">
                <UIcon name="i-lucide-file-text" class="size-8 mx-auto opacity-50" />
                <p class="text-sm">{{ t('pages.workspace.selectPageToEdit') }}</p>
              </div>
            </div>
          </div>
        </div>
      </template>
    </UDrawer>
  </div>
</template>

<style>
/* Top padding as a variable — keep in step with the pt-* classes in topPadding */
.crouton-pt-nav { --crouton-top-offset: 5rem; }
.crouton-pt-bare { --crouton-top-offset: 1rem; }
@media (min-width: 640px) {
  .crouton-pt-nav { --crouton-top-offset: 6rem; }
  .crouton-pt-bare { --crouton-top-offset: 1.5rem; }
}
</style>
