/**
 * Location coordinates (#4948) — pure, no Vue. One parser for Panel, PanelMap and
 * the `bookings-map` block.
 *
 * `location` is GeoJSON `{ type: 'Point', coordinates: [lng, lat] }` (a string or
 * an object), or a bare `[lng, lat]` array.
 */
export type LngLat = [number, number]

/** A JSON string is parsed (bad JSON → null); anything else is taken as is. */
function parseGeo(value: unknown): unknown {
  if (typeof value !== 'string') return value
  try {
    return JSON.parse(value)
  }
  catch {
    return null
  }
}

/** A GeoJSON Point's coordinates, else the value itself (a bare array). */
function coordinatesOf(geo: unknown): unknown {
  const point = geo as { type?: unknown, coordinates?: unknown } | null
  return point?.type === 'Point' ? point.coordinates : geo
}

function toLngLat(value: unknown): LngLat | null {
  return Array.isArray(value) && value.length >= 2 ? [value[0], value[1]] : null
}

export function locationCoordinates(loc: { location?: unknown } | null | undefined): LngLat | null {
  return loc?.location ? toLngLat(coordinatesOf(parseGeo(loc.location))) : null
}

/** `[[minLng, minLat], [maxLng, maxLat]]`, or null for no points. */
export function coordinatesBounds(points: LngLat[]): [LngLat, LngLat] | null {
  if (points.length === 0) return null
  const lngs = points.map(p => p[0])
  const lats = points.map(p => p[1])
  return [[Math.min(...lngs), Math.min(...lats)], [Math.max(...lngs), Math.max(...lats)]]
}

/** A map can show: the crouton-maps layer is installed and a location has coordinates. */
export function canShowLocationMap(locations: { location?: unknown }[], mapsInstalled: boolean): boolean {
  return mapsInstalled && locations.some(l => locationCoordinates(l) !== null)
}
