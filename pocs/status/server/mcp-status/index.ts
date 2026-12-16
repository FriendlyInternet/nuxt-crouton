// The status app's own Claude tools at <origin>/mcp (#4715), behind Claude's sign-in
// with the `logs` scope. Every tool checks the owner first (requireMcpOwner).
// Tools: check_connection (reads nothing) and read_console_logs (a PR preview's or staging's browser console, #4764/#5341).
import checkConnection from './tools/check-connection'
import readConsoleLogs from './tools/read-console-logs'

export default defineSignedInMcpHandler('logs', {
  description: 'Crouton Status for its owner',
  tools: [checkConnection, readConsoleLogs]
})
