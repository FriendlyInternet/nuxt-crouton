/**
 * The theme body the save endpoint accepts (#6063).
 *
 * The team theme can fall back to the app's own colours (its app.config
 * `ui.colors`), which may be a custom palette the save endpoint refuses (400).
 * Leave such a colour out instead: the endpoint replaces the whole theme, so a
 * left-out colour means "not saved" and the app's own colour keeps applying.
 * Every other field passes through; the input is not changed.
 */
export function savableTheme<T extends { primary?: string, neutral?: string }>(
  settings: T,
  primaryColors: readonly string[],
  neutralColors: readonly string[]
): T {
  const allowed: Record<string, readonly string[]> = { primary: primaryColors, neutral: neutralColors }
  const refused = ([key, value]: [string, unknown]) => key in allowed && !allowed[key]!.includes(value as string)
  return Object.fromEntries(Object.entries(settings).filter(entry => !refused(entry))) as T
}
