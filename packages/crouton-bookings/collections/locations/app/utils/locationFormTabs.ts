/**
 * Which location form tab a field (or a validation error) belongs to.
 * Kept pure so the tab mapping can be tested without mounting the form (#5080).
 */
export const locationFieldToGroup: Record<string, string> = {
  title: 'location',
  color: 'location',
  street: 'location',
  zip: 'location',
  city: 'location',
  content: 'location',
  location: 'location',
  allowedMemberIds: 'settings',
  offerFullDay: 'bookings',
  products: 'bookings',
  maxBookingsPerMonth: 'bookings',
  slots: 'bookings',
  openDays: 'bookings',
  slotSchedule: 'bookings',
  blockedDates: 'bookings',
  translations: 'content'
}

/**
 * The tab a form error belongs to. Nuxt UI names an error by its joined path
 * (`translations.fr.title`), so an unknown full name falls back to its first
 * segment before falling back to `settings`.
 */
export function locationErrorTab(name: string): string {
  return locationFieldToGroup[name]
    ?? locationFieldToGroup[name.split('.')[0] as string]
    ?? 'settings'
}
