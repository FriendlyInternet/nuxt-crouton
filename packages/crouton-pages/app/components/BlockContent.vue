<script setup lang="ts">
/**
 * Block Content Renderer
 *
 * Renders page content that is stored in block format (JSON).
 * Routes each block type to its appropriate render component.
 */
import type { PageBlockContent, PageBlock, BlockSize, BlockAudienceContext, BlockAudienceRole } from '../types/blocks'
import { parseBlockContent } from '../utils/content-detector'
import { hasAudienceGate, matchesAudience, viewportClasses } from '../utils/block-visibility'
import { hasBlockHtmlRenderer, blockToHtml } from '../utils/block-html'
import { isAdminView, isClientOnlyBlock as blockIsClientOnly } from '../utils/block-display'

// Addon blocks from croutonBlocks registry
const { getBlock: getAddonBlock } = useCroutonBlocks()

interface Props {
  /** Raw JSON content string or parsed PageBlockContent */
  content: string | PageBlockContent | null | undefined
  /**
   * Page setting "photo header" (`config.headerMedia`): when the first block is an
   * image, it runs full width at the top, pulled up behind the nav by the layout's
   * `--crouton-top-offset` (published by `layouts/public.vue`).
   */
  headerMedia?: boolean
  /**
   * Render every block regardless of its `blockVisibility`.
   * Used by the editor previews, where an author must always see the block
   * they are configuring — even one they have just hidden from themselves.
   */
  ignoreVisibility?: boolean
}

const props = defineProps<Props>()
const { t } = useT()

// Parse content if string
const blocks = computed<PageBlock[]>(() => {
  if (!props.content) return []

  if (typeof props.content === 'string') {
    const parsed = parseBlockContent(props.content)
    return parsed?.content || []
  }

  // Already parsed
  return props.content.content || []
})

// Component mapping for core blocks
const blockComponents: Record<string, string> = {
  heroBlock: 'CroutonPagesBlocksRenderHeroBlock',
  sectionBlock: 'CroutonPagesBlocksRenderSectionBlock',
  ctaBlock: 'CroutonPagesBlocksRenderCTABlock',
  cardGridBlock: 'CroutonPagesBlocksRenderCardGridBlock',
  separatorBlock: 'CroutonPagesBlocksRenderSeparatorBlock',
  richTextBlock: 'CroutonPagesBlocksRenderRichTextBlock',
  collectionBlock: 'CroutonPagesBlocksRenderCollectionBlock',
  faqBlock: 'CroutonPagesBlocksRenderFaqBlock',
  twoColumnBlock: 'CroutonPagesBlocksRenderTwoColumnBlock',
  mediaTextBlock: 'CroutonPagesBlocksRenderMediaTextBlock',
  embedBlock: 'CroutonPagesBlocksRenderEmbedBlock',
  imageBlock: 'CroutonPagesBlocksRenderImageBlock',
  logoBlock: 'CroutonPagesBlocksRenderLogoBlock',
  videoBlock: 'CroutonPagesBlocksRenderVideoBlock',
  fileBlock: 'CroutonPagesBlocksRenderFileBlock',
  buttonRowBlock: 'CroutonPagesBlocksRenderButtonRowBlock',
  statsBlock: 'CroutonPagesBlocksRenderStatsBlock',
  galleryBlock: 'CroutonPagesBlocksRenderGalleryBlock',
  contactBlock: 'CroutonPagesBlocksRenderContactBlock',
  mailingBlock: 'CroutonPagesBlocksRenderMailingBlock',
  qrCodeBlock: 'CroutonPagesBlocksRenderQrCodeBlock',
  // Bridge block (#716): hosts a pane LayoutTree inside the document flow,
  // delegating to crouton-core's CroutonLayoutRenderer.
  paneBlock: 'CroutonPagesBlocksRenderPaneBlock'
}

// Get component name for a block type — checks core blocks then addon blocks
function getBlockComponent(type: string): string | null {
  if (blockComponents[type]) return blockComponents[type]
  // Fall back to addon block renderer
  const addonDef = getAddonBlock(type)
  return addonDef?.components?.renderer || null
}

// Resolve the `Lazy`-prefixed variant so each block renderer is a code-split
// chunk, loaded only when a page actually contains that block type. Without
// this, resolving renderers by dynamic string name pulls *every* registered
// block renderer (charts, gallery, video, 3D, …) into the initial bundle.
// SSR markup is preserved — Nuxt resolves async components server-side — so
// this defers JS/hydration without affecting first paint.
function getLazyBlockComponent(type: string): string | null {
  const name = getBlockComponent(type)
  return name ? `Lazy${name}` : null
}

// Check if a block requires client-only rendering (shared rule, app/utils/block-display.ts, #5517)
const route = useRoute()
const adminView = computed(() => isAdminView(route.path))
function isClientOnlyBlock(type: string): boolean {
  return blockIsClientOnly(type, { adminView: adminView.value, addonClientOnly: getAddonBlock(type)?.clientOnly })
}

/**
 * Check if a block is an empty paragraph (no text content)
 * TipTap creates empty paragraphs as structural elements - we skip those
 * But paragraphs with text content should be rendered
 */
function isEmptyParagraph(block: PageBlock): boolean {
  if (block.type !== 'paragraph') return false
  // Check if paragraph has any text content
  const content = (block as any).content
  if (!content || !Array.isArray(content) || content.length === 0) {
    return true
  }
  // Check if content has any text
  return !content.some((node: any) => node.type === 'text' && node.text?.trim())
}

/**
 * Convert paragraph block to HTML for rendering
 */
function paragraphToHtml(block: PageBlock): string {
  return sanitizeHtml(inlineContentToHtml((block as any).content))
}

// Filter blocks to render (skip only truly empty structural blocks)
const renderableBlocks = computed(() => {
  return blocks.value.filter(block => !isEmptyParagraph(block))
})

// Check if block is a paragraph (for special rendering)
function isParagraph(type: string): boolean {
  return type === 'paragraph'
}

// Check if block is a heading (native TipTap node)
function isHeading(type: string): boolean {
  return type === 'heading'
}

/**
 * Convert heading block to HTML for rendering
 */
function headingToHtml(block: PageBlock): string {
  return sanitizeHtml(inlineContentToHtml((block as any).content))
}

/**
 * Get the heading level (1-6) from block attrs, defaulting to 2
 */
function getHeadingLevel(block: PageBlock): number {
  const level = (block as any).attrs?.level
  return typeof level === 'number' && level >= 1 && level <= 6 ? level : 2
}

/** Get CSS class for a block's size setting */
function getBlockSizeClass(block: PageBlock): string | undefined {
  const size = (block.attrs as any)?.blockSize as BlockSize | undefined
  if (!size || size === 'default') return undefined
  if (size === 'narrow') return 'block-size-narrow'
  if (size === 'wide') return 'block-size-wide'
  if (size === 'full') return 'block-size-full'
  return undefined
}

// ---------------------------------------------------------------------------
// Block visibility
//
// The public page route's SSR HTML must be identical for every visitor (any
// shared cache — a CDN or a future route rule — would serve one render to
// everyone). Auth state must therefore never be read while rendering on the
// server, or one visitor's session gets baked into the page everyone receives.
//
// So the two axes resolve differently:
//   - viewport → CSS classes, which resolve per-device in the browser
//   - audience/roles → after hydration only (see `audienceResolved`)
// ---------------------------------------------------------------------------

/**
 * False during SSR *and* the first client render — so both agree and hydration
 * matches — then true once mounted, when the session is safe to read.
 */
const audienceResolved = ref(false)
onMounted(() => { audienceResolved.value = true })

/**
 * Auth sources, resolved once in setup — composables must not be called from a
 * computed getter. Read defensively: crouton-auth is not a dependency of this
 * package and may not be installed, in which case these stay null and the
 * matcher treats the reader as unknowable (and shows the block).
 */
// Held as plain variables, not refs: they are bound once here and never
// reassigned, and the computed below still tracks reads of their `.value`.
// Typed structurally so any Ref/ComputedRef shape fits without importing
// anything from crouton-auth.
let sessionUser: { value: unknown } | null = null
let teamRole: { value: unknown } | null = null

try {
  sessionUser = useSession().user
} catch {
  // crouton-auth not installed.
}

try {
  teamRole = useTeam().currentRole
} catch {
  // No team context (or no auth package).
}

// The `admin` audience is the `admin:access` action (#4105). Browser-only:
// this markup is shared-cached, so no server-resolved answer may land in it.
// useAsyncData dedupes on the key, so many blocks make one request.
let canAdminRef: { value: boolean } | null = null
try {
  canAdminRef = useCan('admin:access', { server: false })
} catch {
  // No auth package.
}

const audienceContext = computed<BlockAudienceContext>(() => {
  // Before hydration the session must not be read at all: this component's
  // markup is cached and shared between visitors.
  if (!audienceResolved.value) return { authenticated: null, role: null }

  const authenticated = sessionUser ? !!sessionUser.value : null

  const current = teamRole?.value
  const role: BlockAudienceRole | null
    = current === 'owner' || current === 'admin' || current === 'member' ? current : null

  return { authenticated, role, canAdmin: canAdminRef ? canAdminRef.value : null }
})

/** The raw `blockVisibility` attr, if the block carries one. */
function getBlockVisibility(block: PageBlock): unknown {
  return (block.attrs as any)?.blockVisibility
}

/**
 * Whether to render this block at all.
 *
 * A block with no audience gate returns true immediately and takes no new
 * code path — identical to the behaviour before per-block visibility existed.
 * A gated block stays out of the cached SSR markup and appears on hydration.
 */
function shouldRenderBlock(block: PageBlock): boolean {
  if (props.ignoreVisibility) return true
  const visibility = getBlockVisibility(block)
  if (!hasAudienceGate(visibility)) return true
  return audienceResolved.value && matchesAudience(visibility, audienceContext.value)
}

/** Wrapper classes for a block: its size, plus any viewport restrictions. */
function getBlockWrapperClasses(block: PageBlock): (string | undefined)[] {
  const size = getBlockSizeClass(block)
  if (props.ignoreVisibility) return [size]
  return [size, ...viewportClasses(getBlockVisibility(block))]
}

// ── Photo header: a leading image runs full width at the top, behind the nav ──
const headerMediaActive = computed(() =>
  !!props.headerMedia && renderableBlocks.value[0]?.type === 'imageBlock'
)
function headerMediaClass(index: number): string | undefined {
  return headerMediaActive.value && index === 0 ? 'crouton-header-media' : undefined
}

/** Extra props for renderers that hold child blocks (mediaTextBlock) — others get none,
 *  so no stray attribute lands on their root element. */
function childProps(block: PageBlock): Record<string, unknown> {
  return block.type === 'mediaTextBlock'
    ? { blocks: (block as { content?: unknown[] }).content || [] }
    : {}
}

/** Tailwind classes per heading level */
const headingClasses: Record<number, string> = {
  1: 'text-4xl font-bold tracking-tight text-[var(--ui-text-highlighted)] mt-8 mb-4',
  2: 'text-3xl font-bold tracking-tight text-[var(--ui-text-highlighted)] mt-8 mb-3',
  3: 'text-2xl font-semibold text-[var(--ui-text-highlighted)] mt-6 mb-3',
  4: 'text-xl font-semibold text-[var(--ui-text-highlighted)] mt-6 mb-2',
  5: 'text-lg font-medium text-[var(--ui-text-highlighted)] mt-4 mb-2',
  6: 'text-base font-medium text-[var(--ui-text-muted)] mt-4 mb-2'
}
</script>

<template>
  <div class="block-content flex flex-col gap-12">

    <template v-if="renderableBlocks.length > 0">
      <template v-for="(block, index) in renderableBlocks" :key="(block as any).attrs?.blockId || `${block.type}-${index}`">
        <div v-if="shouldRenderBlock(block)" :class="[...getBlockWrapperClasses(block), headerMediaClass(index)]">
          <!-- Dynamic blocks that must render in the browser (embeds, addon `clientOnly`, the collection block in admin views) -->
          <ClientOnly
            v-if="isClientOnlyBlock(block.type)"
          >
            <component
              :is="getLazyBlockComponent(block.type)"
              :attrs="block.attrs"
              :is-first="index === 0"
            />
            <template #fallback>
              <div class="animate-pulse rounded-xl bg-muted h-40" />
            </template>
          </ClientOnly>

          <!-- Static blocks: SSR/prerender safe; renderer chunk is code-split
               (Lazy) but resolved server-side so SSR markup is preserved -->
          <component
            v-else-if="getBlockComponent(block.type)"
            :is="getLazyBlockComponent(block.type)"
            :attrs="block.attrs"
            :is-first="index === 0"
            v-bind="childProps(block)"
          />

          <!-- Native TipTap image node fallback (legacy content) -->
          <figure
            v-else-if="block.type === 'image'"
          >
            <img
              :src="(block as any).attrs?.src"
              :alt="(block as any).attrs?.alt || ''"
              class="rounded-xl shadow-sm border border-gray-200 dark:border-gray-700 max-w-full mx-auto"
            >
          </figure>

          <!-- Heading blocks (native TipTap heading nodes) -->
          <!-- :innerHTML, not v-html: Vue's server compile drops v-html on a dynamic <component> (#5651) -->
          <component
            v-else-if="isHeading(block.type)"
            :is="`h${getHeadingLevel(block)}`"
            :class="headingClasses[getHeadingLevel(block)]"
            :innerHTML="headingToHtml(block)"
          />

          <!-- Paragraph blocks (rendered as prose) -->
          <p
            v-else-if="isParagraph(block.type)"
            class="prose prose-lg dark:prose-invert max-w-none"
            v-html="paragraphToHtml(block)"
          />

          <!-- Native TipTap nodes rendered via utils/block-html (lists, quote, code block, divider) -->
          <div
            v-else-if="hasBlockHtmlRenderer(block.type)"
            class="block-content-list prose prose-lg dark:prose-invert max-w-none"
            v-html="blockToHtml(block as any)"
          />

          <!-- Unknown block type warning -->
          <div
            v-else
            class="p-4 bg-warning/10 text-warning rounded-lg"
          >
            {{ t('pages.editor.unknownBlockType') }}: {{ block.type }}
          </div>
        </div>
      </template>
    </template>

    <!-- Empty state -->
    <div
      v-else
      class="text-center py-12 text-muted"
    >
      <UIcon name="i-lucide-file-text" class="size-12 mb-4 mx-auto" />
      <p>{{ $t('pages.noContent') }}</p>
    </div>
  </div>
</template>

<style scoped>
/* Gap is handled by flex gap-12 on the container */

/* Default block constraint — comfortable content width */
.block-content > * {
  width: 100%;
  max-width: 64rem;
  margin-left: auto;
  margin-right: auto;
}

/* Block size presets */
.block-content > .block-size-narrow {
  max-width: 48rem;
}

.block-content > .block-size-wide {
  max-width: 80rem;
}

.block-content > .block-size-full {
  max-width: none;
}

/* Photo header (config.headerMedia): break out of the centred column to the full
   viewport width (the layout clips horizontal overflow) and pull up by the layout's
   top padding so it starts behind the nav. No frame, no radius. */
.block-content > .crouton-header-media {
  width: 100vw;
  max-width: none;
  margin-left: calc(50% - 50vw);
  margin-right: 0;
  margin-top: calc(-1 * var(--crouton-top-offset, 0px));
}

.crouton-header-media :deep(figure) {
  width: 100%;
  max-width: none;
}

.crouton-header-media :deep(img) {
  width: 100%;
  max-height: 60vh;
  object-fit: cover;
  border: 0;
  border-radius: 0;
  box-shadow: none;
}

/* List rendering — ensure bullets/numbers and proper spacing */
.block-content-list :deep(ul) {
  list-style-type: disc;
  padding-left: 1.5em;
  margin: 0.5em 0;
}

.block-content-list :deep(ol) {
  list-style-type: decimal;
  padding-left: 1.5em;
  margin: 0.5em 0;
}

.block-content-list :deep(li) {
  margin: 0.25em 0;
  padding-left: 0.25em;
}

.block-content-list :deep(li ul),
.block-content-list :deep(li ol) {
  margin: 0.25em 0;
}

/* Highlight mark — themed with Nuxt UI primary color */
.block-content :deep(mark) {
  background-color: color-mix(in srgb, var(--ui-primary) 15%, transparent);
  color: inherit;
  padding: 0.05em 0.3em;
  border-radius: 0.25em;
  border-bottom: 2px solid color-mix(in srgb, var(--ui-primary) 40%, transparent);
  box-decoration-break: clone;
  -webkit-box-decoration-break: clone;
}
</style>
