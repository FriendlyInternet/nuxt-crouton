<!--
  The width-picking page preview (#4622). The page is laid out inside an iframe of
  /admin/[team]/pages-preview at a real width (Phone 390 / Tablet 820 / Desktop 1280 /
  Wide 1600), so its window breakpoints follow that width, then scaled down to fit the
  box. The unsaved page is sent over same-origin postMessage once the frame says ready,
  and again whenever it changes.
-->
<script setup lang="ts">
import { useElementSize } from '@vueuse/core'
import {
  PREVIEW_MESSAGE_TYPE,
  PREVIEW_WIDTHS,
  frameLayout,
  isReadyMessage,
  type PreviewWidthKey
} from '../../utils/preview-frame'

const props = defineProps<{
  page: Record<string, any>
  locale?: string
}>()

const { t } = useT()
const route = useRoute()

const chosen = ref<PreviewWidthKey>('phone')
const widthItems = computed(() => (Object.keys(PREVIEW_WIDTHS) as PreviewWidthKey[]).map(key => ({
  label: t(`pages.editor.previewWidth.${key}`),
  value: key
})))

const box = ref<HTMLElement | null>(null)
const { width: boxWidth, height: boxHeight } = useElementSize(box)

const layout = computed(() => frameLayout(boxWidth.value, PREVIEW_WIDTHS[chosen.value]))
const percent = computed(() => Math.round(layout.value.scale * 100))
/** The frame is as tall as the box once scaled down. */
const frameHeight = computed(() => (boxHeight.value > 0 ? boxHeight.value / layout.value.scale : 800))

const src = computed(() => `/admin/${String(route.params.team ?? '')}/pages-preview`)

const iframe = ref<HTMLIFrameElement | null>(null)
const ready = ref(false)

function send() {
  const target = iframe.value?.contentWindow
  if (!target) return
  // Reactive proxies can't be structured-cloned — send a plain JSON copy.
  const page = JSON.parse(JSON.stringify(props.page))
  target.postMessage({ type: PREVIEW_MESSAGE_TYPE, page, locale: props.locale }, window.location.origin)
}

function onMessage(event: MessageEvent) {
  if (!isReadyMessage(event, window.location.origin, iframe.value?.contentWindow)) return
  ready.value = true
  send()
}

onMounted(() => window.addEventListener('message', onMessage))
onBeforeUnmount(() => window.removeEventListener('message', onMessage))

watch([() => props.page, () => props.locale], () => {
  if (ready.value) send()
}, { deep: true })
</script>

<template>
  <div class="flex flex-col min-h-0 min-w-0">
    <div class="flex flex-wrap items-center justify-between gap-2 px-4 py-2 border-b border-default">
      <UTabs
        v-model="chosen"
        :items="widthItems"
        :content="false"
        size="xs"
        :aria-label="t('pages.editor.previewWidth.label')"
      />
      <span class="text-xs text-muted tabular-nums">
        {{ t('pages.editor.previewWidth.caption', { width: layout.frameWidth, percent }) }}
      </span>
    </div>

    <div ref="box" class="relative flex-1 min-h-0 w-full overflow-hidden bg-elevated">
      <div
        class="mx-auto overflow-hidden"
        :style="{ width: `${layout.frameWidth * layout.scale}px`, height: `${frameHeight * layout.scale}px` }"
      >
        <iframe
          ref="iframe"
          :src="src"
          :title="t('pages.editor.pagePreview')"
          class="block border-0 bg-default origin-top-left"
          :style="{ width: `${layout.frameWidth}px`, height: `${frameHeight}px`, transform: `scale(${layout.scale})` }"
        />
      </div>
    </div>
  </div>
</template>
