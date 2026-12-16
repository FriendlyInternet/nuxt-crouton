import type { Booking, LocationData, SettingsData } from '../types/booking'

/**
 * Composable for fetching and managing bookings list
 * Uses the customer-bookings or admin-bookings API endpoint based on scope
 */
export function useBookingsList(options?: { scope?: 'personal' | 'team' }) {
  const { currentTeam } = useTeam()
  // The team middleware (crouton-auth) resolves the `[team]` address part on the server before
  // render and stores its id in `crouton-auth-team`, which travels to the browser in the payload —
  // so server and browser build the same URL/key. `currentTeam` (the session's active org) is the
  // fallback for pages with no team in the address, and for the team arriving later (#3751).
  const { teamId: routeTeamId } = useTeamState()
  const teamId = computed<string | null>(() => routeTeamId.value ?? currentTeam.value?.id ?? null)
  const scope = options?.scope ?? 'personal'

  // Choose endpoint based on scope: personal = only my bookings, team = all team bookings
  const bookingsEndpoint = scope === 'team' ? 'admin-bookings' : 'customer-bookings'

  // Fetch bookings. All four fetches run on the server with the middleware's team id (#5253) and
  // the browser reuses the server's answer (data or error) from the payload with no second request;
  // on the server Nuxt forwards the visitor's cookie, so permissions match the browser's.
  // Use same key as useBookingCart to share cache (scope-specific). Every key carries the
  // team id, so the team arriving after mount re-runs the fetch (#3751) — a fixed key
  // turns off Nuxt's re-fetch on URL change.
  // dedupe: 'defer' — several blocks own the same key, and EACH owner re-runs it when the
  // key changes; with Nuxt's default 'cancel' every owner aborts the one before it, so the
  // blocks page sent ~a dozen cancelled requests per load (#3789). 'defer' joins the
  // request already running. Manual refresh() below forces fresh data with 'cancel'.
  const {
    data: bookingsData,
    status: bookingsStatus,
    error: bookingsError,
    refresh: refreshBookings,
  } = useFetch<Booking[]>(
    () => teamId.value
      ? `/api/crouton-bookings/teams/${teamId.value}/${bookingsEndpoint}`
      : null as any,
    {
      key: () => `crouton-booking-sidebar-${bookingsEndpoint}-${teamId.value ?? 'none'}`,
      dedupe: 'defer',
      default: () => [],
    },
  )

  // Fetch settings
  const {
    data: settingsData,
    status: settingsStatus,
    error: settingsError,
    refresh: refreshSettings,
  } = useFetch<SettingsData[]>(
    () => teamId.value
      ? `/api/teams/${teamId.value}/bookings-settings`
      : null as any,
    {
      key: () => `crouton-booking-list-settings-${scope}-${teamId.value ?? 'none'}`,
      dedupe: 'defer',
      default: () => [],
    },
  )

  // Fetch locations (for calendar indicators and filters)
  const {
    data: locationsData,
    status: locationsStatus,
    error: locationsError,
    refresh: refreshLocations,
  } = useFetch<LocationData[]>(
    () => teamId.value
      ? `/api/crouton-bookings/teams/${teamId.value}/customer-locations`
      : null as any,
    {
      key: () => `crouton-booking-list-locations-${scope}-${teamId.value ?? 'none'}`,
      dedupe: 'defer',
      default: () => [],
    },
  )

  // When in personal scope, also fetch all team bookings for calendar indicators.
  // This ensures the calendar shows slots taken by other users so you can't book over them.
  let calendarBookingsData = ref<Booking[]>([])
  let refreshCalendarBookings = async () => {}

  if (scope === 'personal') {
    const { data, refresh: refreshAll } = useFetch<Booking[]>(
      () => teamId.value
        ? `/api/crouton-bookings/teams/${teamId.value}/calendar-bookings`
        : null as any,
      {
        key: () => `crouton-booking-calendar-all-${teamId.value ?? 'none'}`,
        dedupe: 'defer',
        default: () => [],
      },
    )
    calendarBookingsData = data as any
    refreshCalendarBookings = () => refreshAll({ dedupe: 'cancel' })
  }

  // Combined loading state (also loading while there is no team id yet)
  // "No answer yet" (idle or pending) counts as loading (#5243): with no team id (signed out)
  // nothing is fetched on either side, and both draw the same placeholder. Signed in, the server
  // has already answered, so the hydrating browser starts from 'success'/'error' (#5253).
  const notAnswered = (s: string) => s === 'idle' || s === 'pending'
  const loading = computed(() => !teamId.value || notAnswered(bookingsStatus.value) || notAnswered(settingsStatus.value) || notAnswered(locationsStatus.value))

  // Combined error state (only show errors if team is ready)
  const error = computed(() => teamId.value ? (bookingsError.value || settingsError.value || locationsError.value) : null)

  // Get first settings record (there should only be one per team)
  const settings = computed<SettingsData | null>(() => {
    return (settingsData.value as any)?.[0] || null
  })

  // Locations list
  const locations = computed<LocationData[]>(() => {
    return (locationsData.value as LocationData[]) || []
  })

  // Sort bookings by date (ascending)
  const bookings = computed<Booking[]>(() => {
    if (!bookingsData.value) return []
    return [...(bookingsData.value as Booking[])].sort((a, b) => {
      const dateA = new Date(a.date).getTime()
      const dateB = new Date(b.date).getTime()
      return dateA - dateB
    })
  })

  // Calendar bookings for indicators — all team bookings in personal scope, otherwise same as bookings
  const calendarBookings = computed<Booking[]>(() => {
    if (scope === 'personal' && calendarBookingsData.value.length > 0) {
      return [...calendarBookingsData.value].sort((a, b) => {
        const dateA = new Date(a.date).getTime()
        const dateB = new Date(b.date).getTime()
        return dateA - dateB
      })
    }
    return bookings.value
  })

  // Refresh all data — an explicit refresh (e.g. after a save) must get fresh data, so it
  // cancels any request in flight instead of joining it (the fetches default to 'defer', #3789).
  async function refresh() {
    const fresh = { dedupe: 'cancel' } as const
    await Promise.all([refreshBookings(fresh), refreshSettings(fresh), refreshLocations(fresh), refreshCalendarBookings()])
  }

  return {
    bookings,
    calendarBookings,
    settings,
    locations,
    loading,
    error,
    refresh,
  }
}
