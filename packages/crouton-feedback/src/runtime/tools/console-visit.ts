/**
 * The current browser visit, as the console plugin sees it (#5350): its log
 * session id, when the page loaded, and a way to flush buffered log entries now.
 *
 * Set once by `plugins/tools/console.client.ts`, which only runs on dev/review
 * builds — so on any other build `getConsoleVisit()` stays `null` and Annotate
 * sends no visit. Annotate reads it on Send so the ticket can carry a log line
 * that points at exactly this visit's console entries.
 */
export interface ConsoleVisit {
  /** The log session id shipped with every console entry of this visit. */
  session: string
  /** Page-load time (ms since epoch) — the start of the log window. */
  start: number
  /** Send any buffered console entries now. */
  flush: () => void
}

let visit: ConsoleVisit | null = null

/** Record the current visit (called by the console plugin). */
export function setConsoleVisit(v: ConsoleVisit): void {
  visit = v
}

/** The current visit, or null when the console plugin is not running. */
export function getConsoleVisit(): ConsoleVisit | null {
  return visit
}

/** Forget the visit (tests). */
export function resetConsoleVisit(): void {
  visit = null
}
