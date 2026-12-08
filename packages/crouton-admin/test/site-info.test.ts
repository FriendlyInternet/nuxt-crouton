import { describe, it, expect } from 'vitest'
import { snapshotSiteInfo, siteInfoChanged, type SiteInfoForm } from '../app/utils/site-info'

/**
 * #4961 — Site-info's Opslaan is greyed until a field differs from the last
 * loaded/saved snapshot, and greyed again once a fresh snapshot is taken.
 */

function makeForm(): SiteInfoForm {
  return {
    contactEmail: 'info@acme.test',
    newsletterUrl: '',
    calendarUrl: 'https://cal.acme.test',
    registrationUrl: '',
    socialLinks: { facebook: '', instagram: 'https://instagram.com/acme', youtube: '', linkedin: '', twitter: '', tiktok: '' }
  }
}

describe('siteInfoChanged (#4961)', () => {
  // covers: T3
  it('is false when nothing changed', () => {
    const form = makeForm()
    expect(siteInfoChanged(form, snapshotSiteInfo(form))).toBe(false)
  })

  // covers: T3
  it('is true when the contact e-mail changed', () => {
    const form = makeForm()
    const snap = snapshotSiteInfo(form)
    form.contactEmail = 'hello@acme.test'
    expect(siteInfoChanged(form, snap)).toBe(true)
  })

  // covers: T3
  it('is true when a social link changed (the snapshot is a deep copy)', () => {
    const form = makeForm()
    const snap = snapshotSiteInfo(form)
    form.socialLinks.instagram = 'https://instagram.com/acme2'
    expect(snap.socialLinks.instagram).toBe('https://instagram.com/acme')
    expect(siteInfoChanged(form, snap)).toBe(true)
  })

  // covers: T3
  it('is false again after a fresh snapshot of the changed form', () => {
    const form = makeForm()
    let snap = snapshotSiteInfo(form)
    form.contactEmail = 'hello@acme.test'
    form.socialLinks.tiktok = 'https://tiktok.com/@acme'
    expect(siteInfoChanged(form, snap)).toBe(true)
    snap = snapshotSiteInfo(form)
    expect(siteInfoChanged(form, snap)).toBe(false)
  })
})
