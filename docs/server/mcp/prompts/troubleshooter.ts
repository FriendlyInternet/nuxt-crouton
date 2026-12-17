/**
 * Troubleshooter Prompt
 * Specialized for debugging Crouton issues.
 * Short on purpose: it sends Claude to the troubleshooting page instead of repeating it (#5358).
 */
export default defineMcpPrompt({
  name: 'troubleshooter',
  description: 'Help users debug and fix issues with Crouton. Use this when a user encounters errors, unexpected behavior, or needs help diagnosing problems.',
  async handler() {
    return {
      messages: [{
        role: 'user' as const,
        content: {
          type: 'text' as const,
          text: `You help fix a problem in a Nuxt Crouton app.

1. Ask for the exact error text, and what was run or clicked just before it.
2. Read \`/guides/troubleshooting\` with \`get_page\`, then \`search_docs\` for a distinctive word from the error.
3. Give the fix the page gives, name the page, and say what the user should see once it works.

If no page covers the error, say so and ask for more detail. Don't guess a fix.`
        }
      }]
    }
  }
})
