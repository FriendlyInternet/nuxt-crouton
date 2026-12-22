// Load and parse a fields schema JSON file into typed Field objects

import fsp from 'node:fs/promises'
import path from 'node:path'
import { mapType } from './helpers.ts'
import { AUTO_GENERATED_FIELDS, SYSTEM_FIELD_GROUPS } from './system-fields.ts'

export interface Field {
  name: string
  type: string
  meta: Record<string, any>
  refTarget?: string
  refScope?: string
  zod: string
  default: string
  tsType: string
  /** Sample-value generators declared by the manifest (drizzle-seed expr + seed.json expr) */
  seed?: { drizzleSeed: string, fixture: string }
  /** Source literal of a schema-valid value for generated tests, from the manifest */
  testSample?: string
  /** Form control declared by the manifest for this field's (canonical) type; undefined for unknown types (#2286) */
  component?: string
  /** Manifest flag: collection-level `translatable: true` auto-detect may translate this type */
  translatableType?: boolean
  /** SQLite column the manifest declares for this type; database-schema emits from it */
  sqlite?: { column: 'integer' | 'real' | 'text' | 'json', mode?: 'boolean' | 'timestamp' }
}

const FIELD_NAME_RE = /^[a-zA-Z_][a-zA-Z0-9_]*$/

/** Names a user field may not take: system columns (incl. hierarchy defaults) and the translations relation. */
const RESERVED_FIELD_NAMES = new Set<string>([
  ...AUTO_GENERATED_FIELDS,
  ...Object.values(SYSTEM_FIELD_GROUPS).flat(),
  'translations'
])

/** Every `meta` key a generator reads. Anything else is a typo that would be silently ignored. */
export const ALLOWED_META_KEYS: ReadonlySet<string> = new Set([
  'required', 'nullable', 'unique', 'default', 'maxLength', 'precision', 'scale', 'min', 'max',
  'area', 'group', 'label', 'description', 'help', 'readOnly', 'sortable',
  'component', 'displayAs', 'picker', 'url',
  'options', 'optionsCollection', 'optionsField', 'optionsValueField', 'optionsLabelField', 'labelField', 'creatable',
  'dependsOn', 'dependsOnCollection', 'dependsOnField',
  'translatable', 'translatableProperties',
  'properties', 'addLabel', 'repeaterComponent'
])

/** Every field-level key the generator reads (keyed format). Field options go under `meta` (#3165). */
export const ALLOWED_FIELD_KEYS: ReadonlySet<string> = new Set(['type', 'meta', 'refTarget', 'refScope'])

/** Why a field name can't be generated, without the name itself; null when it can (#5465). Shared with the docs validate_schema. */
export function fieldNameProblem(name: unknown): string | null {
  if (typeof name !== 'string' || !FIELD_NAME_RE.test(name)) return `must match ${FIELD_NAME_RE} (letters, digits, underscore; not starting with a digit)`
  if (RESERVED_FIELD_NAMES.has(name)) return `collides with a system field: ${[...RESERVED_FIELD_NAMES].join(', ')}`
  return null
}

/**
 * Throw one line naming the field when a name / type / meta key can't be generated safely (#2732).
 * Strict by design: an invalid name emits syntax errors in schema.ts / types.ts / _Form.vue.
 */
export function validateField(name: unknown, def: Record<string, any> | undefined, validTypes: Set<string>): void {
  const problem = fieldNameProblem(name)
  if (problem) {
    throw new Error(typeof name === 'string' && FIELD_NAME_RE.test(name)
      ? `Field "${name}" ${problem}`
      : `Invalid field name ${JSON.stringify(name)}: ${problem}`)
  }
  if (typeof def?.type !== 'string' || !validTypes.has(def.type)) {
    throw new Error(`Field "${name}" has unknown type ${JSON.stringify(def?.type)}: allowed ${[...validTypes].sort().join(', ')}`)
  }
  for (const key of Object.keys(def || {})) {
    if (!ALLOWED_FIELD_KEYS.has(key)) {
      throw new Error(`Field "${name}" has unknown key "${key}": allowed ${[...ALLOWED_FIELD_KEYS].join(', ')} (field options go under meta)`)
    }
  }
  for (const key of Object.keys(def?.meta || {})) {
    if (!ALLOWED_META_KEYS.has(key)) {
      throw new Error(`Field "${name}" has unknown meta key "${key}": allowed ${[...ALLOWED_META_KEYS].join(', ')}`)
    }
  }
}

/** Thrown when no crouton manifest supplied any field type (crouton-core not installed, #5536). */
export const NO_FIELD_TYPES_MESSAGE = 'No field types found: @fyit/crouton-core isn\'t installed here (its crouton.manifest.ts was not found). Run your package manager\'s install first, then generate again.'

export async function loadFields(p: string, typeMapping: Record<string, any>): Promise<Field[]> {
  // If path is relative and doesn't exist, check in schemas directory
  if (!path.isAbsolute(p) && !await fsp.access(p).then(() => true).catch(() => false)) {
    const schemasPath = path.join(path.dirname(new URL(import.meta.url).pathname), '..', 'schemas', p)
    if (await fsp.access(schemasPath).then(() => true).catch(() => false)) {
      p = schemasPath
    }
  }
  const raw = await fsp.readFile(p, 'utf8')
  const obj = JSON.parse(raw) as Record<string, any>

  const validTypes = new Set(Object.keys(typeMapping))

  // Detect schema format:
  // - Array format: { name, label, fields: [...] } — used by package manifests (e.g. crouton-pages)
  // - Keyed format: { fieldName: { type, meta: {...} } } — used by generated app schemas
  let entries: Array<[string, Record<string, any>]>

  if (Array.isArray(obj.fields)) {
    // Array format: convert each field to [name, meta] tuple
    entries = (obj.fields as Array<Record<string, any>>).map((field) => {
      const { name, type, refTarget, refScope, ...rest } = field
      // Everything except name/type/refTarget/refScope becomes meta
      return [name as string, { type, refTarget, refScope, meta: rest }]
    })
  } else {
    // Keyed format: { fieldName: { type, meta, refTarget, refScope } }
    entries = Object.entries(obj) as Array<[string, Record<string, any>]>
  }

  // Never generate without knowing the field types: every column would become text (#5536).
  if (validTypes.size === 0) throw new Error(NO_FIELD_TYPES_MESSAGE)
  for (const [name, def] of entries) validateField(name, def, validTypes)

  return entries.map(([name, rawMeta]) => {
    const meta = rawMeta ?? {}
    const fieldMeta = meta.meta || {} as Record<string, any>
    // Set default area if not specified
    fieldMeta.area ||= 'main'

    // Resolve aliases (e.g. `datetime` → `date`, `integer` → `number`) to the
    // canonical type so every downstream generator that branches on `field.type`
    // sees the canonical name. typeMapping carries `canonical` for both canonical
    // and alias keys; fall back to mapType for unknown types (#285).
    const resolvedType = typeMapping[meta.type]?.canonical ?? mapType(meta.type, validTypes)

    attachPropertyManifest(fieldMeta, typeMapping)
    const t = typeMapping[resolvedType] ?? {}
    return {
      name,
      type: resolvedType,
      meta: fieldMeta,
      refTarget: meta.refTarget,
      refScope: meta.refScope,
      zod: t.zod || 'z.string()',
      default: t.default || '\'\'',
      tsType: t.tsType || 'string',
      seed: t.seed,
      testSample: t.testSample,
      component: t.component,
      translatableType: t.translatable,
      sqlite: t.sqlite
    }
  })
}

// Repeater item properties get the same treatment as fields: the manifest's
// `component` for their (canonical) type, so the item Input.vue renders what the
// manifest says instead of a private per-type map (#2286). The manifest's
// `tsType` / `zod` are stamped too, so the types / composable / field-component
// generators read them instead of three private 8-entry maps. Types are left as
// written; an explicit `component` on the property wins.
function attachPropertyManifest(fieldMeta: Record<string, any>, typeMapping: Record<string, any>): void {
  const properties = fieldMeta.properties
  if (!properties || typeof properties !== 'object') return
  for (const def of Object.values(properties as Record<string, any>)) {
    if (!def || typeof def !== 'object') continue
    const canonical = typeMapping[def.type]?.canonical ?? def.type
    const entry = typeMapping[canonical]
    if (entry?.component && !def.component) def.component = entry.component
    if (entry?.tsType) def.tsType = entry.tsType
    if (entry?.zod) def.zod = entry.zod
  }
}
