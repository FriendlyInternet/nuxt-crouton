/**
 * A fake request event for the redirect middleware (#6104), whose `url` is built the way
 * Nuxt builds it, so a test sees the same re-encoding a real request gets.
 *
 * The real wrapped event is made by `toPortableEvent` in `@nuxt/nitro-server`, and that
 * package does not let other code import the file. So the code below is a word-for-word copy.
 */

// --- Copied from @nuxt/nitro-server 4.7.1, dist/runtime/utils/event.mjs -------------------
// `encodeEventPath`, `encodeVueRouterPath`, the regex constants they use, and the body of
// `resolveEventURL` with the protocol and host fixed to `http://localhost` (the original asks
// h3's `getRequestProtocol` / `getRequestHost`, which a fake event has no use for).
const ENC_PIPE_RE = /%7C/g;
const ENC_BRACKET_OPEN_RE = /%5B/g;
const ENC_BRACKET_CLOSE_RE = /%5D/g;
const ENC_ENC_SLASH_RE = /%252F/gi;
const HASH_RE = /#/g;
const QUESTION_MARK_RE = /\?/g;
function encodeEventPath(path: string) {
	const queryIndex = path.indexOf("?");
	if (queryIndex === -1) return encodeVueRouterPath(path);
	return encodeVueRouterPath(path.slice(0, queryIndex)) + path.slice(queryIndex);
}
function encodeVueRouterPath(path: string) {
	return encodeURI(path).replace(ENC_PIPE_RE, "|").replace(ENC_BRACKET_OPEN_RE, "[").replace(ENC_BRACKET_CLOSE_RE, "]").replace(HASH_RE, "%23").replace(QUESTION_MARK_RE, "%3F").replace(ENC_ENC_SLASH_RE, "%2F");
}
function resolveEventURL(event: { path: string }) {
	const url = new URL(`http://localhost`);
	const path = encodeEventPath(event.path);
	const queryIndex = path.indexOf("?");
	url.pathname = queryIndex === -1 ? path : path.slice(0, queryIndex);
	url.search = queryIndex === -1 ? "" : path.slice(queryIndex);
	url.hash = "";
	return url;
}
// --- end of copy ------------------------------------------------------------------------------

/**
 * `req.url` is the address as sent (`http://localhost` + the raw path); `url` is Nuxt's
 * re-encoded one. The middleware must read `req.url`.
 */
export function fakeRedirectEvent(rawPath: string, ctx: Record<string, any> = {}) {
  return {
    req: { url: 'http://localhost' + rawPath },
    url: resolveEventURL({ path: rawPath }),
    context: ctx
  }
}
