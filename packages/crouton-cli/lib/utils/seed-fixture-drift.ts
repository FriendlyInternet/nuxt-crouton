// Schema-drift warnings for a kept seed.json (#6017).
//
// seed.json is example content, not generated code: an existing one is never
// rewritten (not even under --force). Because it is kept, it can fall behind the
// schema. These rules say how, so the CLI can warn (exit code stays 0):
//   - a row key that is not a schema field, `translations`, an auto column or a
//     hierarchy column → the seed runner would write a column that doesn't exist;
//   - a required field no row fills (and the runner doesn't fill via refFields /
//     personFields) → the app seed stops on it.
// Pure: no fs, no console — the caller prints.
import { AUTO_FIELDS, hierarchyFields, type HierarchyNames } from './system-fields.ts'

type Row = Record<string, unknown>
type SchemaField = { name: string, meta?: Record<string, any> }

export interface SeedFixtureDriftInput {
  /** `<layer>/<collection>`, used in every message. */
  label: string
  /** The parsed seed.json. */
  fixture: unknown
  /** The collection's schema fields (`{ name, meta? }`). */
  fields?: SchemaField[]
  hierarchy?: HierarchyNames | null
}

function isRow(r: unknown): r is Row {
  return !!r && typeof r === 'object' && !Array.isArray(r)
}

function asObject(v: unknown): Record<string, any> {
  return isRow(v) ? v : {}
}

/** Row keys that are not schema fields, `translations`, auto or hierarchy columns — each once. */
function unknownKeys(rows: Row[], fields: SchemaField[], hierarchy?: HierarchyNames | null): string[] {
  const allowed = new Set<string>([
    ...fields.map(field => field.name),
    'translations',
    ...AUTO_FIELDS,
    ...hierarchyFields(hierarchy)
  ])
  const keys = new Set(rows.flatMap(row => Object.keys(row)))
  return [...keys].filter(key => !allowed.has(key))
}

/** Fields the seed runner fills itself (required refs and person fields). */
function runnerFilledFields(fixture: Record<string, any>): Set<string> {
  const refs = Object.keys(asObject(fixture.refFields))
  const persons = Array.isArray(fixture.personFields) ? fixture.personFields.map(String) : []
  return new Set([...refs, ...persons])
}

/** Required schema fields no row fills and the runner doesn't fill either. */
function missingRequired(rows: Row[], fields: SchemaField[], fixture: Record<string, any>): string[] {
  // No rows = nothing to insert, so nothing can stop on a missing value (e.g. a
  // collection deliberately seeded empty with `"rows": []`).
  if (rows.length === 0) return []
  const filled = runnerFilledFields(fixture)
  const skip = (name: string) => AUTO_FIELDS.has(name) || filled.has(name)
  const inSomeRow = (name: string) => rows.some(row => Object.prototype.hasOwnProperty.call(row, name))
  return fields
    .filter(field => field.meta?.required && !skip(field.name) && !inSomeRow(field.name))
    .map(field => field.name)
}

export function seedFixtureWarnings({ label, fixture, fields = [], hierarchy }: SeedFixtureDriftInput): string[] {
  const f = asObject(fixture)
  if (!Array.isArray(f.rows)) return []
  const rows = f.rows.filter(isRow)
  return [
    ...unknownKeys(rows, fields, hierarchy)
      .map(key => `seed.json of ${label} has key "${key}" that is not in the schema`),
    ...missingRequired(rows, fields, f)
      .map(name => `seed.json of ${label} has no value for required field "${name}" — the seed of every collection will stop on it`)
  ]
}
