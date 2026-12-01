import { isDependentField } from './list-fields.ts'

const EMPTY_DEFAULTS: unknown[] = [undefined, null, '']

/** Dates and dependent fields always keep their type default (`null`). */
function keepsTypeDefault(f: Record<string, any>): boolean {
  return f.type === 'date' || isDependentField(f)
}

/** True when the schema sets a non-empty `meta.default` this field may use. */
function hasSchemaDefault(f: Record<string, any>): boolean {
  return !keepsTypeDefault(f) && !EMPTY_DEFAULTS.includes(f.meta?.default)
}

/**
 * The schema field's `meta.default` as a JS literal, or null when the field
 * keeps its type default (#4446).
 *
 * A schema default equal to the type default returns null too, so collections
 * whose defaults change nothing generate byte-identical output.
 */
export function schemaDefaultLiteral(f: Record<string, any>): string | null {
  const literal = hasSchemaDefault(f) ? JSON.stringify(f.meta.default) : f.default
  return literal === f.default ? null : literal
}
