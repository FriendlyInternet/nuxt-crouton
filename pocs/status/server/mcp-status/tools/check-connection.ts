// The first status tool (#4715): only proves Claude is connected as the owner.
import { requireMcpOwner } from '../../utils/mcp-owner'

export default defineMcpTool({
  name: 'check_connection',
  description: 'Only confirms that Claude is connected to Crouton Status as its owner. Reads nothing and changes nothing.',
  inputSchema: {},
  async handler() {
    const { error } = await requireMcpOwner()
    if (error) return error
    return { content: [{ type: 'text', text: JSON.stringify({ app: 'status', owner: true }) }] }
  }
})
