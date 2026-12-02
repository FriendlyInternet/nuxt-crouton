/**
 * useCollectionFormLabel — form title + save-button name in the site's language (#4768).
 *
 * `useFormatCollections` is the REAL composable; `useT` is a small locale-map stub that
 * mirrors useT's contract (string 2nd arg = fallback for a missing key, else `[key]`).
 */
import { describe, it, expect, beforeEach } from 'vitest'
import { useFormatCollections } from '../useFormatCollections'
import { useCollectionFormLabel } from '../useCollectionFormLabel'

const locales: Record<string, Record<string, string>> = {
  fr: {
    'form.titles.create': 'Créer {collection}',
    'form.titles.update': 'Modifier {collection}',
    'bookings.collections.locations.singular': 'emplacement'
  },
  nl: {
    'form.titles.create': '{collection} aanmaken',
    'form.titles.update': '{collection} bewerken',
    'bookings.collections.locations.singular': 'locatie'
  },
  // fr without the singular key — the fallback must win
  frMissing: {
    'form.titles.update': 'Modifier {collection}'
  }
}

let locale = 'fr'

type Opts = string | Record<string, any> | undefined
const missing = (key: string, opts: Opts) => typeof opts === 'string' ? opts : `[${key}]`
const interpolate = (msg: string, opts: Opts) =>
  msg.replace(/\{(\w+)\}/g, (_, k) => String((opts as Record<string, any>)?.[k] ?? `{${k}}`))

function t(key: string, opts?: Opts): string {
  const msg = locales[locale]?.[key]
  return msg === undefined ? missing(key, opts) : interpolate(msg, opts)
}

Object.assign(globalThis, {
  useAppConfig: () => ({
    croutonCollections: {
      bookingsLocations: { layer: 'bookings', labelSingular: 'bookings.collections.locations.singular' },
      bookingsEmaillogs: { layer: 'bookings' }
    }
  }),
  useFormatCollections,
  useT: () => ({ t })
})

describe('useCollectionFormLabel', () => {
  beforeEach(() => { locale = 'fr' })

  it('T1: labelSingular + fr translation → translated name and title', () => {
    const { formName, formTitle } = useCollectionFormLabel()
    expect(formName('bookingsLocations')).toBe('emplacement')
    expect(formTitle('update', 'bookingsLocations')).toBe('Modifier emplacement')
  })

  it('T2: labelSingular set but key missing → English fallback, never a raw key', () => {
    locale = 'frMissing'
    const { formName, formTitle } = useCollectionFormLabel()
    expect(formName('bookingsLocations')).toBe('Location')
    const title = formTitle('update', 'bookingsLocations')
    expect(title).toBe('Modifier Location')
    expect(title).not.toContain('[')
  })

  it('T3: no labelSingular → today\'s collectionWithCapitalSingular output', () => {
    const { formName, formTitle } = useCollectionFormLabel()
    expect(formName('bookingsEmaillogs')).toBe('Emaillog')
    expect(formTitle('update', 'bookingsEmaillogs')).toBe('Modifier Emaillog')
  })

  it('T4: nl puts the name first → first letter capitalised', () => {
    locale = 'nl'
    const { formTitle } = useCollectionFormLabel()
    expect(formTitle('update', 'bookingsLocations')).toBe('Locatie bewerken')
    expect(formTitle('create', 'bookingsLocations')).toBe('Locatie aanmaken')
  })

  it('empty collection → empty name', () => {
    const { formName } = useCollectionFormLabel()
    expect(formName('')).toBe('')
    expect(formName(null)).toBe('')
  })
})
