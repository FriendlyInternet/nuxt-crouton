// `ask_for_work` (#5652): ONE draft GitHub ticket for work the owner asked for (block, site or other),
// after looking for an existing one. Never adds `work-this`. Owner-only; rules in server/utils/ask-work-core.ts.
import { z } from 'zod'
import { requireMcpOwner } from '../../utils/mcp-owner'
import { githubToken } from '../../utils/github'
import { askForWork } from '../../utils/ask-work-core'

export default defineMcpTool({
  name: 'ask_for_work',
  description: 'Makes ONE draft GitHub ticket for work the owner asked for (a block, a site, or other). '
    + 'First looks for an existing one and returns it instead. '
    + 'Never write clients\' e-mail addresses or secrets: the repo is public. '
    + 'The ticket does not start. '
    + 'For a block, blockId and sight are required, and the block must be for a site that can show a block preview '
    + '(the tool names those sites when it refuses). '
    + 'For a site, app is required and is the new site\'s name. '
    + 'The ticket makes an empty trial site on staging; pages are added afterwards with the site\'s own page tools. '
    + 'When the owner asks for more than an empty site, tell him the rest is listed as still to do. '
    + 'Leave words about mockups or design sign-off out of the title, description and sight: '
    + 'the pipeline reads them as a request for a picture before building.',
  inputSchema: {
    kind: z.enum(['block', 'site', 'other']).describe('What is asked for: a block, a site, or other work'),
    app: z.string().optional().describe('The app it is for, e.g. "velo"; for kind site, required: the NEW site\'s name (lower-case letters, digits and dashes, starting with a letter)'),
    title: z.string().describe('The ticket title, one plain sentence (10 to 140 characters)'),
    description: z.string().describe('What the owner asked for, in his words (20 to 4000 characters)'),
    blockId: z.string().optional().describe('required for kind block: short id like "opening-hours"'),
    sight: z.string().optional().describe('required for kind block: one line, what the owner should see on the preview'),
    createAnyway: z.boolean().optional().describe('true only after the owner said none of the returned matches is it')
  },
  async handler(input: { kind: 'block' | 'site' | 'other', app?: string, title: string, description: string, blockId?: string, sight?: string, createAnyway?: boolean }) {
    const { error } = await requireMcpOwner()
    if (error) return error
    const event = useEvent()
    const cfg = useRuntimeConfig(event)
    const r = await askForWork({
      repo: String(cfg.githubRepo),
      // #6100: what a new-site ticket's command is built from (Worker vars, wrangler.jsonc env.staging)
      newSite: {
        ownerDomain: String(cfg.newSiteOwnerDomain ?? ''),
        emailFrom: String(cfg.newSiteEmailFrom ?? ''),
        stagingDomain: String(cfg.newSiteStagingDomain ?? '')
      },
      token: githubToken(event),
      fetchImpl: fetch,
      input
    })
    if (r.error !== null) return { content: [{ type: 'text' as const, text: r.error }], isError: true }
    return { content: [{ type: 'text' as const, text: JSON.stringify(r.data) }] }
  }
})
