/**
 * Whether the edit form shows its History button (#5037): Activité (crouton-events)
 * is installed, the form edits a saved item, and the collection config doesn't
 * set `history: false`.
 */
export function showItemHistory({ hasEvents, action, itemId, config }: {
  hasEvents: boolean
  action: string | null | undefined
  itemId: string | null | undefined
  config?: { history?: boolean } | null
}): boolean {
  const optedOut = Object(config).history === false
  return [hasEvents, action === 'update', Boolean(itemId), !optedOut].every(Boolean)
}
