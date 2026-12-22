<script setup lang="ts">
/**
 * Button Row Block Public Renderer
 *
 * Renders a row of link and download buttons in read-only mode.
 * Each button is a file download, a link (internal/external), or (#5532) a button that
 * opens a layout block (`btn.blockId`) in the side panel via the lazy
 * `CroutonLayoutBlockPanel` — mounted only after the first tap, keyed by the tapped
 * button, so a page loads no layout code or block data until then.
 *
 * NOTE: This component must NOT use top-level await (no async setup).
 * It is rendered via dynamic <component :is> inside BlockContent.vue
 * which has no <Suspense> boundary.
 */
import type { ButtonRowBlockAttrs, ButtonRowItem } from '../../../types/blocks'

interface Props {
  attrs: ButtonRowBlockAttrs
}

const props = defineProps<Props>()
const { t } = useT()

// Resolves a button's pageId to its canonical (nested, localized) URL.
const { resolve: resolvePageUrl } = usePageLink()

const buttons = computed<ButtonRowItem[]>(() => {
  const raw = props.attrs.buttons
  if (Array.isArray(raw)) return raw
  if (typeof raw === 'string') {
    try { return JSON.parse(raw) }
    catch { return [] }
  }
  return []
})

// A linked page takes precedence over a free-text URL. Falls back to `to` when
// the page can't be resolved (e.g. unpublished or not visible to the viewer).
function resolveHref(btn: ButtonRowItem): string | undefined {
  if (btn.pageId) return resolvePageUrl(btn.pageId) || btn.to || undefined
  return btn.to || undefined
}

// Block buttons (#5532): one panel for the row, re-keyed when another button is tapped.
const openIndex = ref<number | null>(null)
const panelOpen = ref(false)
// Stays true once the lazy chunk is loaded (not reset on close).
const mounted = ref(false)
function openBlock(index: number) {
  openIndex.value = index
  panelOpen.value = true
  mounted.value = true
}
const openButton = computed(() => (openIndex.value !== null ? buttons.value[openIndex.value] : undefined))

type ButtonKind = 'block' | 'download' | 'link'
function kindOf(btn: ButtonRowItem): ButtonKind {
  if (btn.blockId) return 'block'
  return btn.download && btn.file ? 'download' : 'link'
}

/** Every button's display values, fallbacks resolved here so the template only branches on `kind`. */
const items = computed(() => buttons.value.map((btn) => {
  const kind = kindOf(btn)
  const isDownload = kind === 'download'
  return {
    kind,
    label: btn.label || t(isDownload ? 'pages.blockRender.download' : 'pages.blockRender.button'),
    color: btn.color || 'primary',
    variant: btn.variant || 'solid',
    icon: btn.icon || (isDownload ? 'i-lucide-download' : undefined),
    href: kind === 'link' ? safeUrl(resolveHref(btn)) : (isDownload ? safeUrl(btn.file) : undefined),
    target: btn.external ? '_blank' : undefined
  }
}))
const openTitle = computed(() => (openIndex.value !== null ? items.value[openIndex.value]?.label : undefined) ?? '')

const alignClass = computed(() => {
  switch (props.attrs.align) {
    case 'center': return 'justify-center'
    case 'right': return 'justify-end'
    default: return 'justify-start'
  }
})
</script>

<template>
  <div class="button-row-block">
    <!-- No buttons configured -->
    <UAlert
      v-if="buttons.length === 0"
      color="neutral"
      icon="i-lucide-mouse-pointer-click"
      :title="t('pages.blockRender.noButtonsTitle')"
      :description="t('pages.blockRender.noButtonsDescription')"
    />

    <!-- Render button row -->
    <div
      v-else
      class="flex flex-wrap gap-3"
      :class="alignClass"
    >
      <template v-for="(item, index) in items" :key="index">
        <!-- Block button (#5532): opens a layout block in the side panel -->
        <UButton
          v-if="item.kind === 'block'"
          type="button"
          :label="item.label"
          :color="item.color"
          :variant="item.variant"
          :icon="item.icon"
          @click="openBlock(index)"
        />

        <!-- Download button -->
        <a
          v-else-if="item.kind === 'download'"
          :href="item.href"
          download
          class="inline-flex items-center gap-2"
        >
          <UButton
            :label="item.label"
            :color="item.color"
            :variant="item.variant"
            :icon="item.icon"
            tag="span"
          />
        </a>

        <!-- Link button -->
        <UButton
          v-else
          :label="item.label"
          :to="item.href"
          :target="item.target"
          :color="item.color"
          :variant="item.variant"
          :icon="item.icon"
        />
      </template>
    </div>

    <!-- runtime-cost-ok: the key changes when a different button opens its block; the panel must rebuild so it never shows the previous button's block -->
    <LazyCroutonLayoutBlockPanel
      v-if="mounted && openIndex !== null && openButton?.blockId"
      :key="openIndex"
      v-model:open="panelOpen"
      :block-id="openButton.blockId"
      :title="openTitle"
    />
  </div>
</template>
