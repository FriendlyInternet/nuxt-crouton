// Generator for an editable per-collection seed fixture (seed.json).
//
// Unlike seed-data.ts (which emits a drizzle-seed `seed.ts` needing a live DB
// connection), this emits a small, committed, editable JSON fixture that the
// app-level seed runner (`crouton-seed` / seed-app.ts) loads and turns into
// idempotent upsert SQL via `@fyit/crouton-core/shared/seed`. So a freshly
// deployed app comes up with sample rows — its public surfaces aren't empty
// (#298). Rows are auto-derived from the schema; edit seed.json to replace them
// with real content.
import { AUTO_FIELDS } from '../utils/system-fields.ts'
import { toSnakeCase } from '../utils/helpers.ts'
import { isPersonRef } from '../utils/team-ref-fields.ts'

export interface SeedFixture {
  /** Physical table name (e.g. `blog_posts`). */
  table: string
  /** Natural-key field used to derive a stable seed id (e.g. `slug`); else row index. */
  key: string | null
  /** Sample rows — user fields only; the runner injects id/teamId/audit/timestamps. */
  rows: Array<Record<string, unknown>>
  /** Person fields (#1958): no literal value; the runner fills a real team member at seed time. */
  personFields?: string[]
  /**
   * Required team refs (#5103): `{ field: refTarget }`. No literal value; the runner points each
   * row at a seeded row of the target collection's fixture by its stable seed id.
   */
  refFields?: Record<string, string>
}

/** Derive a plausible literal sample value for a field at row `i`. */
function deriveValue(field: Record<string, any>, i: number): unknown {
  const name = String(field.name || '').toLowerCase()
  const options = field.meta?.options

  // A select/enum → cycle options, biased so the newest row leads with the
  // "last" option (e.g. `published` for [draft, published]) for a livelier demo.
  if (Array.isArray(options) && options.length > 0) {
    return optionValue(options[(i + 1) % options.length])
  }

  // Name heuristics (more specific first)
  if (name === 'slug') return `sample-${i + 1}`
  if (name.includes('email')) return `user${i + 1}@example.com`
  if (name === 'title' || name === 'name' || name === 'fullname') return `Sample ${field.name} ${i + 1}`
  if (name.includes('url') || name.includes('website') || name.includes('link')) return 'https://example.com'

  // Type-based: the manifest's `seed.fixture` expression, evaluated per row.
  // Only a type the manifest doesn't know falls back to a string sample.
  if (field.seed?.fixture) return evalFixture(field.seed.fixture, field.name, i)
  return `Sample ${field.name} ${i + 1}`
}

/** A `{ value, label }` option seeds its plain value — the column is a string (#4377). */
function optionValue(opt: unknown): unknown {
  return opt && typeof opt === 'object' && 'value' in opt ? (opt as { value: unknown }).value : opt
}

/** Evaluate a manifest `seed.fixture` expression with `i`, `name` and `now` in scope. */
function evalFixture(expr: string, name: string, i: number): unknown {
  // The expression comes from a package manifest (trusted code we already load).
  return new Function('i', 'name', 'now', `return (${expr})`)(i, name, Date.now())
}

type Field = Record<string, any>

/** Natural key for stable seed ids: `slug`, else a name/title field, else none (row index). */
function pickKey(userFields: Field[]): string | null {
  return userFields.find(f => f.name === 'slug')?.name
    ?? userFields.find(f => /name|title/i.test(f.name))?.name
    ?? null
}

/** Person fields (#1958): single-value external `users` refs. */
function personFieldNames(fields: Field[]): string[] {
  return fields
    .filter(f => isPersonRef(f) && !AUTO_FIELDS.has(f.name) && f.type !== 'array')
    .map(f => f.name)
}

/** A required, single-value reference to another team collection (#5103). */
function isRequiredTeamRef(f: Field): boolean {
  return isRequiredSingleRef(f) && !EXTERNAL_REF_SCOPES.has(f.refScope) && !AUTO_FIELDS.has(f.name)
}

const EXTERNAL_REF_SCOPES = new Set(['external', 'adapter'])

function isRequiredSingleRef(f: Field): boolean {
  return Boolean(f.refTarget && f.meta?.required) && f.type !== 'array'
}

/** `{ field: refTarget }` for every required team ref (#5103). */
function requiredRefFields(fields: Field[]): Record<string, string> {
  return Object.fromEntries(fields.filter(isRequiredTeamRef).map(f => [f.name, String(f.refTarget)]))
}

/**
 * Build a seed fixture for a collection. Returns `null` when no fixture should
 * be written (hierarchy collections — their parentId/path/depth/order seeding is
 * out of scope; edit by hand if needed).
 */
export function generateSeedFixture(data: Record<string, any>, count = 3): SeedFixture | null {
  const { layer, plural, fields, hierarchy } = data
  if (hierarchy?.enabled) return null

  const table = toSnakeCase(`${layer}_${plural}`)

  // User fields only. FK refs (refTarget) carry no literal value — they need real
  // target ids. Optional refs stay unseeded; REQUIRED single-value team refs are
  // recorded in `refFields` so the runner can fill them from the target's fixture
  // (#5103) — otherwise the NOT NULL column fails the whole fixture chunk.
  const userFields = (fields as Field[]).filter(
    f => !AUTO_FIELDS.has(f.name) && !f.refTarget,
  )

  if (userFields.length === 0) return null

  const key = pickKey(userFields)

  const rows = Array.from({ length: count }, (_, i) => {
    const row: Record<string, unknown> = {}
    for (const f of userFields) row[f.name] = deriveValue(f, i)
    return row
  })

  const personFields = personFieldNames(fields)
  // Emitted only when non-empty, so other fixtures serialize exactly as before.
  const refFields = requiredRefFields(fields)

  const fixture: SeedFixture = { table, key, rows }
  if (personFields.length > 0) fixture.personFields = personFields
  if (Object.keys(refFields).length > 0) fixture.refFields = refFields
  return fixture
}
