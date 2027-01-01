<script setup lang="ts">
/**
 * The page editor's preview frame (#4622). Loaded inside an iframe by
 * CroutonPagesEditorPreviewFrame, so the public layout and the blocks see the frame's
 * own window width — their sm:/md:/lg: breakpoints follow the width the editor picked.
 *
 * The page arrives over same-origin postMessage (unsaved edits included): once mounted
 * this route posts PREVIEW_READY_TYPE to its parent, and re-renders on every page message.
 */
import { provide } from 'vue'
import type { CroutonLayoutBlockRegistry } from '@fyit/crouton-core/app/types/layout-block'
import { useSavedLayoutBlocks } from '@fyit/crouton-layout/app/composables/useSavedLayoutBlocks'
import { PREVIEW_READY_TYPE, acceptPreviewMessage, previewChrome, previewLayout } from '../../../utils/preview-frame'
import { followPaneLayout } from '../../../utils/pane-layout-edit'
import { PANE_LAYOUT_FOLLOW_KEY } from '../../../utils/pane-layout-follow-key'

definePageMeta({
  layout: 'public',
  middleware: ['auth', 'can'],
  can: 'pages:edit'
})

useSeoMeta({ robots: 'noindex, nofollow' })

// Saved blocks follow (#6081): each pane block shows the team's current saved blocks.
// Reading `rows.value` inside the function lets PaneBlock re-render when the rows arrive.
const { rows: savedRows } = useSavedLayoutBlocks({ immediate: true })
const appConfig = useAppConfig() as { croutonLayoutBlocks?: CroutonLayoutBlockRegistry }
provide(PANE_LAYOUT_FOLLOW_KEY, layout => followPaneLayout(layout, savedRows.value, appConfig.croutonLayoutBlocks ?? {}))

const page = ref<Record<string, any> | null>(null)
const locale = ref<string | undefined>(undefined)

function onMessage(event: MessageEvent) {
  const accepted = acceptPreviewMessage(event, window.location.origin)
  if (!accepted) return
  page.value = accepted.page
  locale.value = accepted.locale
}

// Tells the public layout's Nav to drop the account button inside this frame (#4701).
const pagesPreview = useState<boolean>('pagesPreview', () => false)

onMounted(() => {
  pagesPreview.value = true
  window.addEventListener('message', onMessage)
  if (window.parent && window.parent !== window) {
    window.parent.postMessage({ type: PREVIEW_READY_TYPE }, window.location.origin)
  }
})

// Follow the page's own settings the way PublicPage.vue does: its layout and its
// hideNav flag. The sign-in / account controls are always hidden in a preview.
// pageEditing is never touched, so the layout's edit drawer stays closed.
const pageLayout = useState<'default' | 'full-height' | 'full-screen'>('pageLayout', () => 'default')
const pageChrome = useState<{ hideNav: boolean, hideAuthControls: boolean }>('pageChrome', () => ({ hideNav: false, hideAuthControls: false }))

watchEffect(() => {
  pageLayout.value = previewLayout(page.value?.layout)
  pageChrome.value = previewChrome(page.value?.config)
})

onBeforeUnmount(() => {
  window.removeEventListener('message', onMessage)
  pageLayout.value = 'default'
  pageChrome.value = { hideNav: false, hideAuthControls: false }
  pagesPreview.value = false
})
</script>

<template>
  <div>
    <CroutonPagesRenderer v-if="page" :page="(page as any)" :locale="locale" />
    <div v-else class="flex items-center justify-center py-24">
      <UIcon name="i-lucide-loader-2" class="size-6 animate-spin text-muted" />
    </div>
  </div>
</template>
