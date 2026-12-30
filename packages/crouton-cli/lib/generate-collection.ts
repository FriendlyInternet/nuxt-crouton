#!/usr/bin/env node
// generate-collection.ts — Complete collection generator with modular architecture

import fsp from 'node:fs/promises'
import path from 'node:path'
import { execSync, execFileSync } from 'node:child_process'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { loadConfig } from 'c12'

// Import utilities
import { toCase, toSnakeCase, toLayerCamelCase, pascal } from './utils/helpers.ts'
import { loadTypeMapping, discoverManifests, getGeneratorDetectors, getGeneratorContributions } from './utils/manifest-loader.ts'
import type { DetectionResult, DetectedField, GeneratorContribution } from '@fyit/crouton-core/shared/manifest'
import { detectRequiredDependencies, displayMissingDependencies, ensureLayersExtended } from './utils/module-detector.ts'
import { setupCroutonCssSource, displayManualCssSetupInstructions } from './utils/css-setup.ts'
import { addToNuxtConfigExtends, addRuntimeConfig } from './utils/update-nuxt-config.ts'
import { resolveExtendedPackages } from './utils/extended-packages.ts'
import { addNamedSchemaExport, getSchemaPath } from './utils/update-schema-index.ts'
import { validateRefTargets } from './utils/validate-ref-targets.ts'
import { findHalfNewConflicts, findDroppedExportConflicts, findFieldDrift, formatFieldDriftError, gitDirtyPaths } from './utils/regenerate-guard.ts'
import { schemaDefaultLiteral } from './utils/field-default.ts'
import { assertNoOwnedCollections, ownedRefTargets, ownedRefTargetNames, type OwnedRefTarget } from './utils/owned-collections.ts'
import { resolveRefCollectionKey } from './utils/ref-collection.ts'
import { generateMigrations, DuplicateTableError } from './utils/generate-migrations.ts'
import type { DeferralCause } from './utils/generate-migrations.ts'
import { addToAppConfig, resolveAppConfigPath } from './utils/update-app-config.ts'
import { pruneDanglingCollectionRefs } from './utils/prune-dangling-collections.ts'
import { getAllLayers, getAllCollectionsInLayer } from './utils/layer-discovery.ts'
import { loadFields } from './utils/load-fields.ts'
import { hierarchyFields } from './utils/system-fields.ts'
import { saveGeneratedRecord, toRecordKey, generatorProvenance, readRecord, planScaffoldWrites, RECORD_FILE } from './utils/generated-record.ts'
import type { GeneratedRecord, ScaffoldPlan } from './utils/generated-record.ts'
import { seedFixtureWarnings } from './utils/seed-fixture-drift.ts'
import { validateConfig } from './utils/validate-config.ts'
import { updateLayerRootConfig, setupLayerI18n } from './utils/layer-config.ts'
import { exportI18nSchema } from './utils/i18n-schema.ts'
import type { GeneratedCollection } from './compose-layout.ts'

// Import generators
import { generateFormComponent, defaultLabelField } from './generators/form-component.ts'
import { generateListComponent } from './generators/list-component.ts'
import { generateComposable, generateRepeaterItemSchema } from './generators/composable.ts'
import { generateCollectionReadme } from './generators/collection-readme.ts'
import {
  generateGetEndpoint,
  generatePostEndpoint,
  generatePatchEndpoint,
  generateDeleteEndpoint,
  generateMoveEndpoint,
  generateReorderEndpoint
} from './generators/api-endpoints.ts'
import { generateQueries } from './generators/database-queries.ts'
import { generateSchema } from './generators/database-schema.ts'
import { generateTypes } from './generators/types.ts'
import { generateNuxtConfig } from './generators/nuxt-config.ts'
import { generateCollectionTest } from './generators/collection-test.ts'
import { generateApiTest } from './generators/api-test.ts'
import { generateFieldComponents } from './generators/field-components.ts'
import { generateSeedFile } from './generators/seed-data.ts'
import { generateSeedFixture } from './generators/collection-seed-fixture.ts'
import { generateCollectionTypesRegistry } from './generators/collection-types-registry.ts'
import { generateQueryRegistryFile } from './generators/query-registry.ts'
import { isDependentField } from './utils/list-fields.ts'
import { resolveSlugOptIn, resolveSlugTitleField } from './utils/slug-opt-in.ts'

// ---------------------------------------------------------------------------
// Generation History
// ---------------------------------------------------------------------------

interface GenerationHistoryEntry {
  collection: string
  fields: string[]
  generator: string
  timestamp: string
  layer?: string
  gitSha?: string
}

function recordGenerationHistory(entry: Omit<GenerationHistoryEntry, 'gitSha'>): void {
  const historyPath = path.resolve(process.cwd(), '.crouton-generation-history.json')
  let history: GenerationHistoryEntry[] = []

  if (existsSync(historyPath)) {
    try {
      history = JSON.parse(readFileSync(historyPath, 'utf-8'))
    } catch {
      history = []
    }
  }

  let gitSha: string | undefined
  try {
    gitSha = execSync('git rev-parse --short HEAD', { stdio: 'pipe' }).toString().trim()
  } catch {
    // Not in a git repo or git not available
  }

  history.unshift({
    ...entry,
    timestamp: entry.timestamp ?? new Date().toISOString(),
    gitSha,
  })

  // Keep last 100 entries
  writeFileSync(historyPath, JSON.stringify(history.slice(0, 100), null, 2))
}

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

interface Field {
  name: string
  type: string
  meta: Record<string, any>
  refTarget?: string
  refScope?: string
  zod: string
  default: string
  tsType: string
  translatableType?: boolean
}

interface WriteScaffoldOptions {
  layer: string
  collection: string
  fields: Field[]
  dialect: string
  dryRun: boolean
  noDb: boolean
  force?: boolean
  noTranslations?: boolean
  config?: Record<string, any> | null
  collectionConfig?: Record<string, any> | null
  hierarchy?: boolean
  seed?: boolean
  seedCount?: number
  tests?: boolean
  /**
   * The app's generation record, read once per `crouton config` run (#6046): existing
   * files nobody edited since they were generated are updated, edited ones kept.
   * null → keep every existing file (crouton generate, --force, no/unreadable record).
   */
  updateFrom: GeneratedRecord | null
}

interface RunConfigOptions {
  configPath?: string
  force?: boolean
  dryRun?: boolean
  only?: string
  noAutoMerge?: boolean
  noDb?: boolean
  noTranslations?: boolean
  tests?: boolean
}

interface RunGenerateOptions {
  layer?: string
  collection?: string
  fieldsFile?: string
  dialect?: string
  dryRun?: boolean
  noDb?: boolean
  force?: boolean
  noTranslations?: boolean
  hierarchy?: boolean
  seed?: boolean
  seedCount?: number
  tests?: boolean
}

// ---------------------------------------------------------------------------
// Manifest-driven detection and contribution helpers
// ---------------------------------------------------------------------------

/**
 * Compute detection results from manifest detectors.
 * Replaces all hardcoded package-specific detection in generators.
 */
function computeDetection(
  fields: Field[],
  collectionConfig: Record<string, any> | null,
  detectors: Map<string, any>,
  layerCamelCase: string,
  collectionLayerMap?: Map<string, string>,
): DetectionResult {
  const allNonIdFields = fields.filter(f => f.name !== 'id')

  const mapsDetector = detectors.get('crouton-maps')
  const assetsDetector = detectors.get('crouton-assets')
  const editorDetector = detectors.get('crouton-editor')
  const collabDetector = detectors.get('crouton-collab')

  // Maps: address fields + coordinate field
  const addressFields = (mapsDetector?.fieldNamePatterns
    ? allNonIdFields.filter((f: Field) =>
      mapsDetector.fieldNamePatterns.some((p: string) => f.name.toLowerCase().includes(p.toLowerCase()))
    )
    : []) as unknown as DetectedField[]

  const coordinateFields = (mapsDetector?.coordinatePatterns
    ? allNonIdFields.filter((f: Field) =>
      mapsDetector.coordinatePatterns.some((p: string) => f.name.toLowerCase().includes(p.toLowerCase()))
    )
    : []) as unknown as DetectedField[]

  // Prefer 'location' / 'coordinates' / 'coords' as the coordinate field
  const coordinateField: DetectedField | null = coordinateFields.find(
    f => f.name === 'location' || f.name === 'coordinates' || f.name === 'coords'
  ) || coordinateFields[0] || null

  const hasAddress = addressFields.length > 0 && coordinateField !== null

  // Assets: image/file types and asset refTargets
  const assetFields = (assetsDetector
    ? allNonIdFields.filter((f: Field) => {
        if (assetsDetector.fieldTypes?.includes(f.type)) return true
        if (f.refTarget && assetsDetector.refTargetPatterns?.some(
          (p: string) => (f.refTarget as string).toLowerCase().includes(p.toLowerCase())
        )) return true
        return false
      })
    : []) as unknown as DetectedField[]

  // Pre-compute resolvedCollection for refTarget asset fields (used by contribution).
  // Through the TARGET's layer: `refTarget: "assets"` is `croutonAssets`, whatever layer
  // the referencing collection lives in (#2311).
  for (const f of assetFields) {
    if (f.refTarget && !f.resolvedCollection) {
      f.resolvedCollection = resolveRefCollectionKey(f.refTarget as string, layerCamelCase, collectionLayerMap)
    }
  }

  // Editor: fields using Editor component patterns
  const editorFields = (editorDetector?.componentPatterns
    ? allNonIdFields.filter((f: Field) =>
        f.meta?.component && editorDetector.componentPatterns.some((p: string) =>
          (f.meta!.component as string).includes(p)
        )
      )
    : []) as unknown as DetectedField[]

  // Collab: collection config flag
  const collabEnabled: boolean = collabDetector?.collectionConfigFlag
    ? collectionConfig?.[collabDetector.collectionConfigFlag] === true
    : false

  return {
    addressFields,
    coordinateField,
    hasAddress,
    assetFields,
    editorFields,
    collabEnabled,
  }
}

interface MergedFormEnhancement {
  excludeFieldNames: string[]
  groupInjections: Record<string, string>
  fieldOverrides: Record<string, string>
  scriptAdditions: string[]
}

interface MergedListEnhancement {
  cellTemplates: Record<string, string>
  collectionProps: string[]
  scriptAdditions: string[]
}

/**
 * Run all form contributions and merge their enhancements.
 */
function runFormContributions(
  contributions: Array<{ packageId: string; contribution: GeneratorContribution }>,
  data: Record<string, any>,
  dialect: string,
): MergedFormEnhancement {
  const result: MergedFormEnhancement = {
    excludeFieldNames: [],
    groupInjections: {},
    fieldOverrides: {},
    scriptAdditions: [],
  }

  const ctx = {
    fields: data.fields as DetectedField[],
    collectionConfig: data.collectionConfig,
    dialect: dialect as 'sqlite',
    detected: data.detected as DetectionResult,
    layerCamelCase: data.layerCamelCase as string,
  }

  for (const { contribution } of contributions) {
    if (!contribution.enhanceForm) continue
    const enhancement = contribution.enhanceForm(ctx)
    if (!enhancement) continue

    if (enhancement.excludeFieldNames) {
      result.excludeFieldNames.push(...enhancement.excludeFieldNames)
    }
    if (enhancement.groupInjections) {
      Object.assign(result.groupInjections, enhancement.groupInjections)
    }
    if (enhancement.fieldOverrides) {
      Object.assign(result.fieldOverrides, enhancement.fieldOverrides)
    }
    if (enhancement.scriptCode) {
      result.scriptAdditions.push(enhancement.scriptCode)
    }
  }

  return result
}

/**
 * Run all list contributions and merge their enhancements.
 */
function runListContributions(
  contributions: Array<{ packageId: string; contribution: GeneratorContribution }>,
  data: Record<string, any>,
  translatableFields: string[],
): MergedListEnhancement {
  const result: MergedListEnhancement = {
    cellTemplates: {},
    collectionProps: [],
    scriptAdditions: [],
  }

  const ctx = {
    fields: data.fields as DetectedField[],
    collectionConfig: { ...data.collectionConfig, translatableFieldNames: translatableFields },
    detected: data.detected as DetectionResult,
  }

  for (const { contribution } of contributions) {
    if (!contribution.enhanceList) continue
    const enhancement = contribution.enhanceList(ctx)
    if (!enhancement) continue

    if (enhancement.cellTemplates) {
      Object.assign(result.cellTemplates, enhancement.cellTemplates)
    }
    if (enhancement.collectionProps) {
      result.collectionProps.push(enhancement.collectionProps)
    }
    if (enhancement.scriptCode) {
      result.scriptAdditions.push(enhancement.scriptCode)
    }
  }

  return result
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

// parseArgs() removed in Phase 5 — args now passed as options from citty entry point

// Build the schema export names for a collection (layer-prefixed).
// The barrel path resolves through getSchemaPath (modern→legacy) so generate and
// rollback target the SAME file — otherwise the asymmetry just moves (#1445 WS4).
export async function buildSchemaExportNames(collectionName: string, layer: string) {
  const cases = toCase(collectionName)
  const layerCamelCase = toLayerCamelCase(layer)
  return {
    exportName: `${layerCamelCase}${cases.pascalCasePlural}`,
    importPath: `../../layers/${layer}/collections/${cases.plural}/server/database/schema`,
    schemaIndexPath: await getSchemaPath()
  }
}

// Build the Zod fields-schema body shared by the composable and the server
// endpoints — regular + translatable fields, the hierarchy parentId, and the
// translations record with its default-locale required-fields refinement.
// mode 'client' (default): the form-facing schema the composable exports —
// form state binds these fields to inputs, so non-required fields stay
// `.optional()` (null only for json/date/meta.nullable, as before).
// mode 'server': the wire-facing body schema the generated POST validates —
// nullable columns round-trip null and `null` is how a client clears a field,
// so every non-required field is `.nullish()` (#1403).
// mode 'server-patch': the PATCH body — like 'server', plus partial-locale
// translations (#1414): per-locale fields optional, null entry deletes a
// locale, and the default-locale invariant moves post-merge into the handler.
export function buildFieldsSchema(params: {
  fields: Field[]
  config: Record<string, any> | null
  hierarchy: HierarchyConfig
  cases: any
  layerCamelCase: string
  mode?: 'client' | 'server' | 'server-patch'
}): string {
  const { fields, config, hierarchy, cases, layerCamelCase, mode = 'client' } = params
  const translatableFieldNames = config?.translations?.collections?.[cases.plural] || []
  const hierarchyFieldNames = hierarchy?.enabled ? ['parentId', 'path', 'depth', 'order'] : []
  const regularFieldsSchema = fields
    .filter(f => f.name !== 'id' && !translatableFieldNames.includes(f.name) && !hierarchyFieldNames.includes(f.name))
    .map((f) => {
      const dependent = isDependentField(f)
      const hasRepeaterProperties = f.type === 'repeater' && (f.meta?.translatableProperties || f.meta?.properties)
      let baseZod = dependent ? 'z.array(z.string())' : f.zod
      // Dates arrive as ISO strings (forms/JSON) — coerce so validation accepts them.
      if (f.type === 'date') baseZod = 'z.coerce.date()'
      if (hasRepeaterProperties) {
        const { pascalCase: fieldPascalCase } = toCase(f.name)
        const itemSchemaName = `${layerCamelCase}${cases.pascalCasePlural}${fieldPascalCase}ItemSchema`
        baseZod = `z.array(${itemSchemaName})`
      }
      if (f.meta?.required) {
        // Manifest zod as-is; only dependent arrays and text get a non-empty check.
        if (dependent || f.type === 'string' || f.type === 'text') {
          return `${f.name}: ${baseZod}.min(1, '${f.name} is required')`
        }
        return `${f.name}: ${baseZod}`
      } else if (mode !== 'client') {
        // Wire schema: non-required columns are nullable in the DB and
        // round-trip as null (a loaded record PATCHed back, or an explicit
        // null to clear the field) — so every non-required field must accept
        // null (#1403; bug class first hit in 5e9dc3ce5).
        return `${f.name}: ${baseZod}.nullish()`
      } else {
        // Client/form schema: json commonly arrives as null (empty
        // config/metadata) — allow it; other fields stay .optional() so
        // FormData never widens to null (form inputs bind string|undefined).
        const suffix = (f.meta?.nullable || f.type === 'json' || f.type === 'date') ? '.nullish()' : '.optional()'
        return `${f.name}: ${baseZod}${suffix}`
      }
    })
  const translatableFieldsSchema = fields
    .filter(f => translatableFieldNames.includes(f.name))
    .map(f => `${f.name}: ${f.zod}${mode === 'client' ? '.optional()' : '.nullish()'}`)
  let allFieldsSchema = [...regularFieldsSchema, ...translatableFieldsSchema].join(',\n  ')
  if (hierarchy?.enabled) {
    const hierarchySchemaField = `parentId: z.string().nullable().optional()`
    allFieldsSchema = allFieldsSchema ? `${allFieldsSchema},\n  ${hierarchySchemaField}` : hierarchySchemaField
  }
  if (translatableFieldNames.length > 0) {
    const translatableFields = fields.filter(f => translatableFieldNames.includes(f.name))
    const requiredTranslatableFields = translatableFields.filter(f => f.meta?.required)
    // PATCH wire shape (#1414): per-locale required fields are
    // present ⇒ non-empty, absent ⇒ untouched, never null; other per-locale
    // fields are clearable (nullish). POST/client keep the strict shape — a
    // new record must arrive complete.
    const isPatch = mode === 'server-patch'
    const translationsFieldSchema = translatableFields.map((f) => {
      if (f.meta?.required) {
        return `      ${f.name}: z.string().min(1, '${f.name.charAt(0).toUpperCase() + f.name.slice(1)} is required')${isPatch ? '.optional()' : ''}`
      } else {
        return `      ${f.name}: z.string()${isPatch ? '.nullish()' : '.optional()'}`
      }
    }).join(',\n')
    // Validate the app's default locale (not a hardcoded 'en') — single-language
    // apps (e.g. defaultLocale: 'nl') must validate that locale, not English.
    // On PATCH the invariant is enforced POST-MERGE in the generated handler
    // (a partial payload legitimately omits the default locale), so no wire
    // refine — and a null locale entry means "delete this locale".
    const defaultLocale = config?.defaultLocale || 'en'
    const requiredFieldsCheck = requiredTranslatableFields.length > 0 && !isPatch
      ? `.refine(
    (translations) => translations.${defaultLocale} && ${requiredTranslatableFields.map(f => `translations.${defaultLocale}.${f.name}`).join(' && ')},
    { message: 'Translations for ${requiredTranslatableFields.map(f => f.name).join(', ')} (${defaultLocale}) are required' }
  )`
      : ''
    return `${allFieldsSchema},\n  translations: z.record(
    z.string(),
    z.object({
${translationsFieldSchema}
    })${isPatch ? '.nullable()' : ''}
  )${requiredFieldsCheck}`
  }
  return allFieldsSchema
}

// Build the default-values object body for the generated form state.
export function buildFieldsDefault(params: {
  fields: Field[]
  config: Record<string, any> | null
  hierarchy: HierarchyConfig
  cases: any
}): string {
  const { fields, config, hierarchy, cases } = params
  const hierarchyDefaultNames = hierarchy?.enabled ? ['parentId', 'path', 'depth', 'order'] : []
  let fieldDefaults = fields.filter(f => f.name !== 'id' && !hierarchyDefaultNames.includes(f.name)).map((f) => {
    const dependent = isDependentField(f)
    if (dependent) {
      return `${f.name}: null`
    }
    return `${f.name}: ${schemaDefaultLiteral(f) ?? f.default}`
  }).join(',\n    ')
  if (hierarchy?.enabled) {
    fieldDefaults = fieldDefaults ? `${fieldDefaults},\n    parentId: null` : 'parentId: null'
  }
  const hasTranslations = config?.translations?.collections?.[cases.plural]?.length > 0
  return hasTranslations ? `${fieldDefaults},\n    translations: {}` : fieldDefaults
}

// Build the table-columns array body for the generated list component.
function buildFieldsColumns(fields: Field[], config: Record<string, any> | null, cases: any): string {
  const baseColumns = fields.map(f =>
    `{ accessorKey: '${f.name}', header: '${f.name.charAt(0).toUpperCase() + f.name.slice(1)}' }`
  ).join(',\n  ')
  const hasTranslations = config?.translations?.collections?.[cases.plural]?.length > 0
  const translationsColumn = hasTranslations
    ? ',\n  { accessorKey: \'translations\', header: \'Translations\' }'
    : ''
  return baseColumns + translationsColumn
}

// Build the TypeScript interface body for the generated types.ts, keeping the
// optional/null-ness of each property in sync with the Zod schema.
export function buildFieldsTypes(params: {
  fields: Field[]
  config: Record<string, any> | null
  hierarchy: HierarchyConfig
  cases: any
}): string {
  const { fields, config, hierarchy, cases } = params
  const translatableFieldNames = config?.translations?.collections?.[cases.plural] || []
  const typeLines = fields.filter(f => f.name !== 'id').map((f) => {
    const dependent = isDependentField(f)
    let tsType = dependent ? 'string[] | null' : f.tsType
    if (f.meta?.required) {
      // Required ⇒ the zod schema enforces a present, non-null value, so the
      // interface must not widen to null (some tsTypes, e.g. date, default to
      // `T | null`). Otherwise FormData/New<Type> reject the validated body.
      tsType = tsType.replace(/\s*\|\s*null\b/g, '')
    } else if ((f.meta?.nullable || f.type === 'json') && !tsType.includes('null')) {
      // Non-required json/nullable fields are `.nullish()` in the zod schema
      // (the body may be null) — the interface must allow null to match.
      // NOTE: the SERVER body schema accepts null on every non-required field
      // (#1403); that wire tolerance lives on New<Type> via NullableOptionals
      // in the generated types.ts, NOT here — widening the read interface
      // would ripple null into every form binding and package consumer.
      tsType += ' | null'
    }
    // Translatable fields are validated as optional in the zod schema (the real
    // value lives in translations.<locale>; the root column is a cache/fallback) —
    // keep the interface optional to match, otherwise New<Type> rejects the body.
    const optional = !f.meta?.required || translatableFieldNames.includes(f.name)
    return `${f.name}${optional ? '?' : ''}: ${tsType}`
  })
  // Hierarchy system fields (parentId/path/depth/order) live in the DB schema and
  // are set by the generated POST endpoint, but aren't declared collection fields —
  // include them so New<Type> (used by create*) accepts them.
  if (hierarchy?.enabled) {
    typeLines.push(
      `${hierarchy.parentField || 'parentId'}?: string | null`,
      `${hierarchy.pathField || 'path'}?: string`,
      `${hierarchy.depthField || 'depth'}?: number`,
      `order?: number`
    )
  }
  return typeLines.join('\n  ')
}

function buildGeneratorData(params: {
  layer: string
  collection: string
  fields: Field[]
  hierarchy: { enabled: boolean; parentField?: string; pathField?: string; depthField?: string }
  sortable: { enabled: boolean }
  collab: { enabled: boolean }
  config: Record<string, any> | null
  collectionConfig: Record<string, any> | null
}) {
  const { layer, collection, fields, hierarchy, sortable, collab, config, collectionConfig } = params
  const cases = toCase(collection)
  const layerPascalCase = pascal(layer)
  const layerCamelCase = toLayerCamelCase(layer)

  const fieldsSchema = buildFieldsSchema({ fields, config, hierarchy, cases, layerCamelCase })
  // Wire-facing variants for the generated endpoints: accept null on every
  // non-required field (#1403). Kept separate from the client/form schema so
  // FormData never widens to null. The PATCH variant additionally allows
  // partial-locale translations (#1414).
  const serverFieldsSchema = buildFieldsSchema({ fields, config, hierarchy, cases, layerCamelCase, mode: 'server' })
  const patchFieldsSchema = buildFieldsSchema({ fields, config, hierarchy, cases, layerCamelCase, mode: 'server-patch' })

  const fieldsDefault = buildFieldsDefault({ fields, config, hierarchy, cases })

  const fieldsColumns = buildFieldsColumns(fields, config, cases)

  const fieldsTypes = buildFieldsTypes({ fields, config, hierarchy, cases })

  // Repeater fields with properties reference a named item schema (e.g.
  // `...SlotItemSchema`) in fieldsSchema. The composable exports those, but
  // server endpoints (POST/PATCH) validate the same body and need the schema
  // defined locally — without this they'd reference an undefined symbol and
  // the app 500s on boot. Emit the definitions as plain `const` for the server.
  const repeaterItemSchemasCode = fields
    .filter(f => f.type === 'repeater' && (f.meta?.translatableProperties || f.meta?.properties))
    .map(f => generateRepeaterItemSchema(f, layerCamelCase, cases.pascalCasePlural).code.replace(/^export /, ''))
    .join('\n\n')

  return {
    ...cases,
    originalCollectionName: collection,
    layer,
    layerPascalCase,
    layerCamelCase,
    fields,
    fieldsSchema,
    serverFieldsSchema,
    patchFieldsSchema,
    repeaterItemSchemasCode,
    fieldsDefault,
    fieldsColumns,
    fieldsTypes,
    hierarchy,
    sortable,
    collab,
    collectionConfig,
    display: collectionConfig?.display || null,
    publishable: collectionConfig?.publishable || false,
    kind: collectionConfig?.kind || 'data'
  }
}

// ---------------------------------------------------------------------------
// writeScaffold helpers — one per scaffold step
// ---------------------------------------------------------------------------

interface GeneratedFile {
  path: string
  content: string
}

interface HierarchyConfig {
  enabled: boolean
  parentField?: string
  pathField?: string
  depthField?: string
}

interface SortableConfig {
  enabled: boolean
}

// Sortable and tree collections always store their position in a column named
// `order` (#4439). `orderField: 'order'` is still accepted silently; any other
// value used to rename only SOME generated files (schema vs queries vs reorder
// endpoint disagreed), so it now stops the generator before anything is written.
function nestedOrderField(option: unknown): unknown {
  return option && typeof option === 'object' ? (option as Record<string, unknown>).orderField : undefined
}

function assertOrderFieldIsOrder(collectionConfig: Record<string, any> | null): void {
  const c = collectionConfig ?? {}
  const candidates = [
    nestedOrderField(c.hierarchy),
    nestedOrderField(c.sortable),
    c.sortable === true ? c.orderField : undefined
  ]
  const bad = candidates.find(value => value !== undefined && value !== 'order')
  if (bad === undefined) return
  throw new Error(`orderField "${String(bad)}" is not supported — sortable and tree collections always use "order" (#4439)`)
}

// A field may not share a name with one of the collection's own tree columns (#5474):
// the DB schema would drop the field, types.ts would list the name twice, and the
// form would show the tree picker in its place. Default names are already refused
// by loadFields (RESERVED_FIELD_NAMES); this catches renamed ones.
function assertNoHierarchyNameClash(fields: { name: string }[], hierarchy: HierarchyConfig, collection: string): void {
  if (!hierarchy.enabled) return
  const [parent, pathCol, depth] = hierarchyFields(hierarchy)
  const settings: Array<[string, string]> = [['parentField', parent], ['pathField', pathCol], ['depthField', depth]]
  for (const f of fields) {
    const hit = settings.find(([, col]) => col === f.name)
    if (hit) throw new Error(`Field "${f.name}" in collection "${collection}" clashes with the tree column set by hierarchy.${hit[0]} — rename the field or the setting (#5474)`)
  }
}

// Refuse a regeneration (without --force) that would write a new file importing
// something a kept file on disk doesn't export — a half-new set won't build (#4439).
// "Written" = the plan's toWrite: missing files, plus files updated from the record (#6046).
function assertNoHalfNewSet(files: GeneratedFile[], plan: ScaffoldPlan<GeneratedFile>, ctx: { base: string; layer: string; collection: string; force: boolean }): void {
  if (ctx.force) return
  const toWritePaths = new Set(plan.toWrite.map(f => f.path))
  const conflicts = findHalfNewConflicts(files, existsSync, p => readFileSync(p, 'utf8'), p => toWritePaths.has(p))
  if (conflicts.length === 0) return
  const lines = conflicts.map(c =>
    `  - ${path.relative(ctx.base, c.newFile)} needs ${c.missing.join(', ')} from ${path.relative(ctx.base, c.keptFile)}`
  )
  throw new Error(
    `Regenerating ${ctx.layer}/${ctx.collection} without --force would leave a half-new set of files:\n`
    + `${lines.join('\n')}\n`
    + 'The kept file was generated before this change. Re-run with --force to regenerate the whole collection (#4439).'
  )
}

// Refuse an update (#6046) that would rewrite a file so it no longer exports a name a
// KEPT file imports — kept = edited, without a record entry, or recorded under this
// collection but no longer generated (e.g. reorder.patch.ts after `sortable` is dropped).
function assertNoDroppedExports(files: GeneratedFile[], plan: ScaffoldPlan<GeneratedFile>, updateFrom: GeneratedRecord | null, ctx: { base: string; layer: string; collection: string }): void {
  if (!updateFrom || plan.updated.length === 0) return
  const conflicts = findDroppedExportConflicts(
    keptFilesForGuard(files, plan, updateFrom, ctx.base).map(p => ({ path: p, content: readFileSync(p, 'utf8') })),
    files.filter(f => plan.updated.includes(f.path))
  )
  if (conflicts.length === 0) return
  const lines = conflicts.map(c =>
    `  - ${path.relative(ctx.base, c.keptFile)} needs ${c.missing.join(', ')} from ${path.relative(ctx.base, c.updatedFile)}, which the update no longer exports`
  )
  throw new Error(
    `Updating ${ctx.layer}/${ctx.collection} would break a kept file:\n`
    + `${lines.join('\n')}\n`
    + 'The kept file was edited or is no longer generated. Re-run with --force to regenerate the whole collection, or fix the kept file first (#6046).'
  )
}

// Kept edited/unrecorded files, plus recorded files under the collection that this run no longer generates.
function keptFilesForGuard(files: GeneratedFile[], plan: ScaffoldPlan<GeneratedFile>, record: GeneratedRecord, base: string): string[] {
  const appDir = process.cwd()
  const prefix = `${toRecordKey(appDir, base)}/`
  const generated = new Set(files.map(f => f.path))
  const stale = Object.keys(record.files)
    .filter(k => k.startsWith(prefix))
    .map(k => path.resolve(appDir, k))
    .filter(p => !generated.has(p) && existsSync(p))
  return [...plan.keptEdited, ...plan.keptNoRecord, ...stale]
}

// Field-name drift between the schema and a collection's kept files (#5172), or null.
function collectionFieldDrift(layer: string, collection: string, fields: Field[]) {
  const typesPath = path.resolve('layers', layer, 'collections', toCase(collection).plural, 'types.ts')
  const drift = findFieldDrift(typesPath, fields.map(f => f.name), existsSync, p => readFileSync(p, 'utf8'))
  return drift ? { layer, collection, ...drift } : null
}

// Stop (without --force) when the schema's field names differ from the kept files (#5172).
function assertNoFieldDrift(layer: string, collection: string, fields: Field[], force: boolean): void {
  const drift = force ? null : collectionFieldDrift(layer, collection, fields)
  if (drift) throw new Error(formatFieldDriftError([drift]))
}

// The write loop, driven by the plan (#1260, #6046): write missing + updated files (all
// under --force), report updated/kept/preserved files; under --force list changed
// existing files as `↻ rewrote` and warn about overwritten uncommitted edits (#5172).
// Returns how many files were written.
async function writeScaffoldFiles(plan: ScaffoldPlan<GeneratedFile>, files: GeneratedFile[], base: string, force: boolean): Promise<number> {
  const rewritten = new Set(force ? changedExistingFiles(files) : [])
  const dirtyBeforeWrite = uncommittedAmong([...rewritten])
  const { toWrite } = plan
  const updated = new Set(plan.updated)
  for (const file of toWrite) {
    await fsp.writeFile(file.path, file.content, 'utf8')
    const mark = updated.has(file.path) ? '↻ updated' : rewritten.has(file.path) ? '↻ rewrote' : '✓'
    console.log(`  ${mark} ${path.relative(base, file.path)}`)
  }
  reportUpdateOutcome(plan, base)
  reportPreserved(plan.preserved, base)
  warnAboutRewrittenEdits(dirtyBeforeWrite, base)
  // Record what was written (#6035) — before the DB step, which can throw. seed.json is
  // example content and never recorded (#6017); kept files are not in toWrite.
  const appDir = process.cwd()
  saveGeneratedRecord(
    appDir,
    toWrite.filter(f => path.basename(f.path) !== 'seed.json').map(f => ({ rel: toRecordKey(appDir, f.path), content: f.content })),
    generatorProvenance()
  )
  return toWrite.length
}

// Non-fatal — a history recording failure should not block generation.
function recordScaffoldHistory(collection: string, fields: Field[], layer: string): void {
  try {
    recordGenerationHistory({
      collection,
      fields: fields.filter(f => f.name !== 'id').map(f => f.name),
      generator: 'crouton-cli',
      timestamp: new Date().toISOString(),
      layer,
    })
  } catch {
    // ignore
  }
}

function changedExistingFiles(files: GeneratedFile[]): string[] {
  return files.filter(f => existsSync(f.path) && readFileSync(f.path, 'utf8') !== f.content).map(f => f.path)
}

// The #6046 summary: how many untouched files were updated, which edited/unrecorded ones were kept.
function reportUpdateOutcome(plan: ScaffoldPlan<GeneratedFile>, base: string): void {
  if (plan.updated.length > 0) console.log(`  updated ${plan.updated.length} file(s) nobody edited since they were generated`)
  reportList(plan.keptEdited, `kept ${plan.keptEdited.length} file(s) you edited:`, base)
  reportList(plan.keptNoRecord, `kept ${plan.keptNoRecord.length} file(s) without a record:`, base)
  if (plan.updated.length > 0 && plan.keptEdited.length + plan.keptNoRecord.length > 0) {
    console.log(`  kept files are yours: run the app's typecheck after an update`)
  }
}

function reportList(paths: string[], heading: string, base: string): void {
  if (paths.length === 0) return
  console.log(`  ${heading}`)
  for (const p of paths) console.log(`     · ${path.relative(base, p)}`)
}

function reportPreserved(preserved: string[], base: string): void {
  if (preserved.length === 0) return
  console.log(`  ⏭ preserved ${preserved.length} existing file(s) — use --force to overwrite:`)
  for (const p of preserved) console.log(`     · ${path.relative(base, p)}`)
}

const runGit = (args: string[]): string => execFileSync('git', args, { stdio: 'pipe', encoding: 'utf8' })

// Under --force, BEFORE writing: which files about to be rewritten have uncommitted edits.
// Null when git is unavailable (#5172).
function uncommittedAmong(rewritten: string[]): string[] | null {
  if (rewritten.length === 0) return []
  const dirty = gitDirtyPaths(rewritten, runGit)
  if (dirty === null) return null
  // porcelain paths are relative to the repo root; match them back to the absolute paths
  return rewritten.filter(abs => dirty.some(d => abs === d || abs.endsWith(`/${d}`)))
}

// After writing: warn about overwritten uncommitted edits, or that there is no git to restore from.
function warnAboutRewrittenEdits(hit: string[] | null, base: string): void {
  if (hit === null) {
    console.log('  ⚠ not in a git repo (or git missing) — the rewritten files cannot be restored')
    return
  }
  if (hit.length > 0) {
    console.log(`  ⚠ had uncommitted edits, now overwritten: ${hit.map(p => path.relative(base, p)).join(', ')}`)
  }
}

// Resolve the structural options (hierarchy / sortable / collab) from the
// collection config or CLI flag.
function resolveStructureConfig(collectionConfig: Record<string, any> | null, hierarchyFlag: boolean): { hierarchy: HierarchyConfig; sortable: SortableConfig; collab: { enabled: boolean } } {
  assertOrderFieldIsOrder(collectionConfig)
  // Detect hierarchy configuration from collection config or CLI flag
  const hierarchy: HierarchyConfig = collectionConfig?.hierarchy === true || hierarchyFlag === true
    ? {
        enabled: true,
        parentField: 'parentId',
        pathField: 'path',
        depthField: 'depth'
      }
    : (typeof collectionConfig?.hierarchy === 'object'
        ? {
            enabled: true,
            parentField: collectionConfig.hierarchy.parentField || 'parentId',
            pathField: collectionConfig.hierarchy.pathField || 'path',
            depthField: collectionConfig.hierarchy.depthField || 'depth'
          }
        : { enabled: false })

  // Detect sortable configuration (simpler than hierarchy, just needs the `order` field for drag-and-drop)
  const sortable: SortableConfig = collectionConfig?.sortable === true || typeof collectionConfig?.sortable === 'object'
    ? { enabled: true }
    : { enabled: false }

  // Detect collab configuration (enables presence indicators in List.vue)
  const collab = collectionConfig?.collab === true
    ? { enabled: true }
    : { enabled: false }

  return { hierarchy, sortable, collab }
}

// Handle translation configuration.
// Priority: 1) field-level meta.translatable, 2) collection-level translatable, 3) config.translations.collections
// Returns the (possibly created or replaced) config object; when translatable
// fields are found, the existing config's translations map is updated in place
// so the caller's config object observes the merged field list.
export function resolveTranslationConfig(params: {
  fields: Field[]
  config: Record<string, any> | null
  collectionConfig: Record<string, any> | null
  noTranslations: boolean
  plural: string
}): Record<string, any> | null {
  const { fields, collectionConfig, noTranslations, plural } = params
  let { config } = params

  if (!noTranslations) {
    // Check for field-level translatable markers (meta.translatable: true)
    const fieldLevelTranslatable = fields
      .filter(f => f.meta?.translatable === true)
      .map(f => f.name)

    // Check for collection-level translatable flag (auto-detect common patterns)
    let collectionLevelTranslatable = []
    if (collectionConfig?.translatable === true) {
      const autoDetectFieldNames = ['name', 'title', 'description', 'label',
        'placeholder', 'helpText', 'content', 'message',
        'remarkPrompt', 'terms', 'conditions', 'notes']
      collectionLevelTranslatable = fields
        .filter(f => autoDetectFieldNames.includes(f.name)
          && f.translatableType === true)
        .map(f => f.name)
    }

    // Get config-level translatable fields
    const configLevelTranslatable = config?.translations?.collections?.[plural] || []

    // Merge all sources (field-level takes precedence, then collection-level, then config-level)
    const allTranslatableFields = [...new Set([
      ...fieldLevelTranslatable,
      ...collectionLevelTranslatable,
      ...configLevelTranslatable
    ])]

    if (allTranslatableFields.length > 0) {
      // Ensure config object exists
      if (!config) {
        config = {}
      }
      if (!config.translations) {
        config.translations = { collections: {} }
      }
      if (!config.translations.collections) {
        config.translations.collections = {}
      }
      config.translations.collections[plural] = allTranslatableFields

      // Log the source of translatable fields
      if (fieldLevelTranslatable.length > 0) {
        console.log(`↻ Field-level translatable: ${fieldLevelTranslatable.join(', ')}`)
      }
      if (collectionLevelTranslatable.length > 0) {
        console.log(`↻ Auto-detected translatable (collection-level): ${collectionLevelTranslatable.join(', ')}`)
      }
      if (configLevelTranslatable.length > 0 && fieldLevelTranslatable.length === 0 && collectionLevelTranslatable.length === 0) {
        console.log(`↻ Config-level translatable: ${configLevelTranslatable.join(', ')}`)
      }
    }
  } else if (noTranslations && config) {
    // Override config to disable translations if flag is set
    config = {
      ...config,
      translations: { collections: {} } // Clear all translation configurations
    }
  }

  return config
}

// Check for required modules/dependencies; aborts (exit 1) when dependencies
// are missing and --force is not set.
async function ensureRequiredDependencies(config: Record<string, any> | null, noTranslations: boolean, force: boolean): Promise<void> {
  console.log('↻ Checking for required dependencies...')
  const dependencies = await detectRequiredDependencies({
    ...config,
    noTranslations
  })

  if (dependencies.missing.length > 0) {
    const shouldContinue = displayMissingDependencies(dependencies)
    if (!shouldContinue && !force) {
      throw new Error('Aborting: missing required dependencies. Use --force to generate anyway (may result in broken code)')
    }
    if (force) {
      console.warn('⚠️  Continuing with --force despite missing dependencies')
    }
  } else {
    console.log('✓ All required dependencies found')
    // Ensure layers are extended in nuxt.config
    await ensureLayersExtended(dependencies.layers)
  }
}

// Manifest-driven detection + contributions: compute detection results, run the
// relevant packages' contribution functions, and attach the merged form/list
// enhancements to the generator data. Returns the (possibly updated)
// collectionConfig — a package contribution can auto-detect the form component.
async function applyManifestEnhancements(params: {
  data: Record<string, any>
  fields: Field[]
  config: Record<string, any> | null
  collectionConfig: Record<string, any> | null
  dialect: string
  collection: string
}): Promise<Record<string, any> | null> {
  const { data, fields, config, dialect, collection } = params
  let { collectionConfig } = params
  const { layerCamelCase } = data

  // Discover manifests (cached after first call) and compute detection results
  const manifests = await discoverManifests()
  const detectors = await getGeneratorDetectors(manifests)
  data.detected = computeDetection(fields, collectionConfig, detectors, layerCamelCase, data.collectionLayerMap)

  // Run contribution functions and attach enhancement results to data.
  // Include: the packages the app extends (#2286 — the only on-switch; core brings
  // auth/admin/i18n with it) AND packages whose detector matched fields.
  const allContributions = await getGeneratorContributions(manifests)
  const extendedPackages = new Set(resolveExtendedPackages(process.cwd()))

  // Auto-include packages that detected matching fields in this collection's schema
  const detected = data.detected as DetectionResult
  const detectedPackages = new Set<string>()
  if (detected.editorFields?.length) detectedPackages.add('crouton-editor')
  if (detected.assetFields?.length) detectedPackages.add('crouton-assets')
  if (detected.hasAddress) detectedPackages.add('crouton-maps')
  if (detected.collabEnabled) detectedPackages.add('crouton-collab')

  const contributions = allContributions.filter(({ packageId }) =>
    extendedPackages.has(packageId) || detectedPackages.has(packageId)
  )
  const translatableFieldNames = config?.translations?.collections?.[toCase(collection).plural] || []
  data.formEnhancements = runFormContributions(contributions, data, dialect)
  data.listEnhancements = runListContributions(contributions, data, translatableFieldNames)

  return collectionConfig
}

// Print the dry-run plan (what would be generated) without writing anything.
function printDryRunPlan(params: {
  base: string
  layer: string
  cases: any
  layerPascalCase: string
  hierarchy: HierarchyConfig
  collectionConfig: Record<string, any> | null
  fields: Field[]
  seed: boolean
  seedCount: number
  tests: boolean
  noDb: boolean
}): void {
  const { base, layer, cases, layerPascalCase, hierarchy, collectionConfig, fields, seed, seedCount, tests, noDb } = params
  const apiPath = `${layer}-${cases.plural}`
  console.log('DRY RUN - Would generate:')
  if (hierarchy.enabled) {
    console.log(`\n🌳 HIERARCHY ENABLED - Additional files will be generated:`)
    console.log(`   • Database fields: parentId, path, depth, order`)
    console.log(`   • Tree queries: getTreeData(), updatePosition(), reorderSiblings()`)
    console.log(`   • API endpoints: [id]/move.patch.ts, reorder.patch.ts`)
    console.log(`   • Form: Parent picker component\n`)
  }
  console.log(`• ${base}/app/components/Form.vue`)
  console.log(`• ${base}/app/components/List.vue`)

  // Show repeater components
  const repeaterFields = fields.filter(f => f.type === 'repeater')
  const repeaterComponents = new Set()
  for (const field of repeaterFields) {
    const componentName = field.meta?.repeaterComponent
    if (componentName && !repeaterComponents.has(componentName)) {
      repeaterComponents.add(componentName)
      console.log(`• ${base}/app/components/${componentName}.vue [PLACEHOLDER]`)
    }
  }

  console.log(`• ${base}/app/composables/use${layerPascalCase}${cases.pascalCasePlural}.ts`)
  console.log(`• ${base}/server/api/teams/[id]/${apiPath}/index.get.ts`)
  console.log(`• ${base}/server/api/teams/[id]/${apiPath}/index.post.ts`)
  console.log(`• ${base}/server/api/teams/[id]/${apiPath}/[${cases.camelCase}Id].patch.ts`)
  console.log(`• ${base}/server/api/teams/[id]/${apiPath}/[${cases.camelCase}Id].delete.ts`)
  if (hierarchy.enabled) {
    console.log(`• ${base}/server/api/teams/[id]/${apiPath}/[${cases.camelCase}Id]/move.patch.ts`)
    console.log(`• ${base}/server/api/teams/[id]/${apiPath}/reorder.patch.ts`)
  }
  console.log(`• ${base}/server/database/queries.ts`)
  console.log(`• ${base}/server/database/schema.ts`)
  if (seed) {
    console.log(`• ${base}/server/database/seed.ts (${seedCount} records)`)
  }
  console.log(`• ${base}/types.ts`)
  if (tests) {
    console.log(`• ${base}/${layerPascalCase}${cases.pascalCasePlural}.test.ts (schema smoke)`)
    console.log(`• ${base}/${layerPascalCase}${cases.pascalCasePlural}.api.test.ts (route handlers)`)
  }
  console.log(`• ${base}/nuxt.config.ts`)
  console.log(`• layers/${layer}/nuxt.config.ts (layer root config)`)
  console.log(`• nuxt.config.ts (root config - add layer to extends)`)
  if (!noDb) {
    console.log(`• Would update server/db/schema.ts`)
    console.log(`• Would generate database migration`)
  }

  if (repeaterComponents.size > 0) {
    console.log(`\n• Would generate ${repeaterComponents.size} placeholder repeater component(s):`)
    repeaterComponents.forEach((name) => {
      console.log(`   - ${name}.vue`)
    })
  }
}

// Resolve the collection's API path segment.
// For system collections, use simplified naming without layer prefix.
function resolveApiPath(layer: string, collection: string, cases: any): string {
  if (layer.startsWith('crouton-')) {
    // System collection: use crouton-<collection_name> format
    // e.g., crouton-events + collectionEvents -> crouton-collection-events
    return toSnakeCase(`crouton_${collection}`).replace(/_/g, '-')
  }
  // Use layer-prefixed API path
  return `${layer}-${cases.plural}`
}

// Create the collection's directory structure.
async function createCollectionDirs(base: string, apiPath: string, hierarchy: HierarchyConfig, cases: any): Promise<void> {
  const dirs = [
    path.join(base, 'app', 'components'),
    path.join(base, 'app', 'composables'),
    path.join(base, 'server', 'api', 'teams', '[id]', apiPath),
    path.join(base, 'server', 'database')
  ]

  // Add subdirectory for move endpoint when hierarchy is enabled
  if (hierarchy.enabled) {
    dirs.push(path.join(base, 'server', 'api', 'teams', '[id]', apiPath, `[${cases.camelCase}Id]`))
  }

  for (const dir of dirs) {
    await fsp.mkdir(dir, { recursive: true })
  }

  console.log('✓ Directory structure created')
}

// Every collection folder already generated under layers/<layer>/collections/ (#4447),
// lowercased folder name → layer. First layer wins on a duplicate name.
async function discoverGeneratedCollections(): Promise<Map<string, string>> {
  const map = new Map<string, string>()
  for (const layer of await getAllLayers()) {
    for (const name of await getAllCollectionsInLayer(layer)) {
      const key = name.toLowerCase()
      if (!map.has(key)) map.set(key, layer)
    }
  }
  return map
}

// Map every configured collection name to its layer (used by the queries
// generator to resolve cross-collection references).
// Package-owned collections (#2311) are added by plural directory name; the app's own
// entries win on a clash (an app `shop/assets` next to the assets package stays the app's).
// Collections already generated in the app (`disk`, folder name → layer, #4447) sit between:
// order is config targets > disk > package-owned.
// Exported only so the unit test can call it.
export function buildCollectionLayerMap(config: Record<string, any> | null, owned: Map<string, OwnedRefTarget> = new Map(), disk: Map<string, string> = new Map()): Map<string, string> {
  const map = configCollectionLayers(config?.targets)
  addMissing(map, disk)
  addMissing(map, new Map([...owned].map(([dir, t]) => [dir, t.layer])))
  return map
}

// Config targets → lowercased collection name → layer.
function configCollectionLayers(targets: Array<{ layer: string, collections: string[] }> = []): Map<string, string> {
  const map = new Map<string, string>()
  for (const t of targets) {
    for (const c of t.collections) map.set(c.toLowerCase(), t.layer)
  }
  return map
}

// Copy entries from `source` into `map` only where `map` has no entry yet (earlier source wins).
function addMissing(map: Map<string, string>, source: Map<string, string>): void {
  for (const [dir, layer] of source) {
    if (!map.has(dir)) map.set(dir, layer)
  }
}

// Every name a `refTarget` may legitimately use (#1957). BOTH forms are accepted because
// `refTarget` names the generated DIRECTORY — which is the PLURAL — while the config (and so
// `buildCollectionLayerMap`) is keyed by the collection name as written. apps/velo configures
// `location` and its schema correctly says `refTarget: "locations"`; checking only the config
// key would reject that valid, shipping schema. Verified by scanning every schema in the repo.
// Plus every collection already generated in the app (#4447) — by FOLDER name only, no
// singular/plural variant, because the import uses the raw `refTarget` as the folder.
// Plus every collection an extended package owns (#2311), in both spellings.
// Exported only so the unit test can call it.
export function buildKnownRefTargets(config: Record<string, any> | null, owned: Map<string, OwnedRefTarget> = new Map(), disk: Map<string, string> = new Map()): Set<string> {
  const configNames = [...buildCollectionLayerMap(config).keys()]
    .flatMap(key => [key, toCase(key).plural.toLowerCase()])
  return new Set([...configNames, ...disk.keys(), ...ownedRefTargetNames(owned)])
}

type LabelSourceField = { name: string, type?: string, refTarget?: string, refScope?: string, meta?: Record<string, any> }

// Read a target schema file into name/type/refTarget/meta, for both schema shapes
// (same normalisation as loadFields). Missing or unparseable → null (validateConfig
// already reports missing files; the label default must never fail the build).
async function readLabelSourceFields(file: string): Promise<LabelSourceField[] | null> {
  try {
    const obj = JSON.parse(await fsp.readFile(file, 'utf8')) as Record<string, any>
    if (Array.isArray(obj.fields)) {
      return (obj.fields as Array<Record<string, any>>).map(({ name, type, refTarget, refScope: _refScope, ...meta }) => ({ name, type, refTarget, meta }))
    }
    return Object.entries(obj).map(([name, def]) => ({ name, type: def?.type, refTarget: def?.refTarget, meta: def?.meta ?? {} }))
  } catch {
    return null
  }
}

// lowercased refTarget → the field the generated picker labels the target's items by (#5105).
// A self-reference uses this collection's own fields; any other target is found in the
// config's `collections` by either spelling (as buildKnownRefTargets), and its fieldsFile is
// read raw. Unknown targets get no entry, so the picker keeps its own `title` default.
// Exported only so the unit test can call it.
export async function buildRefLabelFields({ fields, config, collection }: { fields: Field[] | LabelSourceField[], config: Record<string, any> | null, collection: string }): Promise<Map<string, string>> {
  const own = fields as LabelSourceField[]
  const selfNames = nameSpellings(collection)
  const map = new Map<string, string>()
  for (const target of collectRefTargets(own)) {
    const targetFields = selfNames.includes(target) ? own : await loadConfigTargetFields(config, target)
    const label = targetFields ? defaultLabelField(targetFields) : undefined
    if (label) map.set(target, label)
  }
  return map
}

// A collection name in both spellings, lowercased (the #1957 both-spellings rule).
function nameSpellings(name: string): string[] {
  return [name.toLowerCase(), toCase(name).plural.toLowerCase()]
}

// Distinct lowercased app refTargets (adapter-scoped and `:`-prefixed targets skipped).
function collectRefTargets(fields: LabelSourceField[]): Set<string> {
  const isAppRef = (f: LabelSourceField) => !!f.refTarget && f.refScope !== 'adapter' && !f.refTarget.startsWith(':')
  return new Set(fields.filter(isAppRef).map(f => f.refTarget!.toLowerCase()))
}

// The target's fields via its config `collections` entry, or null when it can't be found/read.
async function loadConfigTargetFields(config: Record<string, any> | null, target: string): Promise<LabelSourceField[] | null> {
  const collections: Array<Record<string, any>> = config?.collections ?? []
  const entry = collections.find(c => typeof c?.name === 'string' && nameSpellings(c.name).includes(target))
  if (!entry?.fieldsFile) return null
  const relative = config?._configDir && !path.isAbsolute(entry.fieldsFile)
  return readLabelSourceFields(relative ? path.resolve(config!._configDir, entry.fieldsFile) : entry.fieldsFile)
}

// Build the core file set every collection gets: components, composable, CRUD
// endpoints (+ hierarchy/sortable endpoints), queries, schema, types, the layer
// nuxt.config and README.
function buildCoreScaffoldFiles(params: {
  base: string
  apiPath: string
  data: Record<string, any>
  config: Record<string, any> | null
  collectionConfig: Record<string, any> | null
  dialect: string
  layer: string
  cases: any
  layerPascalCase: string
  hierarchy: HierarchyConfig
  sortable: SortableConfig
  /** refTarget (plural dir) → the owning package's schema export (#2311) */
  owned?: Map<string, OwnedRefTarget>
}): GeneratedFile[] {
  const { base, apiPath, data, config, collectionConfig, dialect, layer, cases, layerPascalCase, hierarchy, sortable, owned } = params

  // All endpoints now use @crouton/auth for team-based authentication
  const files: GeneratedFile[] = [
    {
      path: path.join(base, 'app', 'components', '_Form.vue'),
      content: generateFormComponent(data, config)
    },
    {
      path: path.join(base, 'app', 'components', 'List.vue'),
      content: generateListComponent(data, config)
    },
    {
      path: path.join(base, 'app', 'composables', `use${layerPascalCase}${cases.pascalCasePlural}.ts`),
      content: generateComposable(data, config)
    },
    {
      path: path.join(base, 'server', 'api', 'teams', '[id]', apiPath, 'index.get.ts'),
      content: generateGetEndpoint(data, config)
    },
    {
      path: path.join(base, 'server', 'api', 'teams', '[id]', apiPath, 'index.post.ts'),
      content: generatePostEndpoint(data, config)
    },
    {
      path: path.join(base, 'server', 'api', 'teams', '[id]', apiPath, `[${cases.camelCase}Id].patch.ts`),
      content: generatePatchEndpoint(data, config)
    },
    {
      path: path.join(base, 'server', 'api', 'teams', '[id]', apiPath, `[${cases.camelCase}Id].delete.ts`),
      content: generateDeleteEndpoint(data, config)
    },
    {
      path: path.join(base, 'server', 'database', 'queries.ts'),
      content: generateQueries(data, config, layer, data.collectionLayerMap ?? buildCollectionLayerMap(config, owned), owned)
    },
    {
      path: path.join(base, 'server', 'database', 'schema.ts'),
      content: generateSchema(data, dialect, config)
    },
    {
      path: path.join(base, 'types.ts'),
      content: generateTypes(data, config)
    },
    {
      path: path.join(base, 'nuxt.config.ts'),
      content: generateNuxtConfig(data)
    },
    {
      path: path.join(base, 'README.md'),
      content: generateCollectionReadme(data, config)
    }
  ]

  // Add hierarchy endpoint files when hierarchy is enabled
  if (hierarchy.enabled) {
    files.push(
      {
        path: path.join(base, 'server', 'api', 'teams', '[id]', apiPath, `[${cases.camelCase}Id]`, 'move.patch.ts'),
        content: generateMoveEndpoint(data, config)
      },
      {
        path: path.join(base, 'server', 'api', 'teams', '[id]', apiPath, 'reorder.patch.ts'),
        content: generateReorderEndpoint(data, config)
      }
    )
  } else if (sortable.enabled) {
    // Add reorder endpoint only for sortable collections (no move endpoint needed for simple sorting)
    files.push({
      path: path.join(base, 'server', 'api', 'teams', '[id]', apiPath, 'reorder.patch.ts'),
      content: generateReorderEndpoint(data, config)
    })
  }

  return files
}

// Detect repeater fields and generate their field components (Input / Select /
// CardMini). These are the source fields that other collections will depend on.
// Creates each field's component folder as a side effect.
async function buildRepeaterComponentFiles(base: string, fields: Field[], data: Record<string, any>): Promise<GeneratedFile[]> {
  const files: GeneratedFile[] = []
  const repeaterFields = fields.filter(f => f.type === 'repeater')
  const generatedFieldComponents = new Set()

  for (const field of repeaterFields) {
    if (!generatedFieldComponents.has(field.name)) {
      generatedFieldComponents.add(field.name)

      // Generate folder name in PascalCase (e.g., 'slots' -> 'Slot')
      const fieldCases = toCase(field.name)
      const fieldFolderName = fieldCases.pascalCase

      // Create Field folder directory
      const fieldFolderPath = path.join(base, 'app', 'components', fieldFolderName)
      await fsp.mkdir(fieldFolderPath, { recursive: true })

      // Generate all three field components (pass full field object for translatableProperties support)
      const { input, select, cardMini } = generateFieldComponents(field, data)

      files.push({
        path: path.join(fieldFolderPath, 'Input.vue'),
        content: input
      })
      files.push({
        path: path.join(fieldFolderPath, 'Select.vue'),
        content: select
      })
      files.push({
        path: path.join(fieldFolderPath, 'CardMini.vue'),
        content: cardMini
      })
    }
  }

  return files
}

// A kept seed.json (#6017): say it was kept, then warn (never fail) where its rows
// no longer fit the schema. An unreadable file gets one warning and the run goes on.
function reportKeptSeedFixture(seedPath: string, data: Record<string, any>): void {
  const rel = path.relative(process.cwd(), seedPath)
  console.log(`  kept example content: ${rel} (delete it to get fresh sample rows)`)
  const fixture = readKeptSeedFixture(seedPath, rel)
  if (fixture === undefined) return
  const warnings = seedFixtureWarnings({
    label: `${data.layer}/${data.originalCollectionName}`,
    fixture,
    fields: data.fields,
    hierarchy: data.hierarchy
  })
  warnings.forEach(w => console.log(`  ⚠ ${w}`))
}

// Parse a kept seed.json; on failure print one warning and return undefined.
function readKeptSeedFixture(seedPath: string, rel: string): unknown {
  try {
    return JSON.parse(readFileSync(seedPath, 'utf8'))
  }
  catch (err) {
    console.log(`  ⚠ could not read ${rel}: ${err instanceof Error ? err.message : String(err)}`)
    return undefined
  }
}

// The drizzle-seed seed.ts (--seed); follows --force like any scaffold file.
function buildSeedTsFile(base: string, data: Record<string, any>, config: Record<string, any> | null, seedCount: number): GeneratedFile {
  console.log(`  Generating seed.ts (${seedCount} records)`)
  return {
    path: path.join(base, 'server', 'database', 'seed.ts'),
    content: generateSeedFile(data, {
      seedCount,
      teamId: config?.seed?.defaultTeamId || 'seed-team'
    })
  }
}

// The editable seed.json fixture, or null when the collection gets none
// (hierarchy collections) or keeps the one it has (#6017).
function buildSeedJsonFile(base: string, data: Record<string, any>): GeneratedFile | null {
  // seed.json is example content, not code (#6017): an existing one is NEVER
  // rewritten, with or without --force. It is checked against the schema instead
  // (warnings only, exit 0). The check runs before generateSeedFixture so a
  // hand-made seed.json of a hierarchy collection is kept and checked too.
  const seedPath = path.join(base, 'seed.json')
  if (existsSync(seedPath)) {
    reportKeptSeedFixture(seedPath, data)
    return null
  }
  const seedFixture = generateSeedFixture(data)
  if (!seedFixture) return null
  console.log(`  Generating seed.json (${seedFixture.rows.length} sample rows)`)
  return { path: seedPath, content: `${JSON.stringify(seedFixture, null, 2)}\n` }
}

// Build the seed artifacts: the optional drizzle-seed seed.ts (--seed) and the
// always-emitted editable seed.json fixture (#298).
function buildSeedFiles(params: {
  base: string
  data: Record<string, any>
  config: Record<string, any> | null
  seed: boolean
  seedCount: number
}): GeneratedFile[] {
  const { base, data, config, seed, seedCount } = params
  // seed.ts only with --seed. seed.json: an editable fixture with a few
  // auto-derived sample rows, so a freshly deployed app's public surfaces aren't
  // empty (#298). The app seed runner (crouton-seed) loads it; edit it to replace
  // the samples with real content.
  const files = [
    seed ? buildSeedTsFile(base, data, config, seedCount) : null,
    buildSeedJsonFile(base, data)
  ]
  return files.filter((f): f is GeneratedFile => f !== null)
}

// Build the per-collection tests — the schema-smoke test (#785) and the API
// route handler test (#791). Caller gates on --tests (off by default, #2286).
function buildCollectionTestFiles(params: {
  base: string
  data: Record<string, any>
  config: Record<string, any> | null
  cases: any
  layerPascalCase: string
}): GeneratedFile[] {
  const { base, data, config, cases, layerPascalCase } = params
  const files: GeneratedFile[] = []

  // Emit a schema-smoke test next to the collection (#785) — opt-in via --tests since
  // #2286 (generated CRUD is covered by the e2e fixture smoke). Runtime-free (zod only): asserts the generated
  // Zod schema accepts a valid record and rejects an invalid one. The e2e
  // fixture smoke owns boot + CRUD; this is the unit-level complement.
  files.push({
    path: path.join(base, `${layerPascalCase}${cases.pascalCasePlural}.test.ts`),
    content: generateCollectionTest(data, config),
  })
  console.log(`  Generating ${layerPascalCase}${cases.pascalCasePlural}.test.ts (schema smoke)`)

  // Emit the API route handler test (#791) — the depth deferred from #788.
  // Drives the generated handlers with mocked team-auth + queries and a fake
  // H3 event to cover team-scoping (unauth → rejected; queries called with the
  // resolved team id) and error paths (invalid body → rejected, missing id →
  // 400, not-found → 404). Same --tests gate.
  files.push({
    path: path.join(base, `${layerPascalCase}${cases.pascalCasePlural}.api.test.ts`),
    content: generateApiTest(data, config),
  })
  console.log(`  Generating ${layerPascalCase}${cases.pascalCasePlural}.api.test.ts (route handlers)`)

  return files
}

// Update the layer root nuxt.config (extend the new collection, wire i18n when
// translations are enabled) and add the layer to the root nuxt.config extends.
async function updateLayerAndRootConfigs(params: {
  layer: string
  collection: string
  config: Record<string, any> | null
  cases: any
}): Promise<void> {
  const { layer, collection, config, cases } = params

  // Check if we're using translations
  const hasTranslations = config?.translations?.collections?.[cases.plural]?.length > 0

  // Extract locale codes from config (default: en, nl, fr for backward compat)
  const localeCodes: string[] = config?.locales?.length
    ? config.locales.map((l: any) => typeof l === 'string' ? l : l.code)
    : ['en']

  // Update layer root nuxt.config.ts to extend the new collection (and translations layer if needed)
  await updateLayerRootConfig(layer, collection, hasTranslations, localeCodes)

  // Create i18n locale files when translations are enabled
  if (hasTranslations) {
    await setupLayerI18n(layer, collection, localeCodes)
  }

  // Update root nuxt.config.ts to extend the layer
  const rootConfigPath = path.resolve('nuxt.config.ts')
  const nuxtResult = await addToNuxtConfigExtends(rootConfigPath, `./layers/${layer}`)
  if (nuxtResult.added) {
    console.log(`✓ Updated root nuxt.config.ts to extend layer '${layer}'`)
  } else if (nuxtResult.reason === 'already in config') {
    console.log(`✓ Root nuxt.config.ts already extends layer '${layer}'`)
  } else {
    console.error(`! Could not update root nuxt.config.ts: ${nuxtResult.reason}`)
    console.log(`  Please manually add './layers/${layer}' to the extends array`)
  }
}

// Register the collection in the app.config crouton collections registry.
async function registerCollectionInAppConfig(params: {
  layer: string
  cases: any
  layerPascalCase: string
  layerCamelCase: string
}): Promise<void> {
  const { layer, cases, layerPascalCase, layerCamelCase } = params
  const collectionKey = `${layerCamelCase}${cases.pascalCasePlural}`
  const configExportName = `${layerCamelCase}${cases.pascalCasePlural}Config`
  const registryPath = await resolveAppConfigPath()
  const composablePath = path.resolve('layers', layer, 'collections', cases.plural, 'app', 'composables', `use${layerPascalCase}${cases.pascalCasePlural}.ts`)
  const rel = path.relative(path.dirname(registryPath), composablePath).replace(/\\/g, '/')
  const importSource = (rel.startsWith('.') ? rel : `./${rel}`).replace(/(\.ts|\.mts|\.cts|\.js|\.mjs|\.cjs)$/, '')
  const registryResult = await addToAppConfig(registryPath, collectionKey, configExportName, importSource)
  if (registryResult.created) {
    console.log(`↻ Creating app.config.ts with crouton collections`)
    console.log(`✓ Created app.config.ts with "${collectionKey}" entry`)
  } else if (registryResult.added) {
    console.log(`✓ Updated app.config.ts with "${collectionKey}" entry`)
  } else if (registryResult.reason === 'already registered') {
    console.log(`✓ Collection "${collectionKey}" already in registry`)
  } else {
    console.error(`Failed to update registry: ${registryResult.reason}`)
  }
}

async function writeScaffold({ layer, collection, fields, dialect, dryRun, noDb, force = false, noTranslations = false, config = null, collectionConfig = null, hierarchy: hierarchyFlag = false, seed = false, seedCount = 25, tests = false, updateFrom }: WriteScaffoldOptions): Promise<MigrationOutcome | null> {
  // REFUSE an unresolvable relation BEFORE anything is written or installed (#1957). The queries
  // generator would otherwise fall through its `// or unknown — fall back to existing behavior`
  // branch and emit an import to a collection that does not exist, turning a local, obvious
  // mistake into an opaque build failure minutes later (the #1825 chores case). We hold the full
  // collection map right here, so this is the cheapest possible place to catch it.
  // A collection an EXTENDED package owns (`refTarget: "assets"`) is a valid target too (#2311):
  // the queries file imports its table from the package, the UI uses its registered key.
  const owned = ownedRefTargets(await discoverManifests(), resolveExtendedPackages(process.cwd()))
  // Collections the app already generated (#4447) — `crouton generate` passes no config, so
  // without these a sibling under layers/ would be unknown.
  const disk = await discoverGeneratedCollections()
  validateRefTargets(fields, buildKnownRefTargets(config, owned, disk), collection)

  // REFUSE a collection a package ships end to end (#2278) — a second copy would fork it.
  assertNoOwnedCollections({ targets: [{ layer, collections: [collection] }] }, await discoverManifests())

  const cases = toCase(collection)
  const base = path.resolve('layers', layer, 'collections', cases.plural)

  // STOP when the schema's field names no longer match the kept files (#5172): without
  // --force those files are kept, so the change would be dropped while reporting success.
  // Before the dry-run branch so a dry run reports it too, and before anything is written.
  assertNoFieldDrift(layer, collection, fields, force)

  // Detect structural options (hierarchy / sortable / collab)
  const { hierarchy, sortable, collab } = resolveStructureConfig(collectionConfig, hierarchyFlag)
  assertNoHierarchyNameClash(fields, hierarchy, collection)

  // Handle translation configuration
  config = resolveTranslationConfig({ fields, config, collectionConfig, noTranslations, plural: cases.plural })

  // A translatable `slug` that is required/unique is refused here, before anything is written (#5346)
  const slugOptIn = resolveSlugOptIn({ fields, config, plural: cases.plural, collection })
  // …and an opted-in slug fills from a translatable title field, else it is refused too (#5356)
  if (slugOptIn) {
    resolveSlugTitleField({ config, plural: cases.plural, collection, display: collectionConfig?.display })
  }

  // Prepare data for all generators
  // Typed as Record<string, any> so contribution results can be attached dynamically
  const data: Record<string, any> = buildGeneratorData({ layer, collection, fields, hierarchy, sortable, collab, config, collectionConfig })
  const { layerPascalCase, layerCamelCase } = data
  // refTarget → owning layer, for every generator that turns a reference into a collection key
  data.collectionLayerMap = buildCollectionLayerMap(config, owned, disk)
  // lowercased refTarget → the target's default picker label field (#5105)
  data.refLabelFields = await buildRefLabelFields({ fields, config, collection })

  // Manifest-driven detection + contributions (may auto-detect the form component)
  collectionConfig = await applyManifestEnhancements({ data, fields, config, collectionConfig, dialect, collection })

  if (dryRun) {
    printDryRunPlan({ base, layer, cases, layerPascalCase, hierarchy, collectionConfig, fields, seed, seedCount, tests, noDb })
    return null
  }

  // Check for required modules/dependencies (writes nuxt.config.ts — never in a dry run)
  await ensureRequiredDependencies(config, noTranslations, force)

  // Create directories
  const apiPath = resolveApiPath(layer, collection, cases)
  await createCollectionDirs(base, apiPath, hierarchy, cases)

  // Generate all files using modules
  const files: GeneratedFile[] = [
    ...buildCoreScaffoldFiles({ base, apiPath, data, config, collectionConfig, dialect, layer, cases, layerPascalCase, hierarchy, sortable, owned }),
    ...await buildRepeaterComponentFiles(base, fields, data),
    ...buildSeedFiles({ base, data, config, seed, seedCount }),
    ...(tests ? buildCollectionTestFiles({ base, data, config, cases, layerPascalCase }) : [])
  ]

  // Write all files. Per-collection scaffold files are user-editable, so regeneration
  // must NOT silently clobber hand-edits: skip a file that already exists unless --force
  // is set (which the generated files' own "regeneration requires --force" note promises).
  // Files that don't exist yet are always written, so a schema change still scaffolds new
  // artifacts. Derived machine-owned files (schema index, registries, app.config.ts) are
  // written by later steps and keep always-rewriting — only these scaffold files are guarded.
  // One exception (#4439): if a NEW file imports something a KEPT file on disk doesn't
  // export (e.g. the collection just became sortable), stop before writing anything —
  // a half-new set would not build. A plainly deleted file still comes back as before.
  // Since #6046 a plain `crouton config` with a readable record also UPDATES existing
  // files nobody edited (their content still matches the record's sha256) and keeps
  // edited ones; the plan says which. A second guard stops an update that would drop
  // an export a kept file imports. Both guards run per collection.
  const plan = planScaffoldWrites(files, { force, updateFrom, appDir: process.cwd(), exists: existsSync, read: p => readFileSync(p, 'utf8') })
  assertNoHalfNewSet(files, plan, { base, layer, collection, force })
  assertNoDroppedExports(files, plan, updateFrom, { base, layer, collection })

  const written = await writeScaffoldFiles(plan, files, base, force)

  // Note: team-auth utility is provided by @fyit/crouton-auth (bundled via crouton-core)
  // No need to generate it per-layer

  // Update the layer root + root nuxt.config (and i18n locale files when needed)
  await updateLayerAndRootConfigs({ layer, collection, config, cases })

  // Create database table if requested
  let migration: MigrationOutcome | null = null
  if (!noDb) {
    migration = await runDatabaseSetup([{ name: collection, layer }], force)
  }

  // Update collection registry
  await registerCollectionInAppConfig({ layer, cases, layerPascalCase, layerCamelCase })

  // Record generation history for DevTools Generators tab — only when a scaffold file was
  // written: a run that kept every file generated nothing (#5172).
  if (written > 0) recordScaffoldHistory(cases.plural, fields, layer)

  console.log(`\n✓ Successfully generated collection '${cases.plural}' in layer '${layer}'`)
  return migration
}

interface PostGenerationOptions {
  allCollections: Array<{ name: string; layer: string; fields: Field[] }>
  /** Every configured collection (not just this run's) — the layout spans them all, also under `--only` (#5104). */
  layoutCollections: GeneratedCollection[]
  config: Record<string, any>
  dryRun: boolean
  noDb: boolean
  force: boolean
}

// Batch database setup: update the schema index for every generated collection,
// ensure the i18n schema, and run the database migration once.
// Generate the migration for the just-updated schema: drizzle-kit against the
// resolved sources (WS1a) with the duplicate gate (WS1b), no Nuxt process (#1445
// WS2). Throws on a HARD failure (duplicate table / drizzle error) so the bin
// exits non-zero + prints a recipe; a SOFT deferral (unresolvable extends) prints
// its recipe and returns (exit 0).
async function runMigrationStep(appDir: string = process.cwd()): Promise<MigrationOutcome> {
  let result
  try {
    result = await generateMigrations(appDir)
  } catch (err) {
    if (err instanceof DuplicateTableError) {
      console.error(`\n✗ ${err.message}`)
      console.error(`  Two different tables share the name "${err.table}". Rename one, then re-run.`)
    }
    throw err
  }
  if (result.generated) {
    console.log(`\n✓ Database migration generated`)
    return { deferred: false, recipe: [], unresolved: [] }
  }
  if (result.reason === 'deferred') {
    console.log(result.cause === 'no-db-generate-script'
      ? `\n↻ Migration deferred — the app has no db:generate script:`
      : `\n↻ Migration deferred — resolve the app's layers first, then re-run:`)
    for (const step of result.recipe) console.log(`     ${step}`)
    return { deferred: true, cause: result.cause, recipe: result.recipe, unresolved: result.unresolved }
  }
  console.error(`\n✗ Database migration was NOT generated`)
  if (result.detail) console.error(`  ${result.detail}`)
  console.error(`  Fix, then re-run: pnpm db:generate`)
  throw new Error('migration generation failed')
}

// The one database step for both paths: schema index → translations_ui → migration.
// Throws on any failure so the CLI exits non-zero.
async function runDatabaseSetup(allCollections: Array<{ name: string; layer: string }>, force: boolean): Promise<MigrationOutcome> {
  console.log(`\n${'═'.repeat(60)}`)
  console.log(`  DATABASE SETUP`)
  console.log(`${'═'.repeat(60)}\n`)
  console.log(`Updating schema index for ${allCollections.length} collections...`)

  // Update schema index for each collection
  for (const col of allCollections) {
    const { exportName: colExportName, importPath: colImportPath, schemaIndexPath: colSchemaIndexPath } = await buildSchemaExportNames(col.name, col.layer)
    const colSchemaResult = await addNamedSchemaExport(colSchemaIndexPath, colExportName, colImportPath, force)
    if (!colSchemaResult.added && colSchemaResult.reason !== 'already exported') {
      throw new Error(`Failed to update schema index for ${col.name}: ${colSchemaResult.reason}. Use --force to override or choose a different name.`)
    }
  }

  // Always export i18n schema since crouton-i18n is bundled with @fyit/crouton-core
  // Note: exportI18nSchema() already calls registerTranslationsUiCollection() internally
  console.log(`\n↻ Ensuring translations_ui table...`)
  await exportI18nSchema(force)

  // Generate the migration once for all collections — no Nuxt process (#1445 WS2).
  console.log(`\nRunning database migration...`)
  return await runMigrationStep()
}

// Setup the CSS @source directive for Tailwind.
async function setupTailwindCss(): Promise<void> {
  console.log(`\n${'═'.repeat(60)}`)
  console.log(`  TAILWIND CSS SETUP`)
  console.log(`${'═'.repeat(60)}\n`)

  const cssResult = await setupCroutonCssSource(process.cwd())

  if (cssResult.success) {
    if (cssResult.action === 'created') {
      console.log(`✓ Created CSS file with @source directive`)
    } else if (cssResult.action === 'updated') {
      console.log(`✓ Added @source directive to existing CSS`)
    } else {
      console.log(`✓ CSS @source directive already configured`)
    }
  } else {
    console.log(`\n⚠️  Could not automatically setup CSS @source directive`)
    displayManualCssSetupInstructions()
  }
}

// Generate the type registry (type-safe CRUD composables) and the server-side
// query registry (lazy-loaded query lookups). Shared by the config batch
// post-generation and the single-collection runGenerate.
async function generateRegistryFiles(): Promise<void> {
  console.log(`\n${'═'.repeat(60)}`)
  console.log(`  TYPE REGISTRY`)
  console.log(`${'═'.repeat(60)}\n`)

  try {
    const registryResult = await generateCollectionTypesRegistry(process.cwd())
    console.log(`✓ Generated type registry with ${registryResult.collectionsCount} collection(s)`)
    console.log(`  → ${registryResult.outputPath}`)
  } catch (error: any) {
    console.log(`⚠ Could not generate type registry: ${error.message}`)
  }

  // Generate server-side query registry for lazy-loaded query lookups
  console.log(`\n${'═'.repeat(60)}`)
  console.log(`  QUERY REGISTRY`)
  console.log(`${'═'.repeat(60)}\n`)

  try {
    const queryRegistryResult = await generateQueryRegistryFile(process.cwd())
    console.log(`✓ Generated query registry with ${queryRegistryResult.collectionsCount} collection(s)`)
    console.log(`  → ${queryRegistryResult.outputPath}`)
  } catch (error: any) {
    console.log(`⚠ Could not generate query registry: ${error.message}`)
  }
}

// Deterministic default layout (#709): arrange the generated collections into
// a viable `layout_configs` tree the POC boots with (seeded by crouton-seed).
async function composeDefaultLayoutStep(allCollections: Array<{ name: string; layer: string }>, config: Record<string, any>): Promise<void> {
  console.log(`\n${'═'.repeat(60)}`)
  console.log(`  DEFAULT LAYOUT`)
  console.log(`${'═'.repeat(60)}\n`)

  try {
    const { writeDefaultLayout } = await import('./compose-layout.ts')
    const layoutResult = await writeDefaultLayout({
      allCollections,
      packages: resolveExtendedPackages(process.cwd()),
      cwd: process.cwd(),
    })
    if (layoutResult.written) {
      console.log(`✓ Composed default layout (${layoutResult.pattern}${layoutResult.viable ? ', viable' : ', NOT viable — review minWidths'})`)
      console.log(`  → ${layoutResult.path}`)
    } else if (layoutResult.reason === 'layout not enabled') {
      console.log('– Skipped default layout (layout not enabled — app does not extend @fyit/crouton-layout)')
    } else {
      console.log(`⚠ Skipped default layout (${layoutResult.reason})`)
    }
  } catch (error: any) {
    console.log(`⚠ Could not compose default layout: ${error.message}`)
  }
}

async function runPostGeneration(opts: PostGenerationOptions): Promise<void> {
  const { allCollections, layoutCollections, config, dryRun, noDb, force } = opts

  // Update schema index for all collections and run migration once (unless disabled)
  let migration: MigrationOutcome | null = null
  if (!noDb && !dryRun && allCollections.length > 0) {
    migration = await runDatabaseSetup(allCollections, force)
  }

  // Setup CSS @source directive for Tailwind
  if (!dryRun) await setupTailwindCss()

  // Generate the type/query registries and the default layout
  if (!dryRun) {
    await generateRegistryFiles()
    await composeDefaultLayoutStep(layoutCollections, config)
  }

  console.log(`\n${'═'.repeat(60)}`)
  console.log(`  ALL DONE!`)
  console.log(`${'═'.repeat(60)}\n`)
  console.log(`${formatClosingSummary(migration).join('\n')}\n`)
}

// ---------------------------------------------------------------------------
// runConfig helpers — one per config-run stage
// ---------------------------------------------------------------------------

// CLI flags that switch a config flag on. Only a typed option counts; an untyped one
// leaves the config file's value alone (CLI flags override config file).
const CLI_CONFIG_FLAGS = ['force', 'dryRun', 'tests', 'noDb', 'noTranslations'] as const

function configDirOf(resolvedConfigPath: string | undefined, configFile: string | undefined): string {
  const file = resolvedConfigPath || configFile
  return file ? path.dirname(file) : process.cwd()
}

function mergeCliFlags(flags: Record<string, any> | undefined, options: RunConfigOptions): Record<string, any> {
  const merged = flags || {}
  for (const key of CLI_CONFIG_FLAGS) {
    if (options[key]) merged[key] = true
  }
  return merged
}

// Load the crouton config via c12, resolve the config directory, and fold the
// CLI flags / --only filter into it. Exits when no config file is found.
async function loadAndPrepareConfig(options: RunConfigOptions): Promise<Record<string, any>> {
  // Resolve configPath to absolute so c12 can locate it and _configDir is always correct
  const resolvedConfigPath = options.configPath
    ? path.resolve(process.cwd(), options.configPath)
    : undefined
  const configCwd = resolvedConfigPath ? path.dirname(resolvedConfigPath) : process.cwd()

  const { config } = await loadConfig<Record<string, any>>({
    name: 'crouton',
    cwd: configCwd,
    configFile: resolvedConfigPath || undefined,
    defaults: {
      dialect: 'sqlite',
      features: {},
      flags: {}
    }
  })

  if (!config || (Object.keys(config).length === 0)) {
    throw new Error('Config file not found')
  }

  // Store config file directory for downstream path resolution (fieldsFile in collections)
  // Always derived from the resolved config path, not process.cwd()
  config._configDir = configDirOf(resolvedConfigPath, config._configFile)

  config.flags = mergeCliFlags(config.flags, options)

  // Single-collection filter
  const onlyCollection = options.only || null
  if (onlyCollection) {
    console.log(`\n📌 Generating only: ${onlyCollection}\n`)
  }
  config._onlyCollection = onlyCollection

  return config
}

// Persist prompted feature configs: runtimeConfig into nuxt.config.ts and the
// feature's config object back into crouton.config.js.
async function persistPromptedConfigs(
  promptedConfigs: import('./utils/manifest-configuration.ts').PromptedConfig[],
  config: Record<string, any>
): Promise<void> {
  const nuxtConfigPath = path.resolve('nuxt.config.ts')

  for (const pc of promptedConfigs) {
    // Write runtimeConfig to nuxt.config.ts
    if (pc.runtimeConfig) {
      const rtResult = await addRuntimeConfig(nuxtConfigPath, pc.runtimeConfig.server, pc.runtimeConfig.public)
      if (rtResult.added) {
        console.log(`  ✓ Added runtimeConfig for ${pc.featureKey}`)
      }
    }
  }

  // Persist feature config back to crouton.config.js
  const configFilePath = config._configDir
    ? path.resolve(config._configDir, 'crouton.config.js')
    : path.resolve('crouton.config.js')

  try {
    const { readFile, writeFile } = await import('node:fs/promises')
    const { replaceFeatureFlag } = await import('./utils/manifest-configuration.ts')
    const configContent = await readFile(configFilePath, 'utf-8')
    let updated = configContent

    for (const pc of promptedConfigs) {
      updated = replaceFeatureFlag(updated, pc.featureKey, pc.configObject)
    }

    if (updated !== configContent) {
      await writeFile(configFilePath, updated, 'utf-8')
      console.log(`  ✓ Updated ${path.basename(configFilePath)} with feature configs`)
    }
  } catch {
    // Config file may not exist or not be writable — non-fatal
  }
}

// Ask the setup questions of the packages the app extends (prompts
// interactively, defaults in CI) and persist the answers.
async function applyPackageConfiguration(config: Record<string, any>, options: RunConfigOptions): Promise<void> {
  if (options.noAutoMerge || options.dryRun) return

  const { applyManifestConfiguration } = await import('./utils/manifest-configuration.ts')
  const promptedConfigs = await applyManifestConfiguration(config, resolveExtendedPackages(process.cwd()))

  // Persist prompted configs: update nuxt.config.ts runtimeConfig + crouton.config.js
  if (promptedConfigs.length > 0 && !options.dryRun) {
    await persistPromptedConfigs(promptedConfigs, config)
  }
}

// Resolve the database dialect for a loaded config. An absent / null / empty
// `dialect` falls back to **sqlite** (the only supported dialect, #2735). c12's `defaults.dialect` only
// covers an *absent* key: an explicit `dialect: null`/`''` survives defu, so this
// is the one source of truth for the fallback (#1450).
export function resolveDialect(config: Record<string, any> | null | undefined): string {
  return config?.dialect || 'sqlite'
}

/** What the migration step did — carried up to the closing summary (#1742). */
export interface MigrationOutcome {
  deferred: boolean
  /** Set when deferred; absent reads as 'unresolved-layers'. */
  cause?: DeferralCause
  recipe: string[]
  unresolved: string[]
}

// The closing "next steps" lines of `crouton config` / `crouton generate`. A
// soft-deferred migration is easy to miss mid-log, and missing it means deploying
// an app with no migrations — so it is restated here as numbered step 1 (#1742).
// `null` = no migration step ran (noDb / dry run).
export function formatClosingSummary(outcome: MigrationOutcome | null): string[] {
  const restart = 'Restart your Nuxt dev server'
  if (!outcome || !outcome.deferred) return [`Next step: ${restart}`]
  if (outcome.cause === 'no-db-generate-script') {
    return [
      'Next steps:',
      '  1. Add "db:generate": "drizzle-kit generate" to package.json scripts, then run pnpm db:generate   (migration was deferred — the app has no db:generate script)',
      `  2. ${restart}`
    ]
  }
  const commands = outcome.recipe
    .map(step => step.replace(/^cd .+? && /, '').replace(/\s+#.*$/, '').trim())
    .filter(Boolean)
  const command = commands.length > 0 ? commands.join(' && ') : 'pnpm db:generate'
  const why = outcome.unresolved.length > 0
    ? `layers not yet resolved: ${outcome.unresolved.join(', ')}`
    : 'layers not yet resolved'
  return [
    'Next steps:',
    `  1. ${command}   (migration was deferred — ${why})`,
    `  2. ${restart}`
  ]
}

// Load a config collection's fields (fieldsFile resolved relative to the config directory).
async function resolveEntryFields(collectionConfig: Record<string, any>, config: Record<string, any>, typeMapping: any): Promise<Field[]> {
  const resolvedFieldsFile = config._configDir && !path.isAbsolute(collectionConfig.fieldsFile)
    ? path.resolve(config._configDir, collectionConfig.fieldsFile)
    : collectionConfig.fieldsFile
  return loadFields(resolvedFieldsFile, typeMapping)
}

// The collections this config run targets (honouring --only), in write order.
function targetedConfigEntries(config: Record<string, any>): Array<{ layer: string; collectionName: string }> {
  const out: Array<{ layer: string; collectionName: string }> = []
  for (const target of config.targets) {
    for (const collectionName of target.collections) {
      if (config._onlyCollection && collectionName !== config._onlyCollection) continue
      out.push({ layer: target.layer, collectionName })
    }
  }
  return out
}

// Pre-pass (#5172): load every targeted collection's fields once, and — without --force —
// stop before ANY write when a collection's schema field names differ from its kept files,
// so a mismatch on collection 2 can't leave collection 1 written.
async function preloadConfigFields(
  config: Record<string, any>,
  collectionConfigMap: Record<string, any>,
  typeMapping: any
): Promise<Map<string, Field[]>> {
  const loaded = new Map<string, Field[]>()
  const drifts: NonNullable<ReturnType<typeof collectionFieldDrift>>[] = []
  for (const { layer, collectionName } of targetedConfigEntries(config)) {
    const collectionConfig = collectionConfigMap[collectionName]
    if (!collectionConfig?.fieldsFile) continue
    const fields = await resolveEntryFields(collectionConfig, config, typeMapping)
    loaded.set(`${layer}/${collectionName}`, fields)
    if (config.flags?.force) continue
    const drift = collectionFieldDrift(layer, collectionName, fields)
    if (drift) drifts.push(drift)
  }
  if (drifts.length > 0) throw new Error(formatFieldDriftError(drifts))
  return loaded
}

// The record a plain config run updates from (#6046): only without --force/--dryRun and
// only when readable. Unreadable → one warning, every existing file kept.
function recordToUpdateFrom(config: Record<string, any>): GeneratedRecord | null {
  if (config.flags?.force || config.flags?.dryRun) return null
  const { record, exists, warning } = readRecord(process.cwd())
  if (warning) {
    const reason = warning.replace(`${RECORD_FILE} unreadable (`, '').replace(/\), writing a fresh record$/, '')
    console.warn(`  ⚠ ${RECORD_FILE} unreadable (${reason}) — keeping every existing file`)
    return null
  }
  return exists ? record : null
}

// Generate one collection entry from the enhanced config format. Returns the
// entry to track for the batch db:generate, or null when the collection has no
// fields file.
async function generateConfigEntry(params: {
  layer: string
  collectionName: string
  collectionConfig: Record<string, any> | undefined
  config: Record<string, any>
  typeMapping: any
  /** Fields already loaded by the pre-pass (#5172); loaded here when absent. */
  fields?: Field[]
  /** The app's record when this run may update untouched files (#6046), else null. */
  updateFrom: GeneratedRecord | null
}): Promise<{ name: string; layer: string; fields: Field[] } | null> {
  const { layer, collectionName, collectionConfig, config, typeMapping } = params

  if (!collectionConfig?.fieldsFile) {
    console.error(`Error: No fields file found for collection '${collectionName}'`)
    return null
  }

  console.log(`\n${'─'.repeat(60)}`)
  console.log(`Generating ${layer}/${collectionName}`)
  console.log(`${'─'.repeat(60)}`)
  console.log(`Schema: ${collectionConfig.fieldsFile}`)
  if (collectionConfig.hierarchy) {
    console.log(`Hierarchy: enabled`)
  }

  const fields = params.fields ?? await resolveEntryFields(collectionConfig, config, typeMapping)

  // Check if this collection has translations
  // Generate files but skip database creation (we'll do it in batch at the end)
  // Determine seed settings from collection config or global config
  const collectionSeed = collectionConfig?.seed === true
    ? { count: config?.seed?.defaultCount || 25 }
    : typeof collectionConfig?.seed === 'object'
      ? collectionConfig.seed
      : null

  await writeScaffold({
    layer,
    collection: collectionName,
    fields,
    dialect: resolveDialect(config),
    dryRun: config.flags?.dryRun || false,
    noDb: true, // Skip individual db:generate
    force: config.flags?.force || false,
    noTranslations: config.flags?.noTranslations || false,
    config: config,
    collectionConfig: collectionConfig, // Pass individual collection config for hierarchy detection
    seed: !!collectionSeed,
    seedCount: collectionSeed?.count || config?.seed?.defaultCount || 25,
    tests: config.flags?.tests === true || collectionConfig?.tests === true,
    updateFrom: params.updateFrom
  })

  return { name: collectionName, layer, fields }
}

// Enhanced config format (collections[] + targets[]): generate every configured
// collection, then run the batch post-generation steps.
async function runEnhancedConfigFormat(config: Record<string, any>, typeMapping: any): Promise<void> {
  if (!config.targets || !config.collections) {
    throw new Error('Invalid config file - missing targets or collections')
  }

  // Create a map of collection names to their full config (including fieldsFile, hierarchy, etc.)
  const collectionConfigMap: Record<string, any> = {}
  for (const col of config.collections) {
    collectionConfigMap[col.name] = col
  }

  // Track all collections for batch db:generate
  const allCollections: Array<{ name: string; layer: string; fields: Field[] }> = []

  // Field-drift stop before anything is touched (#5172) — also loads each schema once.
  const preloaded = await preloadConfigFields(config, collectionConfigMap, typeMapping)

  // Read the generation record once (#6046) — each collection's keys sit under its own prefix.
  const updateFrom = recordToUpdateFrom(config)

  // Drop references to collection folders that were deleted (#226) — the stale
  // barrel would otherwise crash the migration step below.
  await pruneDanglingCollectionRefs({ dryRun: config.flags?.dryRun || false })

  // Collections on disk but absent from the config stay wired up — warn, never delete.
  if (!config._onlyCollection) {
    const configured = new Set<string>(
      config.targets.flatMap((t: any) => t.collections.map((c: string) => `${t.layer}/${c}`))
    )
    for (const layer of await getAllLayers()) {
      for (const name of await getAllCollectionsInLayer(layer)) {
        if (!configured.has(`${layer}/${name}`)) {
          console.log(`! ${layer}/${name} is on disk but not in crouton.config — it stays wired up. To remove it: crouton rollback ${layer} ${name}`)
        }
      }
    }
  }

  // Process each targeted collection (--only honoured by targetedConfigEntries)
  for (const { layer, collectionName } of targetedConfigEntries(config)) {
    const generated = await generateConfigEntry({
      layer,
      collectionName,
      collectionConfig: collectionConfigMap[collectionName],
      config,
      typeMapping,
      fields: preloaded.get(`${layer}/${collectionName}`),
      updateFrom
    })
    if (generated) {
      allCollections.push(generated)
    }
  }

  await runPostGeneration({
    allCollections,
    // Lazy like composeDefaultLayoutStep: compose-layout pulls @fyit/crouton-layout.
    layoutCollections: await import('./compose-layout.ts')
      .then(m => m.layoutCollectionsFromConfig(config))
      .catch(() => allCollections.map(({ name, layer }) => ({ name, layer }))),
    config,
    dryRun: config.flags?.dryRun || false,
    noDb: config.flags?.noDb || false,
    force: config.flags?.force || false,
  })
}

/**
 * Run config-based generation.
 */
export async function runConfig(options: RunConfigOptions = {}): Promise<void> {
  const typeMapping = await loadTypeMapping()

  // Load the config file and fold CLI flags / the --only filter into it
  const config = await loadAndPrepareConfig(options)

  // Validate configuration before proceeding
  const validation = await validateConfig(config)

  if (!validation.valid) {
    throw new Error('Cannot proceed with generation due to validation errors')
  }

  // Refuse packaged collections before anything is written (#2278)
  assertNoOwnedCollections(config, await discoverManifests())

  // Ask the setup questions of the packages the app extends
  await applyPackageConfiguration(config, options)

  if (config.collections && config.targets) {
    await runEnhancedConfigFormat(config, typeMapping)
  } else {
    throw new Error('Invalid config file — it needs collections[] and targets[] (the old schemaPath format was removed in #2290)')
  }
}

// Validate the single-collection CLI arguments: the schema file exists, the
// cwd is writable, and (unless --force) required dependencies are present.
async function validateGenerateArgs(args: Record<string, any>): Promise<void> {
  console.log('\n📋 Validating CLI arguments...\n')

  // Check schema file exists
  const schemaPath = path.resolve(args.fieldsFile)
  try {
    await fsp.access(schemaPath)
    console.log(`✓ Schema file found: ${args.fieldsFile}`)
  } catch {
    throw new Error(`Schema file not found: ${args.fieldsFile}`)
  }

  // Check for write permissions
  try {
    await fsp.access(process.cwd(), fsp.constants.W_OK)
    console.log(`✓ Write permissions verified`)
  } catch {
    throw new Error('No write permissions in current directory')
  }

  // Check dependencies unless force flag
  if (!args.force) {
    const dependencies = await detectRequiredDependencies({})

    if (dependencies.missing.length > 0) {
      console.log('\n⚠️  Missing dependencies detected:')
      displayMissingDependencies(dependencies)

      if (!args.force) {
        console.log('\nUse --force to skip this check or run:')
        console.log('  crouton install\n')
      }
    }
  }
}

/**
 * Run single-collection generation with explicit args.
 */
export async function runGenerate(options: RunGenerateOptions = {}): Promise<void> {
  const typeMapping = await loadTypeMapping()
  const args = {
    layer: options.layer,
    collection: options.collection,
    fieldsFile: options.fieldsFile,
    dialect: options.dialect || 'sqlite',
    dryRun: options.dryRun || false,
    noDb: options.noDb || false,
    force: options.force || false,
    noTranslations: options.noTranslations || false,
    hierarchy: options.hierarchy || false,
    seed: options.seed || false,
    seedCount: options.seedCount || 25,
    tests: options.tests || false
  }

  // Validate CLI arguments
  await validateGenerateArgs(args)

  console.log(`\n📦 Will generate:`)
  console.log(`  Layer: ${args.layer}`)
  console.log(`  Collection: ${args.collection}`)
  console.log(`  Dialect: ${args.dialect}`)

  if (args.dryRun) {
    console.log('\n🔍 DRY RUN MODE - No files will be created')
  }

  console.log('\n' + '─'.repeat(60) + '\n')

  // Load and validate the schema content
  let fields
  try {
    fields = await loadFields(args.fieldsFile, typeMapping)
    console.log(`✓ Loaded ${fields.length} fields from schema`)
  } catch (error: any) {
    throw new Error(`Error loading schema: ${error.message}`, { cause: error })
  }

  // Drop references to deleted collection folders before the migration step loads the barrel (#226)
  await pruneDanglingCollectionRefs({ dryRun: args.dryRun })

  // Proceed with generation
  // crouton generate never updates existing files: it lacks the app's collection config (access, hierarchy) — #6046
  const migration = await writeScaffold({ ...args, fields, updateFrom: null })

  // Generate the type + query registries for type-safe CRUD composables
  if (!args.dryRun) {
    await generateRegistryFiles()

    console.log(`\n${'═'.repeat(60)}`)
    console.log(`  ALL DONE!`)
    console.log(`${'═'.repeat(60)}\n`)
    console.log(`${formatClosingSummary(migration).join('\n')}\n`)
  }
}
