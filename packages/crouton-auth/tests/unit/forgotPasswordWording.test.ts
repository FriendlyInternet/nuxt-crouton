/**
 * Forgot-password confirmation wording (#5434): the screen must not claim a
 * mail was sent — only that one was sent *if* an account exists — in every
 * locale. Read from the real locale files.
 */
import { describe, it, expect } from 'vitest'
import en from '../../i18n/locales/en.json'
import nl from '../../i18n/locales/nl.json'
import fr from '../../i18n/locales/fr.json'

const cases = [
  { name: 'en', auth: (en as any).auth, start: /^If an account exists/, banned: 'We sent' },
  { name: 'nl', auth: (nl as any).auth, start: /^Als er een account bestaat/, banned: 'We hebben een link om je wachtwoord te resetten gestuurd' },
  { name: 'fr', auth: (fr as any).auth, start: /^Si un compte existe/, banned: 'Nous avons envoyé un lien de réinitialisation à votre' }
]

describe('forgot-password confirmation wording (#5434)', () => {
  // covers: T4
  for (const { name, auth, start, banned } of cases) {
    it(`${name}: resetLinkSentTo and resetLinkSentDescription say "if an account exists"`, () => {
      for (const key of ['resetLinkSentTo', 'resetLinkSentDescription']) {
        const text = auth[key]
        expect(typeof text).toBe('string')
        expect(text).toMatch(start)
        expect(text).not.toContain(banned)
      }
    })
  }
})
