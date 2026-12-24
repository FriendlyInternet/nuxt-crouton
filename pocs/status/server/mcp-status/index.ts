// The status app's own Claude tools at <origin>/mcp (#4715), behind Claude's sign-in
// with the `status` scope. Every tool checks the owner first (requireMcpOwner).
// Tools: check_connection (reads nothing), read_console_logs (a PR preview's or staging's browser console, #4764/#5341),
// ask_for_work (one draft ticket, never started) and start_work (starts a ticket ask_for_work made, #5652).
import checkConnection from './tools/check-connection'
import readConsoleLogs from './tools/read-console-logs'
import askForWork from './tools/ask-for-work'
import startWork from './tools/start-work'

export default defineSignedInMcpHandler('status', {
  description: 'Crouton Status for its owner',
  tools: [checkConnection, readConsoleLogs, askForWork, startWork]
})
