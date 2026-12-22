/**
 * Validate Schema Tool
 * Validates collection schemas before generation
 */

import { z } from 'zod'
import { isValidFieldType, VALID_FIELD_TYPES, getFieldNameRule } from '../utils/field-types.js'

export interface SchemaField {
  type: string
  meta?: {
    required?: boolean
    maxLength?: number
    precision?: number
    scale?: number
    default?: unknown
    unique?: boolean
    component?: string
  }
  refTarget?: string
}

export interface ValidateSchemaInput {
  schema: Record<string, SchemaField>
}

export interface ValidationResult {
  valid: boolean
  errors: string[]
  warnings: string[]
  schema: Record<string, SchemaField>
}

/**
 * Validate a collection schema
 */
export function handleValidateSchema(input: ValidateSchemaInput): ValidationResult {
  const { schema } = input
  const errors: string[] = []
  const warnings: string[] = []

  // Check if schema is empty
  if (!schema || Object.keys(schema).length === 0) {
    errors.push('Schema is empty. At least one field is required.')
    return { valid: false, errors, warnings, schema }
  }

  // The generator's own field-name rule (crouton-cli fieldNameProblem) — same refusals, no copy (#5501)
  const rule = getFieldNameRule()
  if (!rule) {
    warnings.push('Field names were not checked: the crouton CLI could not be loaded')
  }

  // Validate each field
  for (const [fieldName, field] of Object.entries(schema)) {
    const reason = rule?.(fieldName)
    if (reason) {
      errors.push(`Field "${fieldName}": ${reason}`)
      continue
    }

    // Check field has type
    if (!field.type) {
      errors.push(`Field "${fieldName}" is missing the "type" property`)
      continue
    }

    // Validate field type
    if (!isValidFieldType(field.type)) {
      errors.push(
        `Field "${fieldName}" has invalid type "${field.type}". `
        + `Valid types: ${VALID_FIELD_TYPES.join(', ')}`
      )
    }

    // Validate decimal fields
    if (field.type === 'decimal') {
      if (!field.meta?.precision) {
        warnings.push(
          `Field "${fieldName}" (decimal) should specify meta.precision (default: 10)`
        )
      }
      if (!field.meta?.scale) {
        warnings.push(`Field "${fieldName}" (decimal) should specify meta.scale (default: 2)`)
      }
    }

    // Validate string fields
    if (field.type === 'string' && !field.meta?.maxLength) {
      warnings.push(
        `Field "${fieldName}" (string) should specify meta.maxLength for database optimization`
      )
    }

    // Validate refTarget
    if (field.refTarget) {
      if (typeof field.refTarget !== 'string') {
        errors.push(`Field "${fieldName}" has invalid refTarget - must be a string`)
      }
      if (field.type !== 'string') {
        warnings.push(
          `Field "${fieldName}" has refTarget but type is "${field.type}". `
          + `Reference fields should typically be type "string"`
        )
      }
    }

    // Validate meta object
    if (field.meta && typeof field.meta !== 'object') {
      errors.push(`Field "${fieldName}" has invalid meta - must be an object`)
    }
  }

  return {
    valid: errors.length === 0,
    errors,
    warnings,
    schema
  }
}

export const validateSchemaInputSchema = {
  schema: z.record(z.string(), z.any()).describe('The schema object to validate')
}

export const validateSchemaToolDefinition = {
  name: 'validate_schema',
  description: `Validate a collection schema before generation.
Checks field types, required properties, and common issues.
Use this AFTER design_schema and BEFORE generate_collection.`
}
