#!/usr/bin/env node
/**
 * Doc checks (#3166, part of #3163) — most wrong docs are wrong in ways a script can see.
 *
 * Runs over docs/content/**.md — plus, when no docsDir is given, the CLI guides in
 * CLI_DOC_FILES (CLI check only) — and prints ONE report. Report-only by default (exit 0);
 * pass --strict-cli to exit 1 on any `crouton` / `crouton-generate` command or option the CLI
 * doesn't have (CI does, #5539), or --strict to exit 1 on any finding at all.
 *
 * The code-side lists (component props, CLI commands + flags, field types, config keys) come from the
 * api-reference generator (scripts/gen-api-reference.mjs, #3661) — this script does not parse
 * that code a second time. Needs `typescript` + `vue-component-meta`, so it runs in the CI job
 * that installs packages; without them the import fails and the run exits non-zero
 * ("could not run" is never a pass).
 *
 *   0. cli       — `crouton <command>` / `crouton-generate <command>` names a real command (a first word
 *                  of `--x` or `<layer>` means the command word is missing) and its `--flags` exist; a
 *                  dashed `--no-x` only counts when `x` is a boolean arg (citty's rule)
 *   1. names     — <CroutonX>/<UX> components
 *                  are names an app really registers (a package's own nuxt.config `components` prefix +
 *                  file name, or Nuxt UI) and every `useX()` call names a package composable (the
 *                  generator's reader over packages/*\/app/composables) or one from an outside source
 *                  read from the install (Vue, Nuxt `#imports`, Nitro, VueUse, Nuxt UI); props passed to a crouton-core component exist on it; a package config key referenced as
 *                  `features.<alias>.<key>` or `<runtimeConfigKey>.<key>` (also after
 *                  `runtimeConfig.` / `runtimeConfig.public.`) is one of that package's
 *                  manifest `configuration` keys (or a prefix of one, e.g. `croutonBookings.email`)
 *   2. schemas   — every ```json block that looks like a collection schema uses known field types
 *   3. code      — ```ts / ```js blocks parse (syntax only; blocks containing `...` or `// ...`
 *                  are fragments and skipped, or mark a block `<!-- doc-check: skip -->` above it)
 *   4. tutorials — not run here; the getting-started Quick start block (marked <!-- clean-room -->)
 *                  is run word for word by .github/workflows/clean-room.yml
 *
 * Usage: node scripts/check-doc-claims.mjs [--strict] [--strict-cli] [--json] [docsDir]
 */
import { readFileSync, readdirSync, statSync, existsSync } from 'node:fs'
import { dirname, join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createRequire } from 'node:module'
import { propsOf, componentFiles, componentName, COMPONENTS_DIR, cliCommandsOf, fieldTypesOf, configManifestsOf, registeredComponentsOf, composableNamesOf } from './gen-api-reference.mjs'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const ts = createRequire(import.meta.url)('typescript')

// ---------- parsing ----------

export function walk(dir, out = []) {
  for (const e of readdirSync(dir)) {
    const p = join(dir, e)
    if (e === 'node_modules') continue
    if (statSync(p).isDirectory()) walk(p, out)
    else if (p.endsWith('.md')) out.push(p)
  }
  return out
}

/** Fenced code blocks with 1-based start line; `skip` when preceded by a skip marker. */
export function extractBlocks(md) {
  const lines = md.split('\n')
  const blocks = []
  let cur = null
  for (let i = 0; i < lines.length; i++) {
    const m = lines[i].match(/^(\s*)(`{3,})\s*([\w-]*)/)
    if (!m) { if (cur) cur.body.push(lines[i]); continue }
    if (!cur) {
      const prev = (lines[i - 1] || '').trim()
      cur = { lang: m[3], fence: m[2], line: i + 1, body: [], skip: /doc-check:\s*skip/.test(prev) }
    } else if (m[2].length >= cur.fence.length && !m[3]) {
      blocks.push({ ...cur, code: cur.body.join('\n') })
      cur = null
    } else cur.body.push(lines[i])
  }
  return blocks
}

const isFragment = (code) => /(^|\s)\.\.\.(\s|$)|\/\/\s*\.\.\./.test(code)
const camel = s => s.replace(/-(\w)/g, (_, c) => c.toUpperCase())

/** Index of the first non-whitespace character at or after `j`. */
function skipSpace(text, j) {
  while (/\s/.test(text[j] ?? '')) j++
  return j
}
/** Index after a `<!-- … -->` starting at `j` (the end of the text when it never closes). */
function skipComment(text, j) {
  const end = text.indexOf('-->', j)
  return end < 0 ? text.length : end + 3
}
/** Index after an attribute value starting at `j` — quoted (`"…"` / `'…'`) or bare. */
function skipValue(text, j) {
  const q = text[j]
  if (q === '"' || q === "'") { const end = text.indexOf(q, j + 1); return end < 0 ? text.length : end + 1 }
  while (j < text.length && !/[\s>]/.test(text[j])) j++
  return j
}
/** One attribute starting at `j`: its name and the index after its optional `= value`. */
function readAttr(text, j) {
  const start = j
  while (j < text.length && !/[\s=/>]/.test(text[j])) j++
  const name = text.slice(start, j)
  j = skipSpace(text, j)
  if (text[j] === '=') j = skipValue(text, skipSpace(text, j + 1))
  return { name, end: j }
}
/** `<Tag attr="v" :x='y' @e="z">` starting at `i` (the `<`): attribute names + the index after `>`. */
export function readTag(text, i) {
  const attrs = []
  const nameEnd = text.slice(i).search(/[\s/>]/) // past the tag name
  let j = nameEnd < 0 ? text.length : i + nameEnd
  while (j < text.length) {
    j = skipSpace(text, j)
    const c = text[j]
    if (c === '>' || c === undefined) break
    if (c === '/') { j++; continue }
    if (text.startsWith('<!--', j)) { j = skipComment(text, j); continue } // a comment between attributes
    const attr = readAttr(text, j)
    if (!attr.name) { j++; continue }
    attrs.push({ name: attr.name, index: j })
    j = attr.end
  }
  return { attrs, end: j }
}

const FALLTHROUGH = new Set(['class', 'style', 'key', 'ref', 'id', 'is'])
/** The prop an attribute sets, or null when it is not a prop (events, slots, directives, html attrs). */
export function propOfAttr(attr) {
  if (/^(@|#|v-on:|v-slot)/.test(attr)) return null
  if (attr === 'v-model' || /^v-model\./.test(attr)) return 'modelValue'
  const vm = attr.match(/^v-model:([\w-]+)/)
  if (vm) return camel(vm[1])
  if (attr.startsWith('v-') && !attr.startsWith('v-bind:')) return null
  const name = attr.replace(/^(:|v-bind:)/, '').split('.')[0]
  if (!name || FALLTHROUGH.has(name) || /^(data|aria)-/.test(name)) return null
  return camel(name)
}

// ---------- composables from outside the packages ----------

// Each source is read from what crouton-core has installed, so a new release's composables count
// without editing this file. Not a list of names: a source that yields none fails the run.
const coreRequire = createRequire(join(root, 'packages/crouton-core/package.json'))
const isUse = n => /^use[A-Z]/.test(n)
const pkgDir = name => dirname(coreRequire.resolve(`${name}/package.json`))
/** `use…` names declared in the .d.ts files under `dir` (recursive). */
function declaredUses(dir, out = new Set()) {
  for (const e of readdirSync(dir)) {
    const p = join(dir, e)
    if (statSync(p).isDirectory()) declaredUses(p, out)
    else if (e.endsWith('.d.ts')) for (const m of readFileSync(p, 'utf8').matchAll(/export\s+declare\s+(?:function|const)\s+(use[A-Z]\w*)/g)) out.add(m[1])
  }
  return out
}
export const OUTSIDE_SOURCES = {
  // Vue's exports, resolved the way Nuxt resolves it
  vue: () => Object.keys(createRequire(join(pkgDir('nuxt'), 'package.json'))('vue')).filter(isUse),
  // Nuxt's `#imports` auto-imports: every `imports: [...]` preset in its build (app, router, head, scripts, vue)
  nuxt: () => [...readFileSync(join(pkgDir('nuxt'), 'dist/index.mjs'), 'utf8').matchAll(/imports:\s*\[([^\]]*)\]/g)]
    .flatMap(m => [...m[1].matchAll(/["'](use[A-Z]\w*)["']/g)].map(n => n[1])),
  // Nitro's runtime composables (useNitroApp, useRuntimeConfig, useStorage, …), auto-imported in server code (#5234)
  nitro: () => [...declaredUses(join(pkgDir('nitropack'), 'dist/runtime'))],
  vueuse: () => Object.keys(coreRequire('@vueuse/core')).filter(isUse),
  // Nuxt UI's runtime composables (its module auto-imports that dir)
  'nuxt-ui': () => [...declaredUses(join(root, 'packages/crouton-core/node_modules/@nuxt/ui/dist/runtime/composables'))],
}

/** Composables a page may call: the generator's reader over every package's app/composables + server/utils, plus OUTSIDE_SOURCES.
 *  Throws when a source yields no names — "could not read" is never "all found". */
export function composableNames() {
  const names = new Set()
  // app/composables (composables.md) and server/utils (server.md): both auto-imported, both read by the generator
  for (const d of readdirSync(join(root, 'packages'))) {
    for (const sub of ['app/composables', 'server/utils']) for (const n of composableNamesOf(`packages/${d}/${sub}`)) names.add(n)
  }
  for (const [src, read] of Object.entries(OUTSIDE_SOURCES)) {
    const got = read()
    if (!got.length) throw new Error(`no composables read from ${src}`)
    for (const n of got) names.add(n)
  }
  return names
}

// ---------- checks ----------

const lineAt = (text, index) => text.slice(0, index).split('\n').length

/** `<CroutonFoo>` / `<UFoo>` components named in a page must be names an app really registers
 *  (the package's own prefix + file name, or Nuxt UI); `useCroutonFoo()` composables must exist in package code. */
export function checkSymbols(file, md, facts) {
  const hits = []
  // a composable the page itself defines (`function useX(` / `const useX =`) is the example's own code
  const defined = new Set([...md.matchAll(/\b(?:function\s+|(?:const|let)\s+)(use[A-Z][A-Za-z0-9]*)\b/g)].map(m => m[1]))
  md.split('\n').forEach((text, i) => {
    for (const m of text.matchAll(/<((?:Crouton|U(?=[A-Z]))[A-Za-z0-9]+)|\b(use[A-Z][A-Za-z0-9]*)\s*\(/g)) {
      if (m[1] && !facts.registered.has(m[1])) hits.push({ file, line: i + 1, check: 'names', msg: `component \`${m[1]}\` is not a registered component name (package prefix + file name, or Nuxt UI)` })
      if (m[2] && !defined.has(m[2]) && !facts.composables.has(m[2])) hits.push({ file, line: i + 1, check: 'names', msg: `composable \`${m[2]}\` is not a package composable or a Vue / Nuxt / Nitro / VueUse / Nuxt UI one` })
    }
  })
  return hits
}

/** Props passed to a crouton-core component must be props of it (read by the generator's propsOf). */
export function checkProps(file, md, facts) {
  const hits = []
  for (const m of md.matchAll(/<(Crouton[A-Za-z0-9]+)(?=[\s/>])/g)) {
    const comp = facts.components.get(m[1])
    if (!comp) continue // not a crouton-core component: existence is checkSymbols' job
    const { attrs } = readTag(md, m.index)
    for (const a of attrs) {
      const prop = propOfAttr(a.name)
      if (prop && !comp.props().has(prop)) hits.push({ file, line: lineAt(md, a.index), check: 'names', msg: `\`<${m[1]}>\` has no prop \`${prop}\` (from \`${a.name}\`)` })
    }
  }
  return hits
}

const GLOBAL_FLAGS = new Set(['help', 'version', 'h', 'v'])
/** Is `flag` (e.g. `--dry-run`, `--no-db`, `-f`) an argument of `cmd`?
 *  citty negates a dashed `--no-x` into `x: false`, so `--no-x` is only real when `x` is a boolean arg —
 *  an arg named `noX` is reached by typing `--noX`, never `--no-x` (#5539). */
export function flagExists(cmd, flag) {
  const args = cmd.args
  const short = flag.match(/^-([A-Za-z])$/)
  if (short) return GLOBAL_FLAGS.has(short[1]) || Object.values(args).some(a => a.alias === short[1])
  const name = flag.replace(/^--/, '')
  if (GLOBAL_FLAGS.has(name)) return true
  const dashedNo = name.match(/^no-(.+)$/)
  if (dashedNo) return args[camel(dashedNo[1])]?.type === 'boolean'
  return camel(name) in args
}

const CLI_PREFIX = /(npx\s+|pnpm\s+(dlx\s+|exec\s+)?|^\s*\$?\s*|^\s*(\/\/|\*)\s*|`)$/
const PLACEHOLDER_COMMANDS = new Set(['<command>', '<cmd>'])

/** `crouton <command>` / `crouton-generate <command>` invocations: a command word must come first and
 *  exist, and every flag on it must be one of its args. */
export function checkCli(file, md, facts) {
  const hits = []
  md.split('\n').forEach((text, i) => {
    for (const m of text.matchAll(/\b(crouton(?:-generate)?)\s+(\S+)/g)) {
      for (const msg of cliMatchProblems(text, m, facts)) hits.push({ file, line: i + 1, check: 'cli', msg })
    }
  })
  return hits
}

/** The problems with one `crouton[-generate] <word>` match on a line (none when it is not a CLI invocation). */
function cliMatchProblems(text, m, facts) {
  const [, bin, raw] = m
  // only judge the CLI binary invocation: preceded by npx/pnpm/`$`, a comment marker, or start of a code span/line
  if (!CLI_PREFIX.test(text.slice(0, m.index))) return []
  const word = raw.replace(/[`'",.;:)\]]+$/, '')
  if (PLACEHOLDER_COMMANDS.has(word)) return []
  if (/^(--|<)/.test(word)) return [`\`${bin} ${word}\` needs a command word first`]
  if (!/^[a-z][a-z-]*$/.test(word)) return []
  const cmd = facts.commands.get(word)
  if (!cmd) return [`CLI command \`${bin} ${word}\` does not exist`]
  // the rest of this invocation: up to the end of the code span, a pipe/&&/;, or the line
  const rest = text.slice(m.index + m[0].length - raw.length + word.length).split(/`|&&|\|\||[|;#]/)[0]
  return [...rest.matchAll(/(?:^|\s)(--?[A-Za-z][\w-]*)/g)]
    .filter(f => !flagExists(cmd, f[1]))
    .map(f => `\`${bin} ${word}\` has no flag \`${f[1]}\``)
}

/** Guides outside docs/content that teach the CLI — checked by checkCli only (#5539). Repo-relative. */
export const CLI_DOC_FILES = [
  'packages/crouton-cli/README.md',
  'packages/crouton-cli/CLAUDE.md',
  'packages/crouton-cli/examples/crouton.config.example.js',
  'packages/crouton-i18n/README.md',
  'packages/crouton-i18n/CLAUDE.md',
  'docs/.claude/README.md',
  '.claude/skills/crouton.md',
  '.claude/skills/crouton-generation-reference/SKILL.md',
]

/** checkCli over every file in CLI_DOC_FILES. A listed file that is missing is a finding, never a silent pass. */
export function checkCliFiles(facts) {
  const hits = []
  for (const rel of CLI_DOC_FILES) {
    const p = join(root, rel)
    if (!existsSync(p)) { hits.push({ file: rel, line: 0, check: 'cli', msg: 'listed in CLI_DOC_FILES but missing' }); continue }
    hits.push(...checkCli(rel, readFileSync(p, 'utf8'), facts))
  }
  return hits
}

/** `features.<alias>.<key>` / `<runtimeConfigKey>.<key>` references must name a key in that package's manifest `configuration`. */
export function checkConfigKeys(file, md, facts) {
  const hits = []
  const roots = [...facts.config.keys()].map(r => r.replace(/[.$]/g, '\\$&'))
  if (!roots.length) return hits
  // a root only counts at the start of a dotted chain, or right after runtimeConfig(.public). / config. / `).`
  const re = new RegExp(`(?:(?<![\\w.$])|(?<=(?:runtimeConfig|config|\\))\\.(?:public\\.)?))(${roots.join('|')})((?:\\.[A-Za-z_$][\\w$]*)+)`, 'g')
  md.split('\n').forEach((text, i) => {
    for (const m of text.matchAll(re)) {
      const { pkg, keys } = facts.config.get(m[1])
      const path = m[2].slice(1)
      if (keys.some(k => k === path || k.startsWith(path + '.') || path.startsWith(k + '.'))) continue
      hits.push({ file, line: i + 1, check: 'names', msg: `config key \`${m[1]}.${path}\` not in ${pkg}'s manifest configuration` })
    }
  })
  return hits
}

const SCHEMA_KEYS = new Set(['type', 'meta', 'refTarget'])
function stripJsonComments(s) {
  return s.replace(/^\s*\/\/.*$/gm, '').replace(/\s\/\/[^"\n]*$/gm, '')
}

function parseSchemaFields(b) {
  if (b.lang !== 'json' || b.skip) return null
  let obj
  try { obj = JSON.parse(stripJsonComments(b.code)) } catch { return null } // not valid JSON → fragment
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return null
  const entries = Object.entries(obj)
  const isField = ([, v]) => v && typeof v === 'object' && typeof v.type === 'string' && Object.keys(v).every(k => SCHEMA_KEYS.has(k))
  const fields = entries.filter(isField)
  return entries.length && fields.length === entries.length ? fields : null // else not a collection schema
}

export function checkSchemas(file, blocks, facts) {
  const hits = []
  for (const b of blocks) {
    for (const [name, f] of parseSchemaFields(b) ?? []) {
      if (!facts.fieldTypes.has(f.type)) hits.push({ file, line: b.line, check: 'schemas', msg: `field "${name}" uses unknown type "${f.type}"` })
    }
  }
  return hits
}

export function checkCode(file, blocks) {
  const hits = []
  for (const b of blocks) {
    if (b.skip || !['ts', 'typescript', 'js', 'javascript', 'tsx'].includes(b.lang) || isFragment(b.code)) continue
    const out = ts.transpileModule(b.code, { reportDiagnostics: true, compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext } })
    const d = out.diagnostics?.[0] // one finding per block, not per diagnostic
    if (d) {
      const { line } = d.file.getLineAndCharacterOfPosition(d.start ?? 0)
      hits.push({ file, line: b.line + 1 + line, check: 'code', msg: `syntax: ${ts.flattenDiagnosticMessageText(d.messageText, ' ')} (block at line ${b.line})` })
    }
  }
  return hits
}

// ---------- main ----------

/** The code-side lists, all from the generator except the all-packages composable word list. */
export function loadFacts() {
  const components = new Map()
  // stubs/ are placeholders the real package (maps, editor, ...) overrides: their props are not the real ones
  for (const f of componentFiles().filter(f => !f.startsWith('stubs/'))) {
    let props
    // propsOf runs the Vue checker, so only pay for components a page actually passes props to
    components.set(componentName(f), { props: () => (props ??= new Set(propsOf(`${COMPONENTS_DIR}/${f}`).props.map(p => p.name))) })
  }
  const fieldTypes = new Set(fieldTypesOf().flatMap(t => [t.name, ...(t.def.aliases ?? [])]))
  // root → keys: `features.<alias>` (alias = id without `crouton-`, as crouton-cli derives it) and `<runtimeConfigKey>`
  const config = new Map()
  for (const o of configManifestsOf()) {
    const entry = { pkg: o.id, keys: Object.keys(o.configuration) }
    config.set(`features.${o.id.replace(/^crouton-/, '')}`, entry)
    if (o.runtimeConfigKey) config.set(o.runtimeConfigKey, entry)
  }
  return { commands: new Map(cliCommandsOf().map(c => [c.name, c])), fieldTypes, components, config, registered: registeredComponentsOf(), composables: composableNames() }
}

export function run(docsDir, facts) {
  const per = { cli: [], names: [], schemas: [], code: [], tutorials: [] }
  for (const f of walk(docsDir)) {
    const md = readFileSync(f, 'utf8')
    const rel = relative(root, f)
    const blocks = extractBlocks(md)
    per.cli.push(...checkCli(rel, md, facts))
    per.names.push(...checkSymbols(rel, md, facts))
    per.names.push(...checkProps(rel, md, facts))
    per.names.push(...checkConfigKeys(rel, md, facts))
    per.schemas.push(...checkSchemas(rel, blocks, facts))
    per.code.push(...checkCode(rel, blocks))
  }
  return per
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2)
  const docsDir = args.find(a => !a.startsWith('--')) ?? join(root, 'docs/content')
  if (!existsSync(docsDir)) { console.error(`no such dir: ${docsDir}`); process.exit(2) }
  const facts = loadFacts()
  if (!facts.commands.size || !facts.fieldTypes.size || !facts.components.size || !facts.config.size || ![...facts.registered].some(n => /^U[A-Z]/.test(n))) {
    console.error('could not read CLI commands / field types / components / config keys / Nuxt UI components from code — refusing to report "all clear"')
    process.exit(2)
  }
  const per = run(docsDir, facts)
  // the CLI guides outside docs/content, only on a default run (a given docsDir is checked alone)
  if (!args.some(a => !a.startsWith('--'))) per.cli.push(...checkCliFiles(facts))
  if (args.includes('--json')) console.log(JSON.stringify(per, null, 2))
  else {
    console.log('# Doc checks')
    for (const k of ['cli', 'names', 'schemas', 'code']) {
      console.log(`\n## ${k}: ${per[k].length} finding(s)`)
      for (const h of per[k]) console.log(`  ${h.file}:${h.line}  ${h.msg}`)
    }
    console.log('\n## tutorials: run by .github/workflows/clean-room.yml (Quick start block), not here')
  }
  const total = per.cli.length + per.names.length + per.schemas.length + per.code.length
  console.log(`\nTotal: ${total}`)
  if (args.includes('--strict') && total) process.exit(1)
  if (args.includes('--strict-cli') && per.cli.length) process.exit(1)
}
