import { defineCroutonManifest, defineGeneratorContribution } from '@fyit/crouton-core/shared/manifest'

// A one-paragraph block document — the seed/test sample for a `blocks` field (#4440).
const SAMPLE_BLOCK_DOC = '{"type":"doc","content":[{"type":"paragraph","content":[{"type":"text","text":"Sample"}]}]}'

export default defineCroutonManifest({
  id: 'crouton-pages',
  name: 'Pages',
  description: 'CMS-like page management with page types from app packages, tree/sortable layout, public rendering, and custom domain support.',
  icon: 'i-lucide-file-text',
  version: '1.0.0',
  category: 'addon',
  aiHint: 'use when app has CMS pages or landing pages',

  layer: {
    name: 'pages',
    editable: false,
    reason: 'Table names are prefixed with "pages" (e.g., pagesPages). This cannot be changed.',
  },

  dependencies: [
    '@fyit/crouton-core',
    '@fyit/crouton-editor',
  ],

  // The collection below ships from this package (collections/pages), end to end (#2278).
  // The CLI refuses to generate it into an app; `collections` stays as the
  // package's self-description for AI hints and docs.
  ownsCollections: true,

  // A text with blocks (headings, images, video, buttons) is a real field type (#4440):
  // a TEXT column holding the stringified block document, edited per language with the
  // pages block editor. Only valid in apps that extend crouton-pages.
  fieldTypes: {
    blocks: {
      label: 'Blocks',
      icon: 'i-lucide-layout-template',
      description: 'Block content (headings, images, video, buttons; the pages block editor, translatable)',
      db: 'TEXT',
      sqlite: { column: 'text' },
      zod: 'z.string()',
      tsType: 'string',
      defaultValue: "''",
      seed: {
        drizzleSeed: `f.valuesFromArray({ values: [${JSON.stringify(SAMPLE_BLOCK_DOC)}] })`,
        fixture: '`{"type":"doc","content":[{"type":"paragraph","content":[{"type":"text","text":"Sample ${name} ${i + 1}"}]}]}`',
      },
      testSample: JSON.stringify(SAMPLE_BLOCK_DOC),
      component: 'CroutonPagesEditorBlockEditor',
      translatable: true,
    },
  },

  collections: [
    {
      name: 'pages',
      tableName: 'pagesPages',
      description: 'CMS pages with support for page types from app packages',
      schemaPath: './schemas/pages.json',
      hierarchy: { parentField: 'parentId', orderField: 'order' },
    },
  ],

  provides: {
    composables: [
      'usePageTypes',
      'useDomainContext',
      'useNavigation',
      'usePageBlocks',
    ],
    components: [
      { name: 'CroutonPagesRenderer', description: 'Renders page based on type' },
      { name: 'CroutonPagesPublicPage', description: 'Public page view (fetch, SEO, render) shared by both public routes' },
      { name: 'CroutonPagesRegularContent', description: 'Rich text content display' },
      { name: 'CroutonPagesBlockContent', description: 'Block-based content display' },
      { name: 'CroutonPagesEditorBlockEditor', description: 'Block-based page editor' },
      { name: 'CroutonPagesEditorBlockEditorWithPreview', description: 'Block page editor with a live preview panel' },
    ],
    apiRoutes: [
      '/api/teams/[id]/pages',
      '/api/teams/[id]/pages/[slug]',
    ],
  },
})

// ---------------------------------------------------------------------------
// Generator contribution — a `blocks` field gets a thumbnail preview cell in the
// admin list instead of its raw JSON (#4440). Picks fields by type, not by
// `meta.component` (the editor's own cell rule only sees that).
// ---------------------------------------------------------------------------

/** The translatable field names the CLI passes in the list context. */
function translatableNames(config: Record<string, unknown> | null): string[] {
  const raw = config?.translatableFieldNames
  return Array.isArray(raw) ? raw as string[] : []
}

/** A thumbnail preview cell for one `blocks` field, read with t() when translated. */
function blocksCell(name: string, translated: boolean): string {
  const access = translated ? `t(row.original, '${name}')` : `row.original.${name}`
  return `
    <template #${name}-cell="{ row }">
      <!-- runtime-cost-ok: a list shows a light thumbnail of the text per row (mode="thumbnail"), not a full editor (#4440) -->
      <CroutonEditorPreview v-if="${access}" :content="${access}" mode="thumbnail" />
    </template>`
}

export const generatorContribution = defineGeneratorContribution({
  enhanceList(ctx) {
    const blocksFields = ctx.fields.filter(f => f.type === 'blocks')
    if (!blocksFields.length) return null
    const translatable = translatableNames(ctx.collectionConfig)
    const cellTemplates = Object.fromEntries(
      blocksFields.map(f => [f.name, blocksCell(f.name, translatable.includes(f.name))]),
    )
    return { cellTemplates }
  },
})
