import { z } from 'zod'
import { updateSiteInfoTool } from '../lib/core-settings'
import { coreSettingsDeps } from '../lib/core-settings-deps'
import { pagesAccess } from '../lib/deps'

export default defineMcpTool({
  name: 'update_site_info',
  description: 'Change a team\'s site info with the rules of Admin → Team → Site info (needs site admin/owner). Only the given values change; \'\' clears a value or removes one social link. favicon only accepts \'\' (remove the custom one). Turning the public site on/off and uploading a favicon are done in the admin.',
  inputSchema: {
    team: z.string().describe('team slug or id from list_teams'),
    contactEmail: z.string().optional().describe('an email address, or \'\' to clear it'),
    newsletterUrl: z.string().optional().describe('a URL (https://…), or \'\' to clear it'),
    calendarUrl: z.string().optional().describe('a URL (https://…), or \'\' to clear it'),
    registrationUrl: z.string().optional().describe('a URL (https://…), or \'\' to clear it'),
    socialLinks: z.object({
      facebook: z.string().optional(),
      instagram: z.string().optional(),
      youtube: z.string().optional(),
      linkedin: z.string().optional(),
      twitter: z.string().optional(),
      tiktok: z.string().optional()
    }).optional().describe('only the given links change; \'\' removes one'),
    favicon: z.string().optional().describe('only \'\' — removes the custom favicon; a new one is uploaded in the admin'),
    publicSiteEnabled: z.boolean().optional().describe('not changeable by Claude — the tool refuses and points to the admin')
  },
  async handler({ team, contactEmail, newsletterUrl, calendarUrl, registrationUrl, socialLinks, favicon, publicSiteEnabled }) {
    return updateSiteInfoTool(pagesAccess(), { team, contactEmail, newsletterUrl, calendarUrl, registrationUrl, socialLinks, favicon, publicSiteEnabled }, coreSettingsDeps())
  }
})
