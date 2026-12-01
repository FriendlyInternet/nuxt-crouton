import { defineCroutonManifest, defineGeneratorContribution } from '@fyit/crouton-core/shared/manifest'

export default defineCroutonManifest({
  id: 'crouton-assets',
  name: 'Asset Management',
  description: 'Asset management - media library with NuxtHub blob storage',
  icon: 'i-lucide-folder-open',
  version: '1.0.0',
  category: 'addon',
  aiHint: 'use when app has media uploads or file management',
  dependencies: [],

  layer: {
    name: 'crouton',
    editable: false,
    reason: 'The table is croutonAssets (crouton_assets), shared by every app that extends this package.',
  },

  // The collection below ships from this package (collections/assets), end to end (#2278).
  // The CLI refuses to generate it into an app; `collections` stays as the
  // package's self-description for AI hints and docs.
  ownsCollections: true,

  collections: [
    {
      name: 'asset',
      tableName: 'croutonAssets',
      description: 'Media library: uploaded files in blob storage with alt text and dimensions',
      schemaPath: './assets-schema.json',
    },
  ],

  // Registers as 'assets' app — detectable via useCroutonApps().hasApp('assets')
  croutonApp: {
    id: 'assets',
    adminRoutes: [{ path: '/media', label: 'assets.admin.media', icon: 'i-lucide-image' }],
  },

  provides: {
    composables: ['useAssetUpload'],
    components: [
      { name: 'CroutonAssetsPicker', description: 'Asset picker: media library as a bottom sheet on a phone, a centred window on desktop, with upload as a step inside it' },
      { name: 'CroutonAssetsPickerTrigger', description: 'Compact form button of the asset picker (selected asset or empty state, clear button)' },
      { name: 'CroutonAssetsPickerLibrary', description: 'Library step of the asset picker (search, type filter, asset grid, footer buttons)' },
      { name: 'CroutonAssetsLibrary', description: 'Full media library browser using CroutonCollection' },
      { name: 'CroutonAssetsUploader', description: 'Upload component with optional crop step and metadata form' },
      { name: 'CroutonAssetsCard', description: 'Media card for CroutonCollection grid (image/icon, edit/delete)' },
      { name: 'CroutonAssetsAssetTile', description: 'Selection tile for Picker modal with selected state and checkmark' },
      { name: 'CroutonAssetsForm', description: 'Asset create/upload form (the assets collection form)' },
      { name: 'CroutonAssetsFormUpdate', description: 'Asset update/metadata edit form' },
    ],
    apiRoutes: [
      '/api/assets/generate-alt-text',
    ],
    pages: [
      '/admin/[team]/media',
    ],
  },

  // Detection patterns — image/file field types and asset refTargets trigger this package
  detects: {
    fieldTypes: ['image', 'file'],
    refTargetPatterns: ['asset', 'file', 'image', 'media'],
  },
})

// ---------------------------------------------------------------------------
// Generator contribution — replaces CroutonImageUpload fallback with full picker
// ---------------------------------------------------------------------------

export const generatorContribution = defineGeneratorContribution({
  enhanceForm(ctx) {
    const { detected } = ctx
    const { assetFields } = detected

    if (!assetFields.length) return null

    const fieldOverrides: Record<string, string> = {}

    for (const field of assetFields) {
      const fieldLabel = field.name.charAt(0).toUpperCase() + field.name.slice(1)

      if (field.type === 'image') {
        fieldOverrides[field.name] = `        <UFormField label="${fieldLabel}" name="${field.name}" class="not-last:pb-4">
          <CroutonAssetsPicker
            v-model="state.${field.name}"
            :crop="true"
          />
        </UFormField>`
      } else if (field.type === 'file') {
        fieldOverrides[field.name] = `        <UFormField label="${fieldLabel}" name="${field.name}" class="not-last:pb-4">
          <CroutonAssetsPicker
            v-model="state.${field.name}"
          />
        </UFormField>`
      } else if (field.refTarget) {
        // Asset reference field — use picker with resolved collection
        const resolvedCollection = field.resolvedCollection || field.refTarget
        fieldOverrides[field.name] = `        <UFormField label="${fieldLabel}" name="${field.name}" class="not-last:pb-4">
          <CroutonAssetsPicker
            v-model="state.${field.name}"
            collection="${resolvedCollection}"
          />
        </UFormField>`
      }
    }

    return { fieldOverrides }
  },
})
