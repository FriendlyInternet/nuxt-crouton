/**
 * Change tracking for the Site-info form (#4961).
 *
 * `TeamSiteInfoSettings` keeps a snapshot of its form (taken on load and after
 * every save) and greys out Opslaan while the form still matches it.
 *
 * Pure — no Nuxt imports — so vitest can load it directly.
 */

export interface SiteInfoForm {
  contactEmail: string
  newsletterUrl: string
  calendarUrl: string
  registrationUrl: string
  socialLinks: Record<string, string>
}

/** A deep copy of the form, so later edits to the form don't touch it. */
export function snapshotSiteInfo(form: SiteInfoForm): SiteInfoForm {
  return {
    contactEmail: form.contactEmail,
    newsletterUrl: form.newsletterUrl,
    calendarUrl: form.calendarUrl,
    registrationUrl: form.registrationUrl,
    socialLinks: { ...form.socialLinks }
  }
}

/** Every field and social link as one flat map; a missing value counts as ''. */
function flatten(form: SiteInfoForm): Map<string, string> {
  const { socialLinks, ...fields } = form
  const flat = new Map<string, string>(Object.entries(fields))
  for (const [key, value] of Object.entries(socialLinks ?? {})) flat.set(`socialLinks.${key}`, value)
  return flat
}

/** True when any field or social link differs from the snapshot. */
export function siteInfoChanged(form: SiteInfoForm, snapshot: SiteInfoForm): boolean {
  const a = flatten(form)
  const b = flatten(snapshot)
  const keys = new Set([...a.keys(), ...b.keys()])
  return [...keys].some(key => (a.get(key) || '') !== (b.get(key) || ''))
}
