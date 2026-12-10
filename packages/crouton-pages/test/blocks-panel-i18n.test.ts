/**
 * P3 (#5060) — the workspace Blocks tab's two strings exist in every shipped locale.
 */
import { describe, it, expect } from 'vitest'
import en from '../i18n/locales/en.json'
import nl from '../i18n/locales/nl.json'
import fr from '../i18n/locales/fr.json'

const expected = {
  en: { tab: 'Blocks', noEditor: 'Click in the page text to add blocks' },
  nl: { tab: 'Blokken', noEditor: 'Klik in de tekst van de pagina om blokken toe te voegen' },
  fr: { tab: 'Blocs', noEditor: 'Cliquez dans le texte de la page pour ajouter des blocs' }
}
const locales = { en, nl, fr } as Record<string, any>

describe('P3 pages.workspace.blocksPanel keys', () => {
  for (const [locale, strings] of Object.entries(expected)) {
    it(`${locale} has tab and noEditor`, () => {
      const panel = locales[locale].pages.workspace.blocksPanel
      expect(panel.tab).toBe(strings.tab)
      expect(panel.noEditor).toBe(strings.noEditor)
    })
  }
})
