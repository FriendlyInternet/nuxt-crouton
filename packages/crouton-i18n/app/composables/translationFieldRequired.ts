/**
 * Whether a translated field is required (gets the ✱ and the error highlight)
 * in the language being edited. Only the main (required) language is ever
 * required; within it, `requiredFields` narrows which fields are. Without
 * `requiredFields` every field of the main language is required (#5080).
 */
export function isTranslationFieldRequired(
  field: string,
  editingLocale: string,
  requiredLocale: string,
  requiredFields?: string[]
): boolean {
  return editingLocale === requiredLocale && (!requiredFields || requiredFields.includes(field))
}
