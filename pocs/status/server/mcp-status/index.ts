// The status app's own Claude tools at <origin>/mcp (#4715), behind Claude's sign-in
// with the `logs` scope. Every tool checks the owner first (requireMcpOwner).
import checkConnection from './tools/check-connection'

export default defineSignedInMcpHandler('logs', {
  description: 'Crouton Status for its owner',
  tools: [checkConnection]
})
