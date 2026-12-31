/**
 * The store id a source names (#3650): the part before `#`
 * (`'bookings#mine'` → `'bookings'`). Pure, no Vue — so the layout rules that
 * run on the server (`layout-groups`, `layout-saved-blocks`, #6054) can use it.
 * Re-exported from `useLayoutStoreScope` for its existing callers.
 */
export function layoutStoreId(source: string): string {
  return source.split('#')[0] ?? source
}
