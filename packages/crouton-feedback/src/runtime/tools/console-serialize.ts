/**
 * Console entry → one safe string (#4620).
 *
 * The review build ships its browser console to its own server, which writes it to
 * Workers Logs. That makes this file the SECURITY BOUNDARY: whatever it returns
 * leaves the phone. Pure — no Nuxt, no DOM requirement — so the browser sender and
 * the receive route run the exact same rules (the server runs `redactLogText` again).
 *
 * Order (agreed on #4620):
 *  1. While an object is serialized, a sensitive KEY replaces its whole value with
 *     `[redacted]` — so the string rules never see it (`{ token: 'a.b.c' }` stays
 *     `[redacted]`, not `[token]`).
 *  2. The string rules then run in order on the serialized text: Authorization
 *     header → JWT → email → URL query string → long secret-looking run.
 *  3. The result is cut to 2 KB (UTF-8 bytes) with a `…[cut]` mark. Cutting happens
 *     AFTER redaction so a cut can never leave half a token that no rule recognises.
 */

export const MAX_ENTRY_BYTES = 2048
export const CUT_MARK = '…[cut]'
const MAX_DEPTH = 3
const MAX_ITEMS = 50

/** Keys whose value is never logged (compared lower-case, `-`/`_` ignored). */
const SENSITIVE_KEYS = new Set([
  'password', 'passwd', 'secret', 'token', 'apikey', 'authorization', 'cookie', 'setcookie'
])

export function isSensitiveKey(key: string): boolean {
  return SENSITIVE_KEYS.has(String(key).toLowerCase().replace(/[-_]/g, ''))
}

// ── String rules (1, 2, 3, 5, 6) ────────────────────────────────────────────

/** 1. `Authorization: Bearer x` (also `"authorization":"x"`, `authorization=x`) and a bare `Bearer x`. */
const AUTH_HEADER = /(authorization["']?\s*[:=]\s*["']?)(?!\[redacted\])(?:(?:bearer|basic|token)\s+)?[^\s,;"'}\]]+/gi
const BEARER = /\bbearer\s+[A-Za-z0-9._~+/=-]{8,}/gi
/** 2. A JWT: three base64url parts, the first starting `eyJ`. Dotted names don't start `eyJ`. */
const JWT = /eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/g
/** 3. An email → first char + `***@domain`. `*` is not a local-part char, so this is idempotent. */
const EMAIL = /([A-Za-z0-9._%+-])[A-Za-z0-9._%+-]*@([A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,})/g
/** 5. A URL/path followed by `?query` → the query is dropped. */
const QUERY = /([A-Za-z0-9_\-.~/:%@]*\/[A-Za-z0-9_\-.~/:%@]*)\?[^\s"'`<>)#]+/g
/** 6. A maximal run of `[A-Za-z0-9+_-]` (+ `=` padding), 32+ long, with a digit AND a letter. */
const RUN = /[A-Za-z0-9+_-]{32,}=*/g

/** The string rules, in the agreed order. Idempotent, never throws. */
export function redactLogText(input: string): string {
  try {
    let s = String(input)
    s = s.replace(AUTH_HEADER, '$1[redacted]').replace(BEARER, 'Bearer [redacted]')
    s = s.replace(JWT, '[token]')
    s = s.replace(EMAIL, '$1***@$2')
    s = s.replace(QUERY, '$1')
    s = s.replace(RUN, run => (/\d/.test(run) && /[A-Za-z]/.test(run) ? '[key]' : run))
    return s
  }
  catch {
    return '[unserializable]'
  }
}

// ── Byte cap ────────────────────────────────────────────────────────────────

const charBytes = (cp: number) => (cp < 0x80 ? 1 : cp < 0x800 ? 2 : cp < 0x10000 ? 3 : 4)

/** UTF-8 byte length (same answer as `new TextEncoder().encode(s).length`). */
export function utf8Bytes(s: string): number {
  if (typeof TextEncoder !== 'undefined') return new TextEncoder().encode(s).length
  let n = 0
  for (const ch of s) n += charBytes(ch.codePointAt(0)!)
  return n
}

/** Cut `s` to at most `max` UTF-8 bytes INCLUDING the cut mark; never splits a character. */
export function capBytes(s: string, max = MAX_ENTRY_BYTES): string {
  if (utf8Bytes(s) <= max) return s
  const budget = max - utf8Bytes(CUT_MARK)
  let used = 0
  let out = ''
  for (const ch of s) {
    const b = charBytes(ch.codePointAt(0)!)
    if (used + b > budget) break
    used += b
    out += ch
  }
  return out + CUT_MARK
}

// ── Serialization ───────────────────────────────────────────────────────────

type Obj = Record<string, any>

/** `Name: message` + stack in one string (V8 stacks already start with the head). */
function errorText(e: Obj): string {
  const head = `${e.name || 'Error'}: ${e.message}`
  const stack = typeof e.stack === 'string' ? e.stack : head
  return stack.startsWith(head) ? stack : `${head}\n${stack}`
}

const isObj = (v: unknown): v is Obj => !!v && typeof v === 'object'

/** The internal instance behind a Vue component (public proxy `$`, or the internal itself). */
function vueInternal(v: Obj): Obj | null {
  if (isObj(v.$) && 'uid' in v.$) return v.$
  return 'uid' in v && 'vnode' in v ? v : null
}

/** The display name of a component definition. */
function componentName(t: Obj): string {
  const file = String(t.__file || '').split('/').pop()!.replace(/\.vue$/, '')
  return t.name || t.__name || file || 'Anonymous'
}

const isError = (v: Obj): boolean =>
  v instanceof Error || (typeof v.message === 'string' && typeof v.stack === 'string')

function describeNode(n: Obj): string {
  return n.tagName ? `<${String(n.tagName).toLowerCase()}${n.id ? `#${n.id}` : ''}>` : `[${n.nodeName}]`
}

/**
 * Leaf describers, tried in order: the first to return a string wins. Each is tiny on
 * purpose — together they are the "what is this object?" decision.
 */
const LEAF_DESCRIBERS: Array<(v: Obj) => string | undefined> = [
  (v) => {
    const i = vueInternal(v)
    return i ? `[Vue <${componentName(i.type || {})}>]` : undefined
  },
  v => (isError(v) ? errorText(v) : undefined),
  v => (v instanceof Date ? (Number.isNaN(v.getTime()) ? 'Invalid Date' : v.toISOString()) : undefined),
  v => (v.__v_isVNode ? '[VNode]' : undefined),
  v => (typeof Node !== 'undefined' && v instanceof Node ? describeNode(v) : undefined)
]

function describeLeaf(v: Obj): string | undefined {
  for (const d of LEAF_DESCRIBERS) {
    try {
      const out = d(v)
      if (out !== undefined) return out
    }
    catch {
      // a hostile getter/proxy — try the next describer
    }
  }
  return undefined
}

/** Non-object values. */
const PRIMITIVES: Record<string, (v: any) => unknown> = {
  string: v => v,
  number: v => v,
  boolean: v => v,
  undefined: () => '[undefined]',
  bigint: v => `${String(v)}n`,
  symbol: v => String(v),
  function: v => `[Function ${v.name || 'anonymous'}]`
}

/** Turn a value into a JSON-safe plain value, applying the key rule and the depth/size limits. */
function toPlain(v: unknown, depth: number, seen: WeakSet<object>): unknown {
  if (v === null) return null
  if (!isObj(v)) return PRIMITIVES[typeof v]!(v)
  if (seen.has(v)) return '[Circular]'
  const leaf = describeLeaf(v)
  if (leaf !== undefined) return leaf
  if (depth >= MAX_DEPTH) return Array.isArray(v) ? '[Array]' : '[Object]'
  seen.add(v)
  try {
    return isListLike(v) ? listToPlain(v, depth, seen) : recordToPlain(v, depth, seen)
  }
  finally {
    seen.delete(v)
  }
}

const isListLike = (v: Obj): boolean => Array.isArray(v) || v instanceof Set

function listToPlain(v: Obj, depth: number, seen: WeakSet<object>): unknown[] {
  const arr = Array.from(v as Iterable<unknown>)
  const out = arr.slice(0, MAX_ITEMS).map(x => toPlain(x, depth + 1, seen))
  if (arr.length > MAX_ITEMS) out.push(`…${arr.length - MAX_ITEMS} more`)
  return out
}

function entriesOf(v: Obj): Array<[string, unknown]> {
  if (v instanceof Map) return Array.from(v.entries()).map(([k, val]) => [String(k), val])
  return Object.keys(v).map(k => [k, safeGet(v, k)])
}

/** An object's own entries; a sensitive key's value is replaced, never looked at. */
function recordToPlain(v: Obj, depth: number, seen: WeakSet<object>): Record<string, unknown> {
  const src = entriesOf(v)
  const out: Record<string, unknown> = {}
  for (const [k, val] of src.slice(0, MAX_ITEMS)) {
    out[k] = isSensitiveKey(k) ? '[redacted]' : toPlain(val, depth + 1, seen)
  }
  if (src.length > MAX_ITEMS) out['…'] = `${src.length - MAX_ITEMS} more`
  return out
}

function safeGet(obj: Record<string, unknown>, k: string): unknown {
  try {
    return obj[k]
  }
  catch {
    return '[getter threw]'
  }
}

/** One console argument → text (key rule applied, string rules NOT yet). */
function argText(v: unknown): string {
  if (typeof v === 'string') return v
  const plain = toPlain(v, 0, new WeakSet())
  return typeof plain === 'string' ? plain : JSON.stringify(plain) ?? String(plain)
}

/**
 * Console args → the ONE string that leaves the browser: serialized (key rule while
 * serializing), then the string rules, then cut to 2 KB. Never throws.
 */
export function serializeConsoleArgs(args: unknown[]): string {
  try {
    const text = (Array.isArray(args) ? args : [args]).map(argText).join(' ')
    return capBytes(redactLogText(text))
  }
  catch {
    return '[unserializable]'
  }
}
