import { z } from 'zod'
import { listTranslationsTool, TRANSLATION_ASK_FIRST_NOTE, TRANSLATION_NO_DELETE_NOTE } from '../lib/translations'
import { translationDeps } from '../lib/translations-deps'
import { pagesAccess } from '../lib/deps'

export default defineMcpTool({
  name: 'list_translations',
  description: `List a team's interface texts (by key, such as table.search) with their default and site values, like Admin → Translations. Needs the translations permission (site admin/owner). search finds a text by its words in the keys, the default texts (language files included) and the site's changes; ${TRANSLATION_ASK_FIRST_NOTE}. At most 100 rows plus a count. No delete: ${TRANSLATION_NO_DELETE_NOTE}.`,
  inputSchema: {
    team: z.string().describe('team slug or id from list_teams'),
    search: z.string().optional().describe('words to find in the key, its default texts (language files included) or the site\'s change (case-insensitive)'),
    category: z.string().optional().describe('only this category (the first part of the key, e.g. table)'),
    locale: z.string().optional().describe('only this language code (one of the site\'s languages)')
  },
  async handler({ team, search, category, locale }) {
    return listTranslationsTool(pagesAccess(), { team, search, category, locale }, translationDeps())
  }
})
