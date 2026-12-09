/**
 * #4948 — one coordinates parser for Panel, PanelMap and the `bookings-map` block,
 * plus the bounds the map fits and the guard for showing a map at all.
 */
import { describe, it, expect } from 'vitest'
import { canShowLocationMap, coordinatesBounds, locationCoordinates } from '../app/utils/location-coordinates'

const point = (lng: number, lat: number) => ({ type: 'Point', coordinates: [lng, lat] })

describe('locationCoordinates (#4948)', () => {
  // covers: T5
  it('reads a GeoJSON string, a GeoJSON object and a [lng, lat] array', () => {
    expect(locationCoordinates({ location: JSON.stringify(point(4.7, 50.88)) })).toEqual([4.7, 50.88])
    expect(locationCoordinates({ location: point(3.72, 51.05) })).toEqual([3.72, 51.05])
    expect(locationCoordinates({ location: [4.4, 51.2] })).toEqual([4.4, 51.2])
  })

  // covers: T5
  it('returns null for null, bad JSON and a non-Point', () => {
    expect(locationCoordinates({ location: null })).toBeNull()
    expect(locationCoordinates(null)).toBeNull()
    expect(locationCoordinates({ location: '{not json' })).toBeNull()
    expect(locationCoordinates({ location: JSON.stringify({ type: 'LineString', coordinates: [[1, 2], [3, 4]] }) })).toBeNull()
  })
})

describe('coordinatesBounds (#4948)', () => {
  // covers: T5
  it('gives the min/max corners, and null for an empty list', () => {
    expect(coordinatesBounds([[4.4, 51.2], [3.2, 51.21], [4.7, 50.88]])).toEqual([[3.2, 50.88], [4.7, 51.21]])
    expect(coordinatesBounds([])).toBeNull()
  })
})

describe('canShowLocationMap (#4948)', () => {
  const withCoords = [{ location: null }, { location: JSON.stringify(point(4.7, 50.88)) }]
  // covers: T5
  it('false without the maps layer even when coordinates exist', () => {
    expect(canShowLocationMap(withCoords, false)).toBe(false)
  })
  // covers: T5
  it('false with maps but no coordinates', () => {
    expect(canShowLocationMap([{ location: null }], true)).toBe(false)
  })
  // covers: T5
  it('true with both', () => {
    expect(canShowLocationMap(withCoords, true)).toBe(true)
  })
})
