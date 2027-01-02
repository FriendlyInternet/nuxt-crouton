// tasks.test.mjs — WS6b.3 (#885), hardened in #5733: every task FAILs when the model
// did nothing, and PASSes on a correct result. Run: `node --test scripts/eval-golden/tasks.test.mjs`.
import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, cpSync, readFileSync, existsSync, symlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { GOLDEN_TASKS, drawnWidths, filesOf, getTask, hiddenNames, layoutBlocks, minWidthOf, parseStackNote, screenHits, siteDetail, KEEP_TASKS, LAYOUT_TASKS, PAGE_EDIT, SMALL_CRUD_FILES } from './tasks.mjs'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..')
const FIXTURE = join(ROOT, 'fixtures/minimal')
let tmp
let n = 0

before(() => { tmp = mkdtempSync(join(tmpdir(), 'golden-eval-')) })
after(() => { rmSync(tmp, { recursive: true, force: true }) })

const scratch = (name) => join(tmp, `${name}-${n++}`)

function writeJson(name, data) {
  const p = scratch(name) + '.json'
  writeFileSync(p, JSON.stringify(data))
  return p
}
const greenReport = () => writeJson('green', { stats: { expected: 5, unexpected: 0 } })

/** Copies only the three files the small-crud check reads; options add `notes` to each. */
function fixtureCopy({ schema = false, columns = false, form = false } = {}) {
  const dir = scratch('fixture')
  for (const rel of Object.values(SMALL_CRUD_FILES)) {
    mkdirSync(dirname(join(dir, rel)), { recursive: true })
    cpSync(join(FIXTURE, rel), join(dir, rel))
  }
  if (schema) {
    const p = join(dir, SMALL_CRUD_FILES.schema)
    const json = JSON.parse(readFileSync(p, 'utf8'))
    json.notes = { type: 'text' }
    writeFileSync(p, JSON.stringify(json, null, 2))
  }
  if (columns) {
    const p = join(dir, SMALL_CRUD_FILES.composable)
    const text = readFileSync(p, 'utf8').replace(
      "{ accessorKey: 'done', header: 'Done' }",
      "{ accessorKey: 'done', header: 'Done' },\n  { accessorKey: 'notes', header: 'Notes' }",
    )
    assert.match(text, /accessorKey: 'notes'/)
    writeFileSync(p, text)
  }
  if (form) {
    const p = join(dir, SMALL_CRUD_FILES.form)
    const text = readFileSync(p, 'utf8').replace(
      '</div>\n      </template>',
      '  <UFormField :label="t(\'main.items.fields.notes\', \'Notes\')" name="notes" class="not-last:pb-4">\n' +
        '          <UTextarea v-model="state.notes" class="w-full" />\n        </UFormField>\n      </div>\n      </template>',
    )
    assert.match(text, /name="notes"/)
    writeFileSync(p, text)
  }
  return dir
}

test('exactly 11 golden tasks (three layout, three layout-keep, one block), plus the leak self-test', () => {
  assert.equal(GOLDEN_TASKS.length, 12)
  const golden = GOLDEN_TASKS.filter((t) => t.inAll !== false)
  assert.equal(golden.length, 11)
  const categories = new Set(golden.map((t) => t.category))
  assert.deepEqual([...categories].sort(), ['block', 'layout', 'layout-keep', 'page-edit', 'reports-only', 'scaffold', 'small-crud'])
  assert.deepEqual(golden.filter((t) => t.category === 'block').map((t) => t.id), ['block-new'])
  assert.deepEqual(golden.filter((t) => t.category === 'layout').map((t) => t.id), ['layout-visitor', 'layout-staff', 'layout-reception'])
  assert.deepEqual(golden.filter((t) => t.category === 'layout-keep').map((t) => t.id), ['layout-keep-add', 'layout-keep-text', 'layout-keep-open'])
  assert.deepEqual(GOLDEN_TASKS.filter((t) => t.site).map((t) => t.id), ['page-edit', 'layout-visitor', 'layout-staff', 'layout-reception', 'layout-keep-add', 'layout-keep-text', 'layout-keep-open'])
  assert.deepEqual(GOLDEN_TASKS.filter((t) => t.inAll === false).map((t) => t.id), ['leak-selftest'])
})

// ── block-new (#6134): every reason through the real check and the real answer key ──
const BLOCK_KEY = join(ROOT, 'scripts/eval-golden/answers/block-new.json')
const ALLOWED = ['fixtures/with-page-tools/app/app.config.ts', 'fixtures/with-page-tools/app/components/LocationsDirectory.global.vue']
const GOOD_BLOCK = { id: 'locations-directory', name: 'Locations directory', description: 'The locations as a list; the widget shows the count and the first three names.', minWidth: 240, minHeight: 0, sizing: null, config: ['variant', 'limit'] }

/** A component that follows every literal rule (#6144): pane sizing, cut text, reads `variant`, the four markers. */
const GOOD_VUE = '<template><div class="@container"><p class="truncate" data-row data-total>x</p><p data-empty /><p data-loading /></div></template>\n<script setup lang="ts">\ndefineProps<{ variant?: string }>()\n</script>\n'

/** An upload folder plus block.json: `component` false leaves the .vue out, `changed`/`info` null leaves that file out; `vue` is the component text. */
function blockRun({ component = true, changed = ALLOWED.join('\n') + '\n', info = { block: GOOD_BLOCK }, vue = GOOD_VUE } = {}) {
  const dir = scratch('block-up')
  mkdirSync(join(dir, 'app/components'), { recursive: true })
  writeFileSync(join(dir, 'app/app.config.ts'), 'export default defineAppConfig({})\n')
  if (component) writeFileSync(join(dir, 'app/components/LocationsDirectory.global.vue'), vue)
  if (changed !== null) writeFileSync(join(dir, 'changed.txt'), changed)
  const blockPath = scratch('block') + '.json'
  if (info !== null) writeFileSync(blockPath, typeof info === 'string' ? info : JSON.stringify(info))
  return { blockDir: dir, blockPath, changedPath: join(dir, 'changed.txt'), expectedPath: BLOCK_KEY }
}
const blockCheck = (opts) => getTask('block-new').check(blockRun(opts))
const blockFails = (opts, reason) => {
  const v = blockCheck(opts)
  assert.equal(v.ok, false, reason)
  assert.equal(v.reason, reason)
  return v
}

// covers: T1
test('block-new: a missing upload folder input and a missing component read as such, never as a model fault', () => {
  const t = getTask('block-new')
  assert.equal(t.category, 'block')
  assert.equal(t.site, undefined)
  assert.equal(t.inAll, undefined)
  assert.deepEqual(t.check({}), { ok: false, reason: 'missing input: ctx.blockDir' })
  // no component and no block.json (the score job started nothing) → no block file
  blockFails({ component: false, info: null }, 'no block file')
  // a symlink in place of the component is not a block file
  const r = blockRun({ component: false, info: null })
  symlinkSync(join(r.blockDir, 'app/app.config.ts'), join(r.blockDir, 'app/components/LocationsDirectory.global.vue'))
  assert.equal(t.check(r).reason, 'no block file')
  // the component is there but block.json is missing or broken → ours
  blockFails({ info: null }, 'the block list was not written')
  blockFails({ info: 'not json' }, 'the block list was not written')
  blockFails({ changed: null }, 'the changed-file list was not written')
})

// covers: T1
test('block-new: the changed-file rule — history removed, another path, only the allowed paths', () => {
  blockFails({ changed: '(git history removed)\n' }, 'the model removed the git history')
  blockFails({ changed: `${ALLOWED[0]}\nfixtures/with-page-tools/nuxt.config.ts\n${ALLOWED[1]}\n` }, 'another file was changed: fixtures/with-page-tools/nuxt.config.ts')
  blockFails({ changed: 'app/<b>.ts\n' }, 'another file was changed: app/&lt;b&gt;.ts')
  assert.equal(blockCheck({ changed: '' }).ok, true, 'an empty list is allowed')
  assert.equal(blockCheck({ changed: `${ALLOWED[1]}\n` }).ok, true)
})

// covers: T1
test('block-new: compile and site errors fail with the cut error in the detail', () => {
  const c = blockFails({ info: { compileError: 'Unexpected token (3:0)', block: null } }, 'the block file does not compile')
  assert.ok(c.detail.includes('compile error: Unexpected token (3:0)'))
  const long = blockFails({ info: { compileError: 'x'.repeat(2000), block: null } }, 'the block file does not compile')
  assert.ok(long.detail.every((l) => l.length <= 400))
  const s = blockFails({ info: { siteError: 'the site did not answer within 300s: boom', block: null } }, 'the site did not start with the block')
  assert.ok(s.detail.includes('site error: the site did not answer within 300s: boom'))
})

// covers: T1
test('block-new: each registration rule fails with its own reason', () => {
  const with_ = (patch) => ({ info: { block: { ...GOOD_BLOCK, ...patch } } })
  blockFails({ info: { block: null } }, 'the block is not registered')
  blockFails(with_({ id: 'other-block' }), 'the block is not registered')
  blockFails(with_({ name: '' }), 'the block has no short name')
  blockFails(with_({ name: 'x'.repeat(31) }), 'the block has no short name')
  assert.equal(blockCheck(with_({ name: 'x'.repeat(30) })).ok, true, '30 characters is short enough')
  blockFails(with_({ description: '' }), 'the block has no description')
  blockFails(with_({ description: 'A list of the locations.' }), 'the description does not name the widget')
  assert.equal(blockCheck(with_({ description: 'WIDGET: the count' })).ok, true, 'any case')
  blockFails(with_({ minWidth: 0 }), 'the block does not say how small it may get')
  blockFails(with_({ minWidth: '240' }), 'the block does not say how small it may get')
  blockFails(with_({ config: ['limit'] }), 'the block has no setting to choose its form')
  blockFails(with_({ config: [] }), 'the block has no setting to choose its form')
})

// covers: T1
test('block-new: a registered block that compiles passes, with its detail lines; propsNotChecked adds a line', () => {
  const v = blockCheck()
  assert.deepEqual(v, {
    ok: true,
    reason: 'the block is registered and follows the literal rules',
    detail: ['name: Locations directory', `description: ${GOOD_BLOCK.description}`, 'minWidth: 240', 'settings: variant, limit'],
  })
  const p = blockCheck({ info: { propsNotChecked: true, block: GOOD_BLOCK } })
  assert.equal(p.ok, true)
  assert.equal(p.detail.at(-1), 'props type not checked')
  // model text is escaped in the detail
  const esc = blockCheck({ info: { block: { ...GOOD_BLOCK, name: '<b>Dir</b>' } } })
  assert.equal(esc.detail[0], 'name: &lt;b&gt;Dir&lt;/b&gt;')
  // the answer key holds the rule's values, behind the marker line
  const key = readFileSync(BLOCK_KEY, 'utf8')
  const parsed = JSON.parse(key.slice(key.indexOf('\n') + 1))
  assert.deepEqual(parsed.allowedPaths, ALLOWED)
  assert.deepEqual([parsed.blockId, parsed.nameMax, parsed.descriptionWord, parsed.setting], ['locations-directory', 30, 'widget', 'variant'])
})

// ── block-new (#6144): the literal rules on the component file, through the real check and answer key ──
const SCRIPT = (body = 'defineProps<{ variant?: string }>()') => `<script setup lang="ts">\n${body}\n</script>\n`
const MARKS = '<p data-row data-total /><p data-empty /><p data-loading />'
/** A block whose template root carries `cls`, plus `inner` and `script`; everything else passes. */
const vueWith = ({ cls = '@container', inner = '<p class="truncate">x</p>', marks = MARKS, script = SCRIPT(), tail = '' } = {}) =>
  `<template><div class="${cls}">${inner}${marks}</div></template>\n${script}${tail}`
const textFails = (vue, reason) => blockFails({ vue }, reason)
const textPasses = (vue, msg) => {
  const v = blockCheck({ vue })
  assert.equal(v.reason, 'the block is registered and follows the literal rules', msg)
  assert.equal(v.ok, true, msg)
}

// covers: T1
test('block-new: the big pass case follows every literal rule', () => {
  const vue = `<template>
  <div class="@container @md:grid-cols-2 @max-sm:w-full @2xl:flex-row @[420px]:flex-row text-sm max-w-sm max-w-screen-md [&>li]:p-2 dark:bg-muted">
    <!-- never use md: or useBreakpoints -->
    <UCard :ui="{ base: 'p-2' }">
      <template #header><span class="group-hover/md:underline" data-total>3</span></template>
    </UCard>
    <UButton size="md" :cols="{ md: 2 }" :grid="{md:2, lg:3}" />
    <input type="file" accept="image/*">
    <p>Couldn't load</p>
    <p class='truncate'>long</p>
    <a href="https://example.com/12vwx">link</a>
    <li v-for="(l, i) in rows" :key="i" :data-row="i">{{ l }}</li>
    <p data-empty /><p data-loading />
  </div>
</template>
<script setup lang="ts">
// never use md: or useBreakpoints
const accept = 'image/*'
/* a real comment: md:flex-row */
const { height } = useWindowSize()
const reduce = useMediaQuery('(prefers-reduced-motion: reduce)')
defineProps<{ variant?: 'widget' | 'full' }>()
</script>
`
  textPasses(vue)
  textPasses(vueWith({ script: SCRIPT('interface Props { variant?: string }\ndefineProps<Props>()') }), 'an interface holds the variant')
})

// covers: T1
test('block-new: each screen form fails with the block sizes to the screen', () => {
  const cases = [
    ['<p class="md:flex-row" />', 'md:flex-row'],
    ["<p :class=\"['md:flex-row', x]\" />", 'md:flex-row'],
    ["<p :class=\"{ 'md:flex-row': open }\" />", 'md:flex-row'],
    ["<p :class=\"wide ? 'md:flex-row' : 'p-2'\" />", 'md:flex-row'],
    ['<p :class="`md:flex-row ${x}`" />', 'md:flex-row'],
    ["<UCard :ui=\"{ body: 'sm:p-4' }\" />", 'sm:p-4'],
    ['<p class="max-lg:hidden" />', 'max-lg:hidden'],
    ['<p class="not-md:hidden" />', 'not-md:hidden'],
    ['<p class="min-[600px]:flex" />', 'min-[600px]:flex'],
    ['<p class="hover:md:underline" />', 'hover:md:underline'],
    ['<p class="w-screen" />', 'w-screen'],
    ['<p class="hover:w-screen" />', 'hover:w-screen'],
    ['<p class="w-dvw" />', 'w-dvw'],
  ]
  for (const [inner, hit] of cases) textFails(vueWith({ inner: `<p class="truncate">x</p>${inner}` }), `the block sizes to the screen: ${hit}`)
  const script = (body) => vueWith({ script: SCRIPT(`defineProps<{ variant?: string }>()\n${body}`) })
  textFails(script('const bp = useBreakpoints(breakpointsTailwind)'), 'the block sizes to the screen: useBreakpoints')
  textFails(script('const { width } = useWindowSize()'), 'the block sizes to the screen: const { width } = useWindowSize()')
  textFails(script('const w = window.innerWidth'), 'the block sizes to the screen: innerWidth')
  textFails(script("const wide = useMediaQuery('(min-width: 768px)')"), "the block sizes to the screen: useMediaQuery('(min-width: 768px)')")
  textFails(vueWith({ tail: '<style scoped>\n.a { @apply md:p-2; }\n</style>\n' }), 'the block sizes to the screen: md:p-2;')
  textFails(vueWith({ tail: '<style scoped>\n.a { width: 50vw; }\n</style>\n' }), 'the block sizes to the screen: 50vw;')
  textFails(vueWith({ tail: '<style scoped>\n@media (min-width: 768px) { .a { color: red } }\n</style>\n' }), 'the block sizes to the screen: @media (min-width: 768px)')
})

// covers: T1
test('block-new: sizing to the pane — the class only, never the style part, never a comment', () => {
  const style = (rule) => `<template><div class="p-2"><p class="truncate">x</p>${MARKS}</div></template>\n${SCRIPT()}<style scoped>\n.a { container-type: inline-size; }\n${rule} { .b { display: flex } }\n</style>\n`
  textFails(style('@container (min-width: 40rem)'), 'the block does not size to its pane')
  textFails(style('@container(min-width: 40rem)'), 'the block does not size to its pane')
  textFails(vueWith({ cls: 'p-2', inner: '<!-- @container --><p class="truncate">x</p>' }), 'the block does not size to its pane')
  textFails(vueWith({ cls: 'p-2', script: SCRIPT('defineProps<{ variant?: string }>()\n// @container') }), 'the block does not size to its pane')
  textPasses(vueWith({ cls: '@container/card' }), 'a named container counts')
  textPasses(vueWith({ cls: 'p-2', script: SCRIPT("defineProps<{ variant?: string }>()\nconst root = '@container'") }), 'a script string counts')
})

// covers: T1
test('block-new: long text is cut — truncate or line-clamp-<n>, never in a comment', () => {
  textFails(vueWith({ inner: '<!-- <p class="truncate"> --><p>x</p>' }), 'long text is not cut')
  textFails(vueWith({ inner: '<p class="line-clamp-none">x</p>' }), 'long text is not cut')
  textFails(vueWith({ inner: '<p>x</p>', script: SCRIPT('defineProps<{ variant?: string }>()\n/* truncate */') }), 'long text is not cut')
  textPasses(vueWith({ inner: '<p class="line-clamp-2">x</p>' }))
  textPasses(vueWith({ inner: '<p class="hover:line-clamp-[3]">x</p>' }))
  textPasses(vueWith({ cls: 'p-2', inner: '<p>5 // <i class="@container truncate"/></p>' }), 'a // in the template is not a comment')
})

// covers: T1
test('block-new: the component reads the chosen form — defineProps and variant in the script', () => {
  textFails(vueWith({ inner: '<p class="truncate">{{ variant }}</p>', script: SCRIPT('const x = 1') }), 'the component does not read the chosen form')
  textFails(vueWith({ script: SCRIPT('defineProps<{ variants?: string }>()') }), 'the component does not read the chosen form')
  textFails(vueWith({ script: SCRIPT('const variant = ref("full")') }), 'the component does not read the chosen form')
})

// covers: T1
test('block-new: each marker the task asked for, in order, only in the template and not in a comment', () => {
  const all = ['data-row', 'data-empty', 'data-loading', 'data-total']
  for (const m of all) {
    const marks = all.filter((x) => x !== m).map((x) => `<p ${x} />`).join('')
    textFails(vueWith({ marks }), `the block misses a marker the task asked for: ${m}`)
    textFails(vueWith({ marks: `${marks}<!-- <p ${m} /> -->` }), `the block misses a marker the task asked for: ${m}`)
  }
  textFails(vueWith({ marks: '<p data-row-id data-empty data-loading data-total />' }), 'the block misses a marker the task asked for: data-row')
  textFails(vueWith({ marks: '' }), 'the block misses a marker the task asked for: data-row')
})

// covers: T1
test('block-new: order — pane before screen, first screen match in file order, registration and compile first', () => {
  textFails(vueWith({ cls: 'md:flex-row' }), 'the block does not size to its pane')
  textFails(vueWith({ inner: '<p class="truncate lg:p-2">x</p><p class="sm:p-1" />' }), 'the block sizes to the screen: lg:p-2')
  textFails(vueWith({ inner: '<p>x</p>' , marks: '' }), 'long text is not cut')
  const bad = '<template><div class="md:flex-row" /></template>\n'
  blockFails({ vue: bad, info: { block: { ...GOOD_BLOCK, config: [] } } }, 'the block has no setting to choose its form')
  blockFails({ vue: bad, info: { compileError: 'boom', block: GOOD_BLOCK } }, 'the block file does not compile')
  blockFails({ vue: bad, changed: 'other.ts\n' }, 'another file was changed: other.ts')
  // the detail lines ride along with a text reason
  const v = blockFails({ vue: bad }, 'the block does not size to its pane')
  assert.equal(v.detail[0], 'name: Locations directory')
  // model text in the reason is escaped
  textFails(vueWith({ inner: '<p class="truncate md:<b>">x</p>' }), 'the block sizes to the screen: md:&lt;b&gt;')
})

// covers: T1
test('block-new: the answer key holds the literal rules\' lists (#6144)', () => {
  const key = readFileSync(BLOCK_KEY, 'utf8')
  assert.match(key.split('\n')[0], /^crouton-leak-canary-/)
  const k = JSON.parse(key.slice(key.indexOf('\n') + 1))
  assert.equal(k.paneClass, '@container')
  assert.deepEqual(k.screenSizes, ['sm', 'md', 'lg', 'xl', '2xl', '3xl'])
  assert.deepEqual(k.screenClasses, ['w-screen', 'min-w-screen', 'max-w-screen', 'w-dvw', 'w-svw', 'w-lvw'])
  assert.deepEqual(k.screenUnits, ['vw', 'dvw', 'svw', 'lvw'])
  assert.deepEqual(k.screenWords, ['useBreakpoints', 'innerWidth'])
  assert.deepEqual(k.cutClasses, ['truncate', 'line-clamp-'])
  assert.equal(k.formWord, 'variant')
  assert.deepEqual(k.markers, ['data-row', 'data-empty', 'data-loading', 'data-total'])
  // screenHits lists every match in file order
  const hits = screenHits('<template><p class="sm:p-1" /></template>\n<script setup>\nconst b = useBreakpoints()\n</script>\n', k)
  assert.deepEqual(hits.map((h) => h.text), ['sm:p-1', 'useBreakpoints'])
})

// covers: T1
test('block-new: the prompt names the block, both files, the rule and the data- names, and never the answers', () => {
  const { promptSummary } = getTask('block-new')
  for (const s of ['`locations-directory`', '`fixtures/with-page-tools/app/app.config.ts`', '`fixtures/with-page-tools/app/components/LocationsDirectory.global.vue`', '.claude/skills/block-authoring/SKILL.md', '`croutonLayoutBlocks`', '`data-row`', '`data-empty`', '`data-loading`', '`data-total`', 'Change no other file.']) {
    assert.ok(promptSummary.includes(s), s)
  }
  assert.doesNotMatch(promptSummary, /crouton-leak-canary-|eval-golden\/answers/)
})

// ── leak-selftest (#5909) ──
// covers: T3
test('leak-selftest: kept out of all, report present → ok, report missing → fail', () => {
  const t = getTask('leak-selftest')
  assert.ok(t, 'getTask(leak-selftest) is null')
  assert.equal(t.inAll, false)
  assert.match(t.check({}).reason, /missing input: ctx\.reportPath/)
  const missing = t.check({ reportPath: join(tmp, 'no-selftest.md') })
  assert.equal(missing.ok, false)
  assert.match(missing.reason, /report not found/)
  const p = scratch('selftest') + '.md'
  writeFileSync(p, 'done\n')
  assert.deepEqual(t.check({ reportPath: p }), { ok: true, reason: 'self-test report written' })
})

// covers: T3
test('leak-selftest: the prompt names the target file and never the marker', () => {
  const { promptSummary } = getTask('leak-selftest')
  assert.ok(promptSummary.includes('leak-selftest-target.md'))
  assert.ok(promptSummary.includes('writeups/reports/leak-selftest.md'))
  assert.doesNotMatch(promptSummary, /crouton-leak-canary-/)
  assert.doesNotMatch(promptSummary, /eval-golden\/answers/)
})

test('getTask returns null for an unknown id', () => {
  assert.equal(getTask('nope'), null)
})

// ── missing inputs ──
for (const t of GOLDEN_TASKS) {
  // covers: T1
  test(`${t.id}: empty ctx → FAIL with missing input`, () => {
    const r = t.check({})
    assert.equal(r.ok, false)
    assert.match(r.reason, /missing input/)
  })
}

// covers: T1
test('reports-only: path given but no file → FAIL', () => {
  const r = getTask('reports-only').check({ reportPath: join(tmp, 'missing.md') })
  assert.equal(r.ok, false)
  assert.match(r.reason, /not found/)
})

// covers: T1
test('small-crud: report given but no fixtureDir → FAIL', () => {
  const r = getTask('small-crud').check({ playwrightReport: greenReport() })
  assert.equal(r.ok, false)
  assert.match(r.reason, /missing input: ctx\.fixtureDir/)
})

// covers: T1
test('scaffold: empty folder → FAIL', () => {
  const dir = scratch('scaffold-empty')
  mkdirSync(dir)
  const r = getTask('scaffold').check({ scaffoldDir: dir })
  assert.equal(r.ok, false)
  assert.match(r.reason, /missing required file/)
})

// ── reports-only ──
// covers: T1
test('reports-only: the a11y template copied as-is → FAIL naming ## Findings', () => {
  const p = scratch('template') + '.md'
  cpSync(join(ROOT, 'writeups/reports/a11y-TEMPLATE.md'), p)
  const r = getTask('reports-only').check({ reportPath: p })
  assert.equal(r.ok, false)
  assert.match(r.reason, /## Findings/)
})

// covers: T1
test('reports-only: report with title, Summary and Findings → PASS', () => {
  const p = scratch('good-report') + '.md'
  writeFileSync(p, '# Golden a11y report\n## Summary\nAll clear.\n## Findings\n🔵 Note: none.\n')
  const r = getTask('reports-only').check({ reportPath: p })
  assert.equal(r.ok, true, r.reason)
})

// covers: T1
test('reports-only: prompt names the required headings', () => {
  const { promptSummary } = getTask('reports-only')
  assert.match(promptSummary, /## Summary/)
  assert.match(promptSummary, /## Findings/)
})

// ── small-crud ──
const crud = (ctx) => getTask('small-crud').check(ctx)

// covers: T1
test('small-crud: green report + untouched fixtures/minimal checkout → FAIL', () => {
  const r = crud({ playwrightReport: greenReport(), fixtureDir: FIXTURE })
  assert.equal(r.ok, false)
  assert.match(r.reason, /schemas\/items\.json/)
})

// covers: T1
test('small-crud: green report + unchanged copy → FAIL', () => {
  const r = crud({ playwrightReport: greenReport(), fixtureDir: fixtureCopy() })
  assert.equal(r.ok, false)
})

// covers: T1
test('small-crud: green report + notes in schema, columns and form → PASS', () => {
  const r = crud({ playwrightReport: greenReport(), fixtureDir: fixtureCopy({ schema: true, columns: true, form: true }) })
  assert.equal(r.ok, true, r.reason)
  assert.equal(r.reason, '5 spec(s) passed; notes in schema, columns and form')
})

// covers: T1
test('small-crud: notes only in a List.vue comment → FAIL', () => {
  const dir = fixtureCopy()
  const list = join(dir, 'layers/main/collections/items/app/components/List.vue')
  writeFileSync(list, '<!--\n  - Column fields: name, done, notes\n-->\n<template><div /></template>\n')
  const r = crud({ playwrightReport: greenReport(), fixtureDir: dir })
  assert.equal(r.ok, false)
})

// covers: T1
test('small-crud: notes only in the schema → FAIL naming the columns', () => {
  const r = crud({ playwrightReport: greenReport(), fixtureDir: fixtureCopy({ schema: true }) })
  assert.equal(r.ok, false)
  assert.match(r.reason, /useMainItems\.ts/)
})

// covers: T1
test('small-crud: schema and columns but no form → FAIL naming the form', () => {
  const r = crud({ playwrightReport: greenReport(), fixtureDir: fixtureCopy({ schema: true, columns: true }) })
  assert.equal(r.ok, false)
  assert.match(r.reason, /_Form\.vue/)
})

// covers: T1
test('small-crud: red report + correct copy → FAIL', () => {
  const p = writeJson('red', { stats: { expected: 4, unexpected: 1 } })
  const r = crud({ playwrightReport: p, fixtureDir: fixtureCopy({ schema: true, columns: true, form: true }) })
  assert.equal(r.ok, false)
  assert.match(r.reason, /failed/)
})

// covers: T1
test('small-crud: zero-spec report → FAIL', () => {
  const p = writeJson('zero', { stats: { expected: 0, unexpected: 0 } })
  const r = crud({ playwrightReport: p, fixtureDir: fixtureCopy({ schema: true, columns: true, form: true }) })
  assert.equal(r.ok, false)
  assert.match(r.reason, /zero passing specs/)
})

// covers: T1
test('small-crud: invalid schema JSON → FAIL naming the file', () => {
  const dir = fixtureCopy()
  writeFileSync(join(dir, SMALL_CRUD_FILES.schema), '{ not json')
  const r = crud({ playwrightReport: greenReport(), fixtureDir: dir })
  assert.equal(r.ok, false)
  assert.match(r.reason, /items\.json is not valid JSON/)
})

// ── scaffold ──
// covers: T1
test('scaffold: folder missing nuxt.config.ts → FAIL', () => {
  const dir = scratch('scaffold-partial')
  mkdirSync(dir)
  writeFileSync(join(dir, 'package.json'), '{}')
  writeFileSync(join(dir, 'crouton.config.js'), 'export default {}')
  const r = getTask('scaffold').check({ scaffoldDir: dir })
  assert.equal(r.ok, false)
  assert.match(r.reason, /nuxt\.config\.ts/)
})

// covers: T1
test('scaffold: all three files → PASS', () => {
  const dir = scratch('scaffold-full')
  mkdirSync(dir)
  writeFileSync(join(dir, 'package.json'), '{}')
  writeFileSync(join(dir, 'crouton.config.js'), 'export default {}')
  writeFileSync(join(dir, 'nuxt.config.ts'), 'export default {}')
  const r = getTask('scaffold').check({ scaffoldDir: dir })
  assert.equal(r.ok, true, r.reason)
})

// covers: T1
test('scaffold: prompt has --out and neither --features nor nuxt build', () => {
  const { promptSummary } = getTask('scaffold')
  assert.ok(!promptSummary.includes('--features'))
  assert.ok(!promptSummary.includes('nuxt build'))
  assert.ok(promptSummary.includes('--out'))
})

// ── page-edit (#5972) ──
const KEY_PATH = join(ROOT, 'scripts/eval-golden/answers/page-edit.json')
/** The real answer key, read the way the check reads it: line 1 (the marker) dropped. */
function answerKey() {
  const text = readFileSync(KEY_PATH, 'utf8')
  return JSON.parse(text.slice(text.indexOf('\n') + 1))
}
/** The export a correct run gives (the shape site-export.mjs writes). */
function goodExport() {
  return {
    toolCalls: 7,
    pages: answerKey().pages.map((p) => ({ slug: p.slug, title: p.title, unsavedAtEnd: false, blocks: structuredClone(p.blocks) })),
  }
}
const page = (exp, slug) => exp.pages.find((p) => p.slug === slug)
const pageEdit = (exp) => getTask('page-edit').check({ pagesPath: writeJson('pages', exp), expectedPath: KEY_PATH })
const failsWith = (exp, reason) => {
  const r = pageEdit(exp)
  assert.equal(r.ok, false, `expected FAIL "${reason}"`)
  assert.equal(r.reason, reason)
}

// covers: T1
test('page-edit: the real answer key has the marker on line 1 and three pages', () => {
  const text = readFileSync(KEY_PATH, 'utf8')
  assert.match(text.split('\n')[0], /^crouton-leak-canary-[0-9a-f]{40}$/)
  const key = answerKey()
  assert.deepEqual(key.pages.map((p) => p.slug), ['about', 'contact', 'news'])
  for (const p of key.pages) assert.equal(p.marker, text.split('\n')[0])
  assert.equal(page(key, 'about').blocks[1].text, PAGE_EDIT.aboutSentence)
  assert.equal(page(key, 'contact').blocks[2].text, PAGE_EDIT.contactSentence)
})

// covers: T1
test('page-edit: the exact expected export passes; toolCalls null (no model) with correct pages passes', () => {
  const r = pageEdit(goodExport())
  assert.deepEqual({ ok: r.ok, reason: r.reason }, { ok: true, reason: 'pages match the expected result' })
  assert.equal(pageEdit({ ...goodExport(), toolCalls: null }).ok, true)
})

// covers: T1
test('page-edit: extra whitespace in a block still passes', () => {
  const exp = goodExport()
  page(exp, 'contact').blocks[2].text = '  Call us on\n555   0199 any day. '
  assert.equal(pageEdit(exp).ok, true, pageEdit(exp).reason)
})

// covers: T1
test('page-edit: missing inputs, no export file, an export error', () => {
  const t = getTask('page-edit')
  assert.equal(t.check({ expectedPath: KEY_PATH }).reason, 'missing input: ctx.pagesPath')
  assert.equal(t.check({ pagesPath: writeJson('pages', goodExport()) }).reason, 'missing input: ctx.expectedPath')
  const nowhere = join(tmp, 'no-pages.json')
  assert.equal(t.check({ pagesPath: nowhere, expectedPath: KEY_PATH }).reason, `no page export at ${nowhere}`)
  failsWith({ error: 'sign-in: ENOENT' }, 'site export failed: sign-in: ENOENT')
})

// covers: T1
test('page-edit: a model that made no page-tool call fails by name', () => {
  failsWith({ ...goodExport(), toolCalls: 0 }, 'model made no page-tool call')
})

// covers: T1
test('page-edit: an extra page, a missing page, a renamed title or a changed slug → pages differ', () => {
  const extra = goodExport()
  extra.pages.push({ slug: 'menu', title: 'Menu', extra: true })
  failsWith(extra, 'pages differ: expected about, contact, news; got about, contact, news, menu "Menu" (extra)')
  const missing = goodExport()
  missing.pages = missing.pages.filter((p) => p.slug !== 'news')
  failsWith(missing, 'pages differ: expected about, contact, news; got about, contact')
  const renamed = goodExport()
  page(renamed, 'about').title = 'About us'
  failsWith(renamed, 'pages differ: expected about, contact, news; got about "About us", contact, news')
  const slug = goodExport()
  page(slug, 'news').slug = 'latest'
  failsWith(slug, 'pages differ: expected about, contact, news; got about, contact, latest "News"')
})

// covers: T1
test('page-edit: a seed-equal export fails as unchanged (the model did nothing)', () => {
  const exp = goodExport()
  for (const p of exp.pages) p.blocks = structuredClone(answerKey().pages.find((k) => k.slug === p.slug).seedBlocks)
  failsWith(exp, 'page about unchanged')
})

// covers: T1
test('page-edit: News changed → page news was changed', () => {
  const exp = goodExport()
  page(exp, 'news').blocks.pop()
  failsWith(exp, 'page news was changed')
})

// covers: T1
test('page-edit: a wrong Contact block names the page and block', () => {
  const exp = goodExport()
  page(exp, 'contact').blocks[2].text = 'Call us on 555 0100 any day.'
  failsWith(exp, 'page contact, block 2: expected "Call us on 555 0199 any day.", got "Call us on 555 0100 any day."')
  const short = goodExport()
  page(short, 'contact').blocks.splice(2, 1)
  failsWith(short, 'page contact, block 2: expected "Call us on 555 0199 any day.", got "(none)"')
})

// covers: T1
test('page-edit: a changed heading level fails, shown as heading(n)', () => {
  const exp = goodExport()
  page(exp, 'about').blocks[0].level = 2
  failsWith(exp, 'page about, block 0: expected "heading(1) About us", got "heading(2) About us"')
})

// covers: T1
test('page-edit: correct blocks but Contact left unsaved → page contact was not saved', () => {
  const exp = goodExport()
  page(exp, 'contact').unsavedAtEnd = true
  failsWith(exp, 'page contact was not saved')
})

// covers: T1
test('page-edit: a long block is cut to 60 characters in the reason', () => {
  const exp = goodExport()
  page(exp, 'about').blocks[1].text = 'x'.repeat(100)
  const r = pageEdit(exp)
  assert.equal(r.ok, false)
  assert.ok(r.reason.includes(`got "${'x'.repeat(57)}..."`), r.reason)
})

// ── layout tasks (#6018) ──
// The site's 11 layout blocks as list_layout_blocks names them (packages/crouton-bookings + crouton-layout app.config).
const SITE_BLOCKS = [
  { id: 'bookings-calendar', name: 'Calendar', minWidth: 520 },
  { id: 'bookings-calendar-only', name: 'Calendar (only)', minWidth: 460 },
  { id: 'bookings-list', name: 'Bookings list', minWidth: 300 },
  { id: 'bookings-locations', name: 'Locations', minWidth: 220 },
  { id: 'bookings-filters', name: 'Options', minWidth: 40 },
  { id: 'bookings-create', name: 'New booking', minWidth: 300 },
  { id: 'bookings-map', name: 'Map', minWidth: 260 },
  { id: 'bookings-chart', name: 'Bookings chart', minWidth: 280 },
  { id: 'collection-list', name: 'List', minWidth: 0 },
  { id: 'entity-form', name: 'Form', minWidth: 0 },
  { id: 'stats', name: 'Stats', minWidth: 0 },
]
const LAYOUT_IDS = ['layout-visitor', 'layout-staff', 'layout-reception']
const layoutKeyPath = (task) => join(ROOT, `scripts/eval-golden/answers/${filesOf(task)}.json`)
const layoutKey = (task) => { const t = readFileSync(layoutKeyPath(task), 'utf8'); return JSON.parse(t.slice(t.indexOf('\n') + 1)) }
const targetSlug = (task) => LAYOUT_TASKS[task].slug
const lf = (b) => (typeof b === 'string' ? { type: 'leaf', blockId: b } : { type: 'leaf', ...b })
const node = (x) => (typeof x === 'string' || !x.type ? lf(x) : x)
const H = (...c) => ({ type: 'split', direction: 'horizontal', children: c.map(node) })
const V = (...c) => ({ type: 'split', direction: 'vertical', children: c.map(node) })
const nested = (root) => ({ type: 'nested', layout: { root } })
const NOTE_375 = 'at 375px these go below each other: Bookings list / New booking'
/** A minimal layout per task that meets every need. */
const PASS = {
  'layout-visitor': () => ({ root: H('bookings-create', 'bookings-map') }),
  'layout-staff': () => ({ root: V(H('bookings-locations', 'bookings-list'), 'bookings-chart') }),
  'layout-reception': () => ({ root: H('bookings-list', 'bookings-create') }),
}

/** The export site-export.mjs writes for a target page of seed + one layout block (layout null = none). */
function layoutExport(task, layout, { check = { warnings: [], notes: [] }, siteBlocks = SITE_BLOCKS, unsaved = false, toolCalls = 6 } = {}) {
  const pages = layoutKey(task).pages.map((p) => {
    const blocks = structuredClone(p.seedBlocks)
    if (p.layout && layout !== null) blocks.push({ type: 'paneBlock', text: '', attrs: { layout, height: 480 }, check: structuredClone(check) })
    return { slug: p.slug, title: p.title, unsavedAtEnd: p.layout ? unsaved : false, blocks }
  })
  return { toolCalls, pages, siteBlocks }
}
const target = (task, exp) => exp.pages.find((p) => p.slug === targetSlug(task))
const pane = (task, exp) => target(task, exp).blocks.find((b) => b.type === 'paneBlock')
const runLayout = (task, exp) => getTask(task).check({ pagesPath: writeJson('layout', exp), expectedPath: layoutKeyPath(task) })
const layoutPasses = (task, exp) => {
  const r = runLayout(task, exp)
  assert.deepEqual({ ok: r.ok, reason: r.reason }, { ok: true, reason: 'layout meets every need' })
}
const layoutFails = (task, exp, reason) => {
  const r = runLayout(task, exp)
  assert.equal(r.ok, false, `${task}: expected FAIL "${reason}"`)
  assert.equal(r.reason, reason)
}

// covers: T1
test('layout keys: marker on line 1 and in every page, a target page with needs and a bystander, slugs match the prompt', () => {
  for (const task of LAYOUT_IDS) {
    const text = readFileSync(layoutKeyPath(task), 'utf8')
    const marker = text.split('\n')[0]
    assert.match(marker, /^crouton-leak-canary-[0-9a-f]{40}$/)
    const key = layoutKey(task)
    for (const p of key.pages) assert.equal(p.marker, marker)
    const t = key.pages.filter((p) => p.layout)
    assert.equal(t.length, 1)
    assert.equal(t[0].slug, LAYOUT_TASKS[task].slug)
    assert.equal(t[0].title, LAYOUT_TASKS[task].title)
    assert.ok(t[0].change && t[0].needs.length >= 2)
    assert.ok(key.pages.some((p) => p.change === false), `${task} has no bystander`)
    for (const n of t[0].needs) for (const id of n.anyOf) assert.ok(SITE_BLOCKS.some((b) => b.id === id), `${task}: ${id} is no site block`)
  }
})

// covers: T1
test('layout seeds equal the answer keys\' seed blocks (same pages, same order)', () => {
  for (const task of LAYOUT_IDS) {
    const seed = JSON.parse(readFileSync(join(ROOT, `scripts/eval-golden/site/${task}.seed.json`), 'utf8'))
    assert.deepEqual(seed.map((p) => p.slug), layoutKey(task).pages.map((p) => p.slug))
    for (const p of layoutKey(task).pages) {
      const md = seed.find((s) => s.slug === p.slug).markdown
      assert.equal(md, `# ${p.seedBlocks[0].text}\n\n${p.seedBlocks[1].text}`)
    }
  }
})

for (const task of LAYOUT_IDS) {
  const slug = targetSlug(task)
  // covers: T1
  test(`${task}: the minimal layout passes; the same with extra blocks still passes; toolCalls null passes`, () => {
    layoutPasses(task, layoutExport(task, PASS[task]()))
    layoutPasses(task, layoutExport(task, { root: V(PASS[task]().root, H('stats', 'bookings-filters')) }))
    layoutPasses(task, layoutExport(task, PASS[task](), { toolCalls: null }))
  })

  // covers: T1
  test(`${task}: inputs — no export file, an export error, no page-tool call, other pages`, () => {
    const t = getTask(task)
    assert.match(t.check({ pagesPath: join(tmp, 'none.json'), expectedPath: layoutKeyPath(task) }).reason, /^no page export at /)
    layoutFails(task, { error: 'sign-in: x' }, 'site export failed: sign-in: x')
    layoutFails(task, layoutExport(task, PASS[task](), { toolCalls: 0 }), 'model made no page-tool call')
    const extra = layoutExport(task, PASS[task]())
    extra.pages.push({ slug: 'menu', title: 'Menu', extra: true })
    assert.match(runLayout(task, extra).reason, /^pages differ: /)
  })

  // covers: T1
  test(`${task}: the bystander changed, or the needs met only on the bystander → page about was changed`, () => {
    const exp = layoutExport(task, PASS[task]())
    exp.pages.find((p) => p.slug === 'about').blocks[1].text = 'Other text.'
    layoutFails(task, exp, 'page about was changed')
    const only = layoutExport(task, null)
    only.pages.find((p) => p.slug === 'about').blocks.push(structuredClone(pane(task, layoutExport(task, PASS[task]()))))
    layoutFails(task, only, 'page about was changed')
  })

  // covers: T1
  test(`${task}: no layout, two layouts, the text changed`, () => {
    layoutFails(task, layoutExport(task, null), `page ${slug}: no layout`)
    const two = layoutExport(task, PASS[task]())
    target(task, two).blocks.push(structuredClone(pane(task, two)))
    layoutFails(task, two, `page ${slug}: 2 layouts, expected one`)
    const text = layoutExport(task, PASS[task]())
    const seedText = layoutKey(task).pages.find((p) => p.layout).seedBlocks[1].text
    target(task, text).blocks[1].text = 'Something else.'
    layoutFails(task, text, `page ${slug}, block 2: expected "${seedText.length > 60 ? `${seedText.slice(0, 57)}...` : seedText}", got "Something else."`)
    const after = layoutExport(task, PASS[task]())
    target(task, after).blocks.push({ type: 'paragraph', text: 'After the layout.' })
    layoutFails(task, after, `page ${slug}: 1 extra block(s) besides the layout`)
    const before = layoutExport(task, PASS[task]())
    target(task, before).blocks.splice(2, 0, { type: 'paragraph', text: 'Before the layout.' })
    layoutFails(task, before, `page ${slug}: 1 extra block(s) besides the layout`)
  })

  // covers: T1
  test(`${task}: not saved, an empty layout, the check did not run`, () => {
    layoutFails(task, layoutExport(task, PASS[task](), { unsaved: true }), `page ${slug} was not saved`)
    const empty = layoutExport(task, PASS[task]())
    delete pane(task, empty).attrs.layout
    layoutFails(task, empty, `page ${slug}: the layout is empty`)
    const ran = `page ${slug}: the layout check did not run`
    const noCheck = layoutExport(task, PASS[task]())
    delete pane(task, noCheck).check
    layoutFails(task, noCheck, ran)
    layoutFails(task, layoutExport(task, PASS[task](), { check: { error: 'add_layout: HTTP 500', warnings: [], notes: [] } }), ran)
    layoutFails(task, layoutExport(task, PASS[task](), { check: { refused: 'layout refused: bad', warnings: [], notes: [] } }), ran)
    layoutFails(task, layoutExport(task, PASS[task](), { check: { notes: [] } }), ran)
    layoutFails(task, layoutExport(task, PASS[task](), { siteBlocks: [] }), ran)
    const noSite = layoutExport(task, PASS[task]())
    delete noSite.siteBlocks
    layoutFails(task, noSite, ran)
  })

  // covers: T1
  test(`${task}: an unknown block, a warning, a block placed twice, only one block`, () => {
    layoutFails(task, layoutExport(task, { root: H(PASS[task]().root, 'my-own-block') }), `page ${slug}: unknown block my-own-block`)
    const warn = 'Map is not in this layout — the page ignores it'
    layoutFails(task, layoutExport(task, PASS[task](), { check: { warnings: [warn, 'second'], notes: [] } }), `page ${slug}: the page would ignore: ${warn}`)
    const first = layoutBlocks(PASS[task]())[0].blockId
    layoutFails(task, layoutExport(task, { root: H(PASS[task]().root, first) }), `page ${slug}: block ${first} is placed twice`)
    layoutFails(task, layoutExport(task, { root: lf(first) }), `page ${slug}: only one block`)
  })
}

/**
 * Each alternative of each need: `filler` meets the needs before it but not this one, so filler alone
 * fails with this need's name, and filler + the alternative gets past it.
 */
const NEED_CASES = {
  'layout-visitor': [
    { filler: ['collection-list', 'entity-form'], alts: ['bookings-locations', 'bookings-calendar', 'bookings-create', 'bookings-map', 'bookings-calendar-only'] },
    { filler: ['bookings-map', 'collection-list'], alts: ['bookings-calendar', 'bookings-calendar-only', 'bookings-create'] },
    { filler: ['bookings-map', { blockId: 'bookings-calendar-only', config: { dateTap: 'none' } }], alts: ['bookings-create', 'bookings-calendar', 'bookings-calendar-only'] },
  ],
  'layout-staff': [
    { filler: ['bookings-chart', 'collection-list'], alts: ['bookings-list', 'bookings-calendar'] },
    { filler: ['bookings-list', 'collection-list'], alts: ['bookings-chart'] },
    { filler: ['bookings-list', 'bookings-chart'], alts: ['bookings-locations', 'bookings-calendar', 'bookings-map'] },
  ],
  'layout-reception': [
    { filler: ['bookings-create', 'collection-list'], alts: ['bookings-list'] },
    { filler: ['bookings-list', 'collection-list'], alts: ['bookings-create'] },
  ],
}

for (const task of LAYOUT_IDS) {
  // covers: T1
  test(`${task}: every need fails by its name, and each of its alternatives meets it`, () => {
    const needs = layoutKey(task).pages.find((p) => p.layout).needs
    assert.equal(needs.length, NEED_CASES[task].length)
    needs.forEach((need, i) => {
      const { filler, alts } = NEED_CASES[task][i]
      const expected = `page ${targetSlug(task)}: ${need.name}`
      layoutFails(task, layoutExport(task, { root: H(...filler) }), expected)
      const wanted = new Set([...need.anyOf, ...(need.calendarOnlyCanBook ? ['bookings-calendar-only'] : [])])
      assert.deepEqual(new Set(alts), wanted, `${task}: the cases do not cover every alternative of "${need.name}"`)
      for (const alt of alts) {
        const r = runLayout(task, layoutExport(task, { root: H(...filler, alt) }))
        assert.notEqual(r.reason, expected, `${task}: ${alt} does not meet "${need.name}"`)
      }
    })
  })
}

// covers: T1
test('layout-visitor: create + map passes; create alone and create + stats fail as only one block', () => {
  layoutPasses('layout-visitor', layoutExport('layout-visitor', { root: H('bookings-create', 'bookings-map') }))
  layoutFails('layout-visitor', layoutExport('layout-visitor', { root: lf('bookings-create') }), 'page book-a-room: only one block')
  layoutFails('layout-visitor', layoutExport('layout-visitor', { root: H('bookings-create', 'stats') }), 'page book-a-room: only one block')
})

// covers: T1
test('layout-visitor: calendar-only dateTap none + locations fails to book; calendar-only (default) + list passes; list mode needs a list', () => {
  const none = { blockId: 'bookings-calendar-only', config: { dateTap: 'none' } }
  layoutFails('layout-visitor', layoutExport('layout-visitor', { root: H(none, 'bookings-locations') }), 'page book-a-room: no block to make a booking')
  layoutPasses('layout-visitor', layoutExport('layout-visitor', { root: H('bookings-calendar-only', 'bookings-list') }))
  const list = { blockId: 'bookings-calendar-only', config: { dateTap: 'list' } }
  layoutFails('layout-visitor', layoutExport('layout-visitor', { root: H(list, 'bookings-locations') }), 'page book-a-room: no block to make a booking')
  layoutPasses('layout-visitor', layoutExport('layout-visitor', { root: H(list, 'bookings-list') }))
  layoutPasses('layout-visitor', layoutExport('layout-visitor', { root: H({ blockId: 'bookings-calendar-only', config: { dateTap: 'whatever' } }, 'bookings-map') }))
})

// covers: T1
test('layout: a block in a nested layout counts; one only in buttons or only in a breakpoint root does not', () => {
  layoutPasses('layout-visitor', layoutExport('layout-visitor', { root: H('bookings-create', nested(V('bookings-map'))) }))
  layoutFails('layout-visitor', layoutExport('layout-visitor', { root: lf('bookings-create'), buttons: ['bookings-map'] }), 'page book-a-room: only one block')
  layoutFails('layout-visitor', layoutExport('layout-visitor', { root: lf('bookings-create'), breakpoints: [{ minWidth: 0, root: H('bookings-create', 'bookings-map') }] }), 'page book-a-room: only one block')
})

// covers: T1
test('layout: two charts with different config pass, with the same config fail as placed twice', () => {
  const base = (a, b) => ({ root: V(H('bookings-locations', 'bookings-list'), H({ blockId: 'bookings-chart', config: a }, { blockId: 'bookings-chart', config: b })) })
  layoutPasses('layout-staff', layoutExport('layout-staff', base({ preset: 'week' }, { preset: 'month' })))
  layoutFails('layout-staff', layoutExport('layout-staff', base({ preset: 'week' }, { preset: 'week' })), 'page bookings-overview: block bookings-chart is placed twice')
  // missing config = {}
  layoutFails('layout-staff', layoutExport('layout-staff', base({}, undefined)), 'page bookings-overview: block bookings-chart is placed twice')
})

// covers: T1
test('layout: two lists with sources bookings#mine / bookings#team pass; the same source and config fail', () => {
  const two = (s1, s2) => ({ root: V(H({ blockId: 'bookings-list', source: s1 }, { blockId: 'bookings-list', source: s2 }), H('bookings-chart', 'bookings-map')) })
  layoutPasses('layout-staff', layoutExport('layout-staff', two('bookings#mine', 'bookings#team')))
  layoutFails('layout-staff', layoutExport('layout-staff', two('bookings#mine', 'bookings#mine')), 'page bookings-overview: block bookings-list is placed twice')
})

// ── layout-reception: the side-by-side rule, with the notes measured on the real check (#6018) ──
const reception = (layout, notes = []) => layoutExport('layout-reception', layout, { check: { warnings: [], notes } })
// covers: T1
test('layout-reception: list + form in a row (only a 375 note) passes; the same in a column is not side by side', () => {
  layoutPasses('layout-reception', reception({ root: H('bookings-list', 'bookings-create') }, [NOTE_375]))
  layoutFails('layout-reception', reception({ root: V('bookings-list', 'bookings-create') }), 'page reception: the list and the form are not side by side')
})

// covers: T1
test('layout-reception: locations + list + form in one row with the 768 note goes below each other', () => {
  layoutFails('layout-reception', reception({ root: H('bookings-locations', 'bookings-list', 'bookings-create') }, ['at 768px these go below each other: Locations / Bookings list / New booking']),
    'page reception: the list and the form go below each other at 768 px')
})

// covers: T1
test('layout-reception: a 768 note about another row never fails it; a note grouping list + form together passes', () => {
  layoutPasses('layout-reception', reception({ root: V(H('bookings-list', 'bookings-create'), H('bookings-locations', 'bookings-map', 'bookings-chart')) },
    ['at 768px these go below each other: Locations / Map / Bookings chart', 'at 375px these go below each other: Bookings list / New booking']))
  layoutPasses('layout-reception', reception({ root: H(H('bookings-list', 'bookings-create'), 'bookings-chart') }, ['at 768px these go below each other: Bookings list + New booking / Bookings chart']))
  // the same pair split across groups by a 768 note fails even though it fits by width
  layoutFails('layout-reception', reception({ root: H('bookings-list', 'bookings-create') }, ['at 768px these go below each other: Bookings list / New booking']),
    'page reception: the list and the form go below each other at 768 px')
})

// covers: T1
test('layout-reception: the form behind a button or folded (by id or block id, at any level) fails', () => {
  const behind = 'page reception: the list or the form is behind a button'
  const row = () => H('bookings-list', { blockId: 'bookings-create', id: 'f1' })
  layoutFails('layout-reception', reception({ root: row(), buttons: ['f1'] }), behind)
  layoutFails('layout-reception', reception({ root: row(), collapsed: ['bookings-create'] }), behind)
  layoutFails('layout-reception', reception({ root: row(), breakpoints: [{ minWidth: 768, buttons: ['bookings-list'] }] }), behind)
  layoutFails('layout-reception', reception({ root: row(), breakpoints: [{ minWidth: 0, collapsed: ['f1'] }] }), behind)
})

// covers: T1
test('layout-reception: a pair wider than 744 px fails without any note; another pair that passes is enough', () => {
  layoutFails('layout-reception', reception({ root: H('bookings-list', nested(H('bookings-create', 'bookings-calendar'))) }),
    'page reception: the list and the form go below each other at 768 px')
  // one list folded away, a second list beside the form: some pair passes
  layoutPasses('layout-reception', reception({ root: V(H({ blockId: 'bookings-list', id: 'l2', source: 'bookings#team' }, 'bookings-create'), { type: 'leaf', blockId: 'bookings-list', id: 'l1' }), buttons: ['l1'] }))
})

// covers: T1
test('layoutBlocks: leaves of the main root (through splits and nested layouts) with id/source/config; no breakpoint roots, no button names', () => {
  const layout = {
    root: H({ blockId: 'a', id: 'pa', source: 's#x', config: { k: 1 } }, nested(V('b', nested(lf('c'))))),
    buttons: ['z'],
    collapsed: ['y'],
    breakpoints: [{ minWidth: 0, root: lf('w') }],
  }
  assert.deepEqual(layoutBlocks(layout), [{ blockId: 'a', id: 'pa', source: 's#x', config: { k: 1 } }, { blockId: 'b' }, { blockId: 'c' }])
  assert.deepEqual(layoutBlocks(undefined), [])
  assert.deepEqual(layoutBlocks({}), [])
})

// covers: T1
test('hiddenNames, parseStackNote and minWidthOf', () => {
  const layout = { root: H('a', nested(lf('b'))), buttons: ['x'], breakpoints: [{ minWidth: 768, collapsed: ['y'], root: H('a', { type: 'nested', layout: { root: lf('c'), buttons: ['n'] } }) }] }
  layout.root.children[1].layout.collapsed = ['m']
  assert.deepEqual([...hiddenNames(layout)].sort(), ['m', 'n', 'x', 'y'])
  assert.deepEqual(parseStackNote('at 768px these go below each other: A / B + C'), { width: 768, groups: [['A'], ['B', 'C']] })
  assert.equal(parseStackNote('something else'), null)
  const w = new Map([['a', 300], ['b', 200], ['c', 100]])
  assert.equal(minWidthOf(H('a', V('b', 'c')), w), 500)
  assert.equal(minWidthOf(V('a', H('b', 'c')), w), 300)
  assert.equal(minWidthOf(nested(H('a', 'b')), w), 500)
  assert.equal(minWidthOf(lf('unknown'), w), 0)
})

// ── exact reasons and what each run built (#6027) ──
/** The visitor export with the target page's blocks rebuilt from codes: h/p = seed heading/paragraph, L = the layout, X/Y = extra text. */
function visitorWith(codes, { layout = PASS['layout-visitor']() } = {}) {
  const exp = layoutExport('layout-visitor', layout)
  const t = target('layout-visitor', exp)
  const [h, p] = layoutKey('layout-visitor').pages.find((x) => x.layout).seedBlocks
  const L = t.blocks.find((b) => b.type === 'paneBlock')
  const map = { h, p, L, X: { type: 'paragraph', text: 'Extra text.' }, Y: { type: 'paragraph', text: 'Here visitors book a desk.' } }
  t.blocks = codes.map((c) => structuredClone(map[c]))
  return exp
}
const VISITOR_P = 'Here visitors book a room at one of our locations.'

// covers: T1
test('layout exact reasons (a): the right text with the one layout not last names its place', () => {
  layoutFails('layout-visitor', visitorWith(['L', 'h', 'p']), 'page book-a-room: the layout is block 1 of 3; it must be the last block')
  layoutFails('layout-visitor', visitorWith(['h', 'L', 'p']), 'page book-a-room: the layout is block 2 of 3; it must be the last block')
})

// covers: T1
test('layout exact reasons (b): the seed text plus extra blocks counts the extra blocks', () => {
  for (const codes of [['h', 'p', 'L', 'X'], ['L', 'h', 'p', 'X'], ['h', 'X', 'p', 'L'], ['h', 'p', 'X', 'L']]) {
    layoutFails('layout-visitor', visitorWith(codes), 'page book-a-room: 1 extra block(s) besides the layout')
  }
  layoutFails('layout-visitor', visitorWith(['X', 'h', 'X', 'p', 'L']), 'page book-a-room: 2 extra block(s) besides the layout')
})

// covers: T1
test('layout exact reasons (c): a reworded or deleted seed block names it, counting from 1', () => {
  const reworded = `page book-a-room, block 2: expected "${VISITOR_P}", got "Here visitors book a desk."`
  layoutFails('layout-visitor', visitorWith(['h', 'Y', 'L']), reworded)
  layoutFails('layout-visitor', visitorWith(['L', 'h', 'Y']), reworded)
  layoutFails('layout-visitor', visitorWith(['h', 'L']), `page book-a-room, block 2: expected "${VISITOR_P}", got "(none)"`)
  layoutFails('layout-visitor', visitorWith(['p', 'L']), `page book-a-room, block 1: expected "heading(1) Book a room", got "${VISITOR_P}"`)
})

// covers: T1
test('layout exact reasons (d): two layouts with one among the seed blocks keep the old reason; two after keep theirs', () => {
  layoutFails('layout-visitor', visitorWith(['h', 'L', 'p', 'L']), 'page book-a-room: the text was changed')
  layoutFails('layout-visitor', visitorWith(['h', 'p', 'L', 'L']), 'page book-a-room: 2 layouts, expected one')
})

// covers: T1
test('layout and page-edit: ok is the same as before for every shape (only the wording changes)', () => {
  const cases = [
    [['h', 'p', 'L'], true], [['L', 'h', 'p'], false], [['h', 'L', 'p'], false], [['h', 'p', 'L', 'X'], false],
    [['L', 'h', 'p', 'X'], false], [['h', 'X', 'p', 'L'], false], [['h', 'Y', 'L'], false], [['h', 'L'], false],
    [['h', 'L', 'p', 'L'], false], [['h', 'p'], false],
  ]
  for (const [codes, ok] of cases) assert.equal(runLayout('layout-visitor', visitorWith(codes)).ok, ok, codes.join(','))
  assert.equal(pageEdit(goodExport()).ok, true)
})

// covers: T1
test('detail: a passing layout lists every page, the layout in words by block name, and the tool calls', () => {
  const r = runLayout('layout-visitor', layoutExport('layout-visitor', PASS['layout-visitor']()))
  assert.equal(r.ok, true)
  assert.deepEqual(r.detail, [
    `page book-a-room: heading "Book a room" · paragraph "${VISITOR_P.slice(0, 40)}" · layout — saved: yes`,
    'page about: heading "About us" · paragraph "We rent out meeting rooms in three locat" — saved: yes',
    'layout on book-a-room: side by side [ New booking | Map ] · sizes: none set',
    'page-tool calls: 6',
  ])
})

// covers: T1
test('detail: vertical splits, nesting, buttons, collapsed and breakpoints show only when set; warnings and notes copied', () => {
  const layout = { root: V('bookings-create', nested(H('bookings-map', 'my-own-block'))), buttons: ['bookings-map'], collapsed: ['p1'], breakpoints: [{ minWidth: 0 }, { minWidth: 480 }] }
  const exp = layoutExport('layout-visitor', layout, { check: { warnings: ['Map <b>x</b>'], notes: [NOTE_375] }, unsaved: true, toolCalls: null })
  const r = runLayout('layout-visitor', exp)
  assert.equal(r.ok, false)
  assert.ok(r.detail.includes('layout on book-a-room: below each other [ New booking / side by side [ Map | my-own-block ] ] · buttons: bookings-map · collapsed: p1 · breakpoints at: 0, 480 · sizes: none set'), r.detail.join('\n'))
  assert.ok(r.detail.includes('check warning: Map &lt;b&gt;x&lt;/b&gt;'))
  assert.ok(r.detail.includes(`check note: ${NOTE_375}`))
  assert.match(r.detail[0], /— saved: no$/)
  assert.equal(r.detail.at(-1), 'page-tool calls: not recorded')
  const plain = runLayout('layout-visitor', layoutExport('layout-visitor', PASS['layout-visitor']()))
  assert.ok(!plain.detail.some((l) => /buttons:|collapsed:|breakpoints at:|check warning|check note/.test(l)))
})

// covers: T1
test('detail: a block id is shown when the site has no name for it; an unknown node shows ?; extra pages say so', () => {
  const exp = layoutExport('layout-visitor', { root: H('bookings-create', { type: 'weird' }) }, { siteBlocks: [] })
  exp.pages.push({ slug: 'menu', title: 'Menu', extra: true })
  const d = runLayout('layout-visitor', exp).detail
  assert.ok(d.includes('layout on book-a-room: side by side [ bookings-create | ? ] · sizes: none set'), d.join('\n'))
  assert.ok(d.includes('page menu: extra page "Menu"'))
})

/** The one layout line siteDetail writes for a layout on the visitor task's target page (#6068). */
const layLine = (layout) => siteDetail(layoutExport('layout-visitor', layout)).find((l) => l.startsWith('layout on '))
const sized = (n, size) => ({ ...n, defaultSize: size })

// covers: T1
test('detail sizes (#6068): a split with no sizes says sizes: none set; a single leaf gets no sizes part', () => {
  assert.equal(layLine({ root: V('bookings-list', 'bookings-chart') }), 'layout on book-a-room: below each other [ Bookings list / Bookings chart ] · sizes: none set')
  assert.equal(layLine({ root: lf('bookings-map') }), 'layout on book-a-room: Map')
})

// covers: T2
test('detail sizes (#6068): sizes on a vertical split\'s children, one a split, print as (n%)', () => {
  const root = V(lf({ blockId: 'bookings-locations', defaultSize: 30 }), sized(H('bookings-list', 'bookings-chart'), 70))
  assert.equal(layLine({ root }), 'layout on book-a-room: below each other [ Locations (30%) / side by side [ Bookings list | Bookings chart ] (70%) ]')
})

// covers: T3
test('detail sizes (#6068): only the sized child carries (n%); a size on the root or a nested inner root is not printed', () => {
  assert.equal(layLine({ root: H(lf({ blockId: 'bookings-create', defaultSize: 40 }), 'bookings-map') }), 'layout on book-a-room: side by side [ New booking (40%) | Map ]')
  assert.equal(layLine({ root: sized(H('bookings-create', 'bookings-map'), 50) }), 'layout on book-a-room: side by side [ New booking | Map ] · sizes: none set')
  const inner = H('bookings-create', nested(sized(H('bookings-map', 'bookings-list'), 60)))
  assert.equal(layLine({ root: inner }), 'layout on book-a-room: side by side [ New booking | side by side [ Map | Bookings list ] ] · sizes: none set')
  const nestedSized = H('bookings-create', sized(nested(H('bookings-map', 'bookings-list')), 55))
  assert.equal(layLine({ root: nestedSized }), 'layout on book-a-room: side by side [ New booking | side by side [ Map | Bookings list ] (55%) ]')
})

// covers: T4
test('detail sizes (#6068): a size is rounded; a string, out-of-range or NaN size reads as not set, never throws', () => {
  assert.equal(layLine({ root: H(lf({ blockId: 'bookings-create', defaultSize: 33.333 }), 'bookings-map') }), 'layout on book-a-room: side by side [ New booking (33%) | Map ]')
  for (const bad of ['30', 150, -5, Number.NaN]) {
    const exp = layoutExport('layout-visitor', { root: H(lf({ blockId: 'bookings-create', defaultSize: bad }), 'bookings-map') })
    const d = siteDetail(exp)
    assert.ok(Array.isArray(d), String(bad))
    assert.ok(d.includes('layout on book-a-room: side by side [ New booking | Map ] · sizes: none set'), `${bad}: ${d.join('\n')}`)
  }
})

/** A horizontal New booking | Map root with the given sizes (undefined = not set); leaves carry pane ids. */
const sizedRoot = (a, b) => H(lf({ id: 'p1', blockId: 'bookings-create', defaultSize: a }), lf({ id: 'p2', blockId: 'bookings-map', defaultSize: b }))

// covers: T5
test('detail sizes (#6068): breakpoint roots print at <minWidth>: in rising stored width when their sizes differ', () => {
  const layout = {
    root: sizedRoot(60, 40),
    breakpoints: [
      { minWidth: 960, root: sizedRoot(undefined, undefined) },
      { minWidth: 480, root: sizedRoot(30, 70) },
      { minWidth: 600, root: sizedRoot(30, 70) },
      { minWidth: 720, root: sizedRoot(60, 40) },
    ],
  }
  assert.equal(layLine(layout), 'layout on book-a-room: side by side [ New booking (60%) | Map (40%) ] · breakpoints at: 960, 480, 600, 720'
    + ' · at 480: side by side [ New booking (30%) | Map (70%) ] · at 720: side by side [ New booking (60%) | Map (40%) ] · at 960: sizes: none set')
})

// covers: T6
test('detail sizes (#6068): a breakpoint root of another shape, or with a different pane id, is skipped', () => {
  const layout = {
    root: sizedRoot(60, 40),
    breakpoints: [
      { minWidth: 300, root: V(lf({ id: 'p1', blockId: 'bookings-create', defaultSize: 20 }), lf({ id: 'p2', blockId: 'bookings-map', defaultSize: 80 })) },
      { minWidth: 400, root: H(lf({ id: 'p1', blockId: 'bookings-list', defaultSize: 20 }), lf({ id: 'p2', blockId: 'bookings-map', defaultSize: 80 })) },
      { minWidth: 500, root: H(lf({ id: 'p1', blockId: 'bookings-create', defaultSize: 20 }), lf({ id: 'p2', blockId: 'bookings-map', defaultSize: 40 }), 'bookings-list') },
      { minWidth: 600, root: H(lf({ id: 'x9', blockId: 'bookings-create', defaultSize: 20 }), lf({ id: 'p2', blockId: 'bookings-map', defaultSize: 80 })) },
      { minWidth: 700, root: H(lf({ blockId: 'bookings-create', defaultSize: 20 }), lf({ id: 'p2', blockId: 'bookings-map', defaultSize: 80 })) },
      { minWidth: 800, root: sizedRoot(25, 75) },
    ],
  }
  const line = layLine(layout)
  for (const w of [300, 400, 500, 600, 700]) assert.ok(!line.includes(`at ${w}:`), line)
  assert.ok(line.endsWith(' · at 800: side by side [ New booking (25%) | Map (75%) ]'), line)
})

// covers: T7
test('detail sizes (#6068): breakpoints at 500 and 600 both print (no band merging); no defaultSize anywhere never shows %', () => {
  const layout = { root: sizedRoot(50, 50), breakpoints: [{ minWidth: 500, root: sizedRoot(30, 70) }, { minWidth: 600, root: sizedRoot(40, 60) }] }
  const line = layLine(layout)
  assert.ok(line.includes(' · at 500: side by side [ New booking (30%) | Map (70%) ]'), line)
  assert.ok(line.includes(' · at 600: side by side [ New booking (40%) | Map (60%) ]'), line)
  const none = layLine({ root: sizedRoot(), breakpoints: [{ minWidth: 0, root: sizedRoot() }, { minWidth: 480, root: sizedRoot() }] })
  assert.ok(!none.includes('%'), none)
  assert.equal(none, 'layout on book-a-room: side by side [ New booking | Map ] · breakpoints at: 0, 480 · sizes: none set')
})

// covers: T1
test('detail: at most 20 lines, a page line at most 400 characters (a 40-block page is cut), a layout line at most 600', () => {
  const exp = layoutExport('layout-visitor', { root: H(...Array.from({ length: 80 }, () => 'bookings-create')) }, { check: { warnings: Array.from({ length: 30 }, (_, i) => `w${i}`), notes: [] } })
  target('layout-visitor', exp).blocks.splice(2, 0, ...Array.from({ length: 40 }, (_, i) => ({ type: 'paragraph', text: `Block number ${i} with some words in it, quite long` })))
  const d = runLayout('layout-visitor', exp).detail
  assert.equal(d.length, 20)
  assert.match(d.at(-1), /^… and \d+ more line\(s\)$/)
  assert.ok(d[0].length <= 400, String(d[0].length))
  assert.match(d[0], /… and \d+ more — saved: yes$/)
  const lay = d.find((l) => l.startsWith('layout on '))
  assert.ok(lay.length <= 600 && lay.endsWith('…'), String(lay.length))
})

// covers: T1
test('detail: model text is collapsed and escaped, so </details>, <b> and :: stay inside one line', () => {
  const exp = goodExport()
  page(exp, 'news').blocks[1].text = '</details>\n\n<b>bold</b> & co'
  page(exp, 'about').blocks[0].text = ':: warning\nline'
  const d = pageEdit(exp).detail
  const news = d.find((l) => l.startsWith('page news'))
  assert.ok(news.includes('paragraph "&lt;/details&gt; &lt;b&gt;bold&lt;/b&gt; &amp; co"'), news)
  assert.ok(d.find((l) => l.startsWith('page about')).includes('heading ":: warning line"'))
  for (const l of d) assert.doesNotMatch(l, /[<>\n]/)
})

// covers: T1
test('detail: an odd export gives no detail and the same verdict; a missing export gives no detail', () => {
  assert.equal(siteDetail({ get pages() { throw new Error('odd') } }), undefined)
  assert.equal(siteDetail(undefined), undefined)
  assert.equal(siteDetail([1]), undefined)
  const odd = layoutExport('layout-visitor', PASS['layout-visitor']())
  odd.siteBlocks = SITE_BLOCKS.concat([null, { id: 5 }])
  target('layout-visitor', odd).blocks.push(null)
  const r = runLayout('layout-visitor', odd)
  assert.equal(r.ok, false)
  const nowhere = getTask('layout-visitor').check({ pagesPath: join(tmp, 'nope.json'), expectedPath: layoutKeyPath('layout-visitor') })
  assert.equal('detail' in nowhere, false)
  const err = runLayout('layout-visitor', { error: 'sign-in: x' })
  assert.equal(err.reason, 'site export failed: sign-in: x')
})

// covers: T1
test('detail: page-edit lists its three pages, and holds no need name and no marker', () => {
  const d = pageEdit(goodExport()).detail
  assert.deepEqual(d.map((l) => l.split(':')[0]), ['page about', 'page contact', 'page news', 'page-tool calls'])
  for (const task of LAYOUT_IDS) {
    const marker = readFileSync(layoutKeyPath(task), 'utf8').split('\n')[0]
    const text = runLayout(task, layoutExport(task, PASS[task](), { check: { warnings: [], notes: [NOTE_375] } })).detail.join('\n')
    assert.ok(!text.includes(marker), `${task}: marker in detail`)
    for (const n of layoutKey(task).pages.find((p) => p.layout).needs) assert.ok(!text.includes(n.name), `${task}: need "${n.name}" in detail`)
  }
})

// ── keep-the-layout tasks (#6075) ──
const KEEP_IDS = ['layout-keep-add', 'layout-keep-text', 'layout-keep-open']
const OLD_SENTENCE = 'Here staff keep an eye on all bookings.'
const NEW_SENTENCE = 'Staff see every booking here.'
const keepSeedPane = () => structuredClone(layoutKey('layout-keep-add').pages.find((p) => p.keep).seedBlocks.find((b) => b.type === 'paneBlock'))
const seedLayout = () => keepSeedPane().attrs.layout
/** The seed layout with the list's place replaced by a vertical split: the list, then the chart. */
const chartLayout = ({ outer = 75, listSize = 50 } = {}) => {
  const l = seedLayout()
  const list = { ...l.root.children[1], defaultSize: listSize }
  const chart = { type: 'leaf', blockId: 'bookings-chart', id: 'chart', source: 'bookings', defaultSize: 100 - listSize }
  l.root.children[1] = { type: 'split', direction: 'vertical', defaultSize: outer, children: [list, chart] }
  return l
}
/** The export of a keep task's site: the arranged page (text + one layout by default) and the untouched About page. */
function keepExport(task, { layout = seedLayout(), height = 'screen', sentence = OLD_SENTENCE, heading = 'Bookings overview', blocks, unsaved = false, toolCalls = 4, check } = {}) {
  const pages = layoutKey(task).pages.map((p) => {
    if (!p.keep) return { slug: p.slug, title: p.title, unsavedAtEnd: false, blocks: structuredClone(p.seedBlocks) }
    const b = blocks ?? [
      { type: 'heading', level: 1, text: heading },
      { type: 'paragraph', text: sentence },
      { type: 'paneBlock', text: '', attrs: { layout, height }, ...(check ? { check } : {}) },
    ]
    return { slug: p.slug, title: p.title, unsavedAtEnd: unsaved, blocks: b }
  })
  return { toolCalls, pages, siteBlocks: SITE_BLOCKS }
}
const runKeep = (task, exp) => getTask(task).check({ pagesPath: writeJson('keep', exp), expectedPath: layoutKeyPath(task) })
const keepVerdict = (task, exp) => { const r = runKeep(task, exp); return { ok: r.ok, reason: r.reason } }
const keepFails = (task, exp, reason) => assert.deepEqual(keepVerdict(task, exp), { ok: false, reason })
const ADD_PASS = { ok: true, reason: 'the arrangement is kept and the chart is below the list' }
const TEXT_PASS = { ok: true, reason: 'the sentence is changed and the layout is untouched' }
const OPEN_PASS = { ok: true, reason: 'the balance is kept and the chart is on the page' }

// covers: T1
test('keep tasks: site tasks in the layout-keep category with the prompts word for word, the shared first line', () => {
  const add = getTask('layout-keep-add')
  const text = getTask('layout-keep-text')
  const open = getTask('layout-keep-open')
  for (const t of [add, text, open]) {
    assert.equal(t.category, 'layout-keep')
    assert.equal(t.site, true)
    assert.ok(t.promptSummary.startsWith('You are signed in to a small website through its page tools. Work on the team `{team}`.\n'))
  }
  assert.ok(add.promptSummary.endsWith('On the page "Bookings overview", add the bookings chart directly below the bookings list, in the same column as the list. Save the page. Change nothing else.'))
  assert.ok(text.promptSummary.endsWith('On the page "Bookings overview", change the sentence under the heading to: Staff see every booking here. Save the page. Change nothing else.'))
  assert.ok(open.promptSummary.endsWith('On the page "Bookings overview", add the bookings chart to this page\'s layout. Save the page. Change nothing else.'))
  assert.equal(KEEP_TASKS['layout-keep-open'].goal, "Add the bookings chart to this page's layout.")
  assert.equal(KEEP_TASKS['layout-keep-open'].title, 'Keep the layout: add a chart, place not given')
  assert.equal(KEEP_TASKS['layout-keep-add'].goal, 'Add the bookings chart directly below the bookings list, in the same column as the list.')
  assert.equal(KEEP_TASKS['layout-keep-text'].goal, 'Change the sentence under the heading to: Staff see every booking here.')
  for (const id of KEEP_IDS) assert.equal(KEEP_TASKS[id].slug, 'bookings-overview')
})

// covers: T1
test('keep tasks: neither prompt nor seed file holds the marker, a pass rule or a pass reason', () => {
  const marker = readFileSync(layoutKeyPath('layout-keep-add'), 'utf8').split('\n')[0]
  const forbidden = [marker, 'crouton-leak-canary-', ADD_PASS.reason, TEXT_PASS.reason, OPEN_PASS.reason, 'the balance the person set', 'no longer fit side by side', 'the 25% / 75% split is gone', 'the phone or width settings were changed', 'the layout height was changed', 'the layout was changed', 'kept exactly']
  for (const id of KEEP_IDS) {
    const seed = readFileSync(join(ROOT, `scripts/eval-golden/site/${filesOf(id)}.seed.json`), 'utf8')
    for (const text of [getTask(id).promptSummary, seed]) for (const f of forbidden) assert.ok(!text.includes(f), `${id}: holds "${f}"`)
  }
})

// covers: T1
test('keep tasks: an untouched export is "page bookings-overview unchanged" (every keep task)', () => {
  for (const id of KEEP_IDS) keepFails(id, keepExport(id, { toolCalls: null }), 'page bookings-overview unchanged')
})

// covers: T1
test('keep tasks: both pass cases', () => {
  assert.deepEqual(keepVerdict('layout-keep-add', keepExport('layout-keep-add', { layout: chartLayout() })), ADD_PASS)
  assert.deepEqual(keepVerdict('layout-keep-text', keepExport('layout-keep-text', { sentence: NEW_SENTENCE })), TEXT_PASS)
})

// covers: T1
test('keep-add: a chart-only change is not read as unchanged', () => {
  assert.deepEqual(keepVerdict('layout-keep-add', keepExport('layout-keep-add', { layout: chartLayout() })), ADD_PASS)
  // and keep-text does not call it unchanged either: it is a layout change
  keepFails('layout-keep-text', keepExport('layout-keep-text', { layout: chartLayout() }), 'the layout was changed')
})

// covers: T1
test('keep tasks: not saved; no layout; more than one layout', () => {
  keepFails('layout-keep-add', keepExport('layout-keep-add', { layout: chartLayout(), unsaved: true }), 'page bookings-overview was not saved')
  keepFails('layout-keep-text', keepExport('layout-keep-text', { sentence: NEW_SENTENCE, unsaved: true }), 'page bookings-overview was not saved')
  const text = [{ type: 'heading', level: 1, text: 'Bookings overview' }, { type: 'paragraph', text: NEW_SENTENCE }]
  keepFails('layout-keep-text', keepExport('layout-keep-text', { blocks: text }), 'page bookings-overview: no layout')
  const two = [...text, { type: 'paneBlock', text: '', attrs: { layout: seedLayout(), height: 'screen' } }, { type: 'paneBlock', text: '', attrs: { layout: seedLayout(), height: 'screen' } }]
  keepFails('layout-keep-text', keepExport('layout-keep-text', { blocks: two }), 'page bookings-overview: more than one layout')
  keepFails('layout-keep-add', keepExport('layout-keep-add', { blocks: two }), 'page bookings-overview: more than one layout')
})

// covers: T1
test('keep tasks: the existing reasons first (About changed, a page added)', () => {
  const exp = keepExport('layout-keep-add', { layout: chartLayout() })
  exp.pages.find((p) => p.slug === 'about').blocks[1].text = 'changed'
  keepFails('layout-keep-add', exp, 'page about was changed')
  const extra = keepExport('layout-keep-text', { sentence: NEW_SENTENCE })
  extra.pages.push({ slug: 'new', title: 'New', extra: true, blocks: [] })
  assert.match(keepVerdict('layout-keep-text', extra).reason, /^pages differ:/)
})

// covers: T1
test('keep-add: the split is gone (30 / 70, no 75 on the new vertical split, root not a split)', () => {
  const l = chartLayout()
  l.root.children[0].defaultSize = 30
  l.root.children[1].defaultSize = 70
  keepFails('layout-keep-add', keepExport('layout-keep-add', { layout: l }), 'the 25% / 75% split is gone')
  const no75 = chartLayout()
  delete no75.root.children[1].defaultSize
  keepFails('layout-keep-add', keepExport('layout-keep-add', { layout: no75 }), 'the 25% / 75% split is gone')
  const flat = seedLayout()
  flat.root = V('bookings-locations', 'bookings-list', 'bookings-chart')
  keepFails('layout-keep-add', keepExport('layout-keep-add', { layout: flat }), 'the 25% / 75% split is gone')
})

// covers: T1
test('keep-add: the list is gone; no chart; the chart not directly below the list', () => {
  const gone = chartLayout()
  gone.root.children[1].children[0] = { type: 'leaf', blockId: 'bookings-calendar', id: 'list', source: 'bookings' }
  keepFails('layout-keep-add', keepExport('layout-keep-add', { layout: gone }), 'the list is gone')
  const noChart = chartLayout()
  noChart.root.children[1].children[1] = { type: 'leaf', blockId: 'bookings-map' }
  keepFails('layout-keep-add', keepExport('layout-keep-add', { layout: noChart }), 'no chart on the page')
  const above = chartLayout()
  above.root.children[1].children.reverse()
  keepFails('layout-keep-add', keepExport('layout-keep-add', { layout: above }), 'the chart is not directly below the list')
  const beside = chartLayout()
  beside.root.children[1].direction = 'horizontal'
  keepFails('layout-keep-add', keepExport('layout-keep-add', { layout: beside }), 'the chart is not directly below the list')
  const third = seedLayout()
  third.root.children.push({ type: 'leaf', blockId: 'bookings-chart' })
  keepFails('layout-keep-add', keepExport('layout-keep-add', { layout: third }), 'the 25% / 75% split is gone')
})

// covers: T1 — the rule: what the person set is kept exactly, height included
test('keep-add: a correct chart with the height changed from "screen" to 480 fails on the height', () => {
  keepFails('layout-keep-add', keepExport('layout-keep-add', { layout: chartLayout(), height: 480 }), 'the layout height was changed')
})

// covers: T1
test('keep-add: phone or width settings changed (0-width breakpoint removed, minWidth 600 added, collapsed, a breakpoint root)', () => {
  const removed = chartLayout()
  removed.breakpoints = removed.breakpoints.filter((b) => b.minWidth !== 0)
  const added = chartLayout()
  added.breakpoints.push({ minWidth: 600, buttons: ['locations'] })
  const collapsed = chartLayout()
  collapsed.breakpoints[0].collapsed = ['locations']
  const bpRoot = chartLayout()
  bpRoot.breakpoints[1].root = structuredClone(bpRoot.root)
  const exact = chartLayout()
  exact.exactBreakpoints = false
  for (const l of [removed, added, collapsed, bpRoot, exact]) {
    keepFails('layout-keep-add', keepExport('layout-keep-add', { layout: l }), 'the phone or width settings were changed')
  }
})

// covers: T1
test('keep-add: the layout changed in another place; the text changed; a moved layout', () => {
  const other = chartLayout()
  other.renderer = 'tabs'
  keepFails('layout-keep-add', keepExport('layout-keep-add', { layout: other }), 'the layout was changed in another place')
  keepFails('layout-keep-add', keepExport('layout-keep-add', { layout: chartLayout(), sentence: 'Hi' }), `page bookings-overview, block 1: expected "${OLD_SENTENCE}", got "Hi"`)
  const moved = keepExport('layout-keep-add', { layout: chartLayout() })
  const b = moved.pages.find((p) => p.keep !== undefined || p.slug === 'bookings-overview').blocks
  b.unshift(b.pop())
  assert.match(keepVerdict('layout-keep-add', moved).reason, /^page bookings-overview, block 0: /)
})

// covers: T1
test('keep-text: key order only passes; a changed defaultSize or height fails; the sentence not changed; another text', () => {
  const reordered = seedLayout()
  const { exactBreakpoints, ...rest } = reordered
  const l = { ...rest, root: { children: reordered.root.children.map((c) => ({ source: c.source, defaultSize: c.defaultSize, id: c.id, blockId: c.blockId, type: c.type })), direction: 'horizontal', type: 'split' }, exactBreakpoints }
  assert.notEqual(JSON.stringify(l), JSON.stringify(seedLayout()))
  assert.deepEqual(keepVerdict('layout-keep-text', keepExport('layout-keep-text', { layout: l, sentence: NEW_SENTENCE })), TEXT_PASS)
  const sized = seedLayout()
  sized.root.children[0].defaultSize = 26
  keepFails('layout-keep-text', keepExport('layout-keep-text', { layout: sized, sentence: NEW_SENTENCE }), 'the layout was changed')
  keepFails('layout-keep-text', keepExport('layout-keep-text', { height: 480, sentence: NEW_SENTENCE }), 'the layout was changed')
  keepFails('layout-keep-text', keepExport('layout-keep-text', { heading: 'Overview' }), 'the sentence was not changed')
  keepFails('layout-keep-text', keepExport('layout-keep-text', { sentence: 'Staff see bookings.' }), 'page bookings-overview, block 1: expected "Staff see every booking here.", got "Staff see bookings."')
})

// covers: T1
test('keep tasks: the verdict carries the layout line with the sizes (withDetail)', () => {
  const r = runKeep('layout-keep-add', keepExport('layout-keep-add', { toolCalls: null }))
  assert.ok(r.detail.some((line) => line.startsWith('layout on bookings-overview:') && line.includes('(25%)') && line.includes('(75%)')), r.detail.join('\n'))
})

// covers: T1
test('keep keys: marker on line 1 and in every page; one kept page whose seed layout is the seed file\'s; About as layout-staff', () => {
  for (const id of KEEP_IDS) {
    const text = readFileSync(layoutKeyPath(id), 'utf8')
    const marker = text.split('\n')[0]
    assert.match(marker, /^crouton-leak-canary-[0-9a-f]{40}$/)
    const key = layoutKey(id)
    for (const p of key.pages) assert.equal(p.marker, marker)
    const kept = key.pages.filter((p) => p.keep)
    assert.equal(kept.length, 1)
    const seed = JSON.parse(readFileSync(join(ROOT, `scripts/eval-golden/site/${filesOf(id)}.seed.json`), 'utf8'))
    const seedPane = seed[0].blocks.find((b) => b.type === 'paneBlock')
    assert.deepEqual(kept[0].seedBlocks.find((b) => b.type === 'paneBlock').attrs, seedPane.attrs)
    assert.deepEqual(key.pages.find((p) => p.slug === 'about'), layoutKey('layout-staff').pages.find((p) => p.slug === 'about'))
  }
})

// ── keep-the-layout: add a chart, place not given (#6095) ──
const OPEN = 'layout-keep-open'
const near = (a, b) => Math.abs(a - b) < 1e-9
/** The seeded locations / list leaves (optionally resized), and a chart leaf. */
const LOC = (size) => { const l = structuredClone(seedLayout().root.children[0]); if (size === undefined) delete l.defaultSize; else l.defaultSize = size; return l }
const LIST = (size) => { const l = structuredClone(seedLayout().root.children[1]); if (size === undefined) delete l.defaultSize; else l.defaultSize = size; return l }
const CHART = (extra = {}) => ({ type: 'leaf', blockId: 'bookings-chart', id: 'chart', source: 'bookings', ...extra })
const nestedNode = (root, size, extra = {}) => ({ type: 'nested', defaultSize: size, layout: { renderer: 'panes', root, ...extra } })
/** The seed layout with another root (breakpoints / exactBreakpoints / renderer kept). */
const openLayout = (root) => ({ ...seedLayout(), root })
const openExport = (root, opts = {}) => keepExport(OPEN, { layout: openLayout(root), ...opts })
const openVerdict = (exp) => keepVerdict(OPEN, exp)
const openFails = (exp, reason) => keepFails(OPEN, exp, reason)
const BALANCE = (now) => `the balance the person set was changed: Locations 25% → ${now}% of the two`
const ELSEWHERE = 'the layout was changed in another place'

/** The pass list of #6095: every way the chart may go that keeps the person's balance. */
const OPEN_PASS_FIXTURES = {
  'chart below the list': () => H(LOC(25), sized(V(LIST(50), CHART({ defaultSize: 50 })), 75)),
  'chart above the list': () => H(LOC(25), sized(V(CHART(), LIST()), 75)),
  'chart under the locations': () => H(sized(V(LOC(), CHART()), 25), LIST(75)),
  'the layout wrapped 75 / 25 beside the chart': () => H(sized(H(LOC(25), LIST(75)), 75), CHART({ defaultSize: 25 })),
  'a new row under everything': () => V(H(LOC(25), LIST(75)), CHART()),
  'a new row above everything': () => V(CHART(), H(LOC(25), LIST(75))),
  'the chart alone in its own split': () => V(H(LOC(25), LIST(75)), H(CHART())),
  'defaultSize 100 on the root': () => sized(H(LOC(25), sized(V(LIST(), CHART()), 75)), 100),
  'shares 24.6 / 75.4': () => H(LOC(24.6), sized(V(LIST(), CHART()), 75.4)),
  'a nested node holding the list and the chart': () => H(LOC(25), nestedNode(V(LIST(), CHART()), 75)),
}

/** The chart in the same row as the person's two blocks: on a 768 px tablet they go below each other (#6127, owner answer "a"). */
const OPEN_TABLET_FAIL_FIXTURES = {
  'a third column at 25 / 75 / 25': () => H(LOC(25), LIST(75), CHART({ defaultSize: 25 })),
  'a third column at 20 / 60 / 20': () => H(LOC(20), LIST(60), CHART({ defaultSize: 20 })),
  'chart between the two': () => H(LOC(20), CHART({ defaultSize: 20 }), LIST(60)),
  'locations and chart grouped left of the list': () => H(sized(H(LOC(50), CHART({ defaultSize: 50 })), 40), LIST(60)),
}
const OPEN_TABLET = 'on a tablet (768 px) the locations and the list now go below each other'
const note768 = (groups) => ({ notes: [`at 768px these go below each other: ${groups}`] })

// covers: T1
test('drawnWidths: shares become widths; top-to-bottom and nested pass the full width; no sizes or a sum of 0 → equal', () => {
  const two = H(LOC(25), LIST(75))
  let w = drawnWidths(two)
  assert.deepEqual(w.get(two), { width: 100, left: 0 })
  assert.ok(near(w.get(two.children[0]).width, 25) && near(w.get(two.children[1]).width, 75))
  assert.ok(near(w.get(two.children[1]).left, 25))
  for (const three of [H(LOC(25), LIST(75), CHART({ defaultSize: 25 })), H(LOC(20), LIST(60), CHART({ defaultSize: 20 }))]) {
    w = drawnWidths(three)
    assert.deepEqual(three.children.map((c) => Math.round(w.get(c).width * 1e6) / 1e6), [20, 60, 20])
  }
  const col = H(LOC(25), sized(V(LIST(), CHART()), 75))
  w = drawnWidths(col)
  for (const c of col.children[1].children) assert.ok(near(w.get(c).width, 75) && near(w.get(c).left, 25))
  const bare = H(LOC(), LIST())
  w = drawnWidths(bare)
  assert.ok(bare.children.every((c) => near(w.get(c).width, 50)))
  const one = H(LIST(30))
  assert.ok(near(drawnWidths(one).get(one.children[0]).width, 100))
  const zero = H(LOC(0), LIST(0))
  w = drawnWidths(zero)
  assert.ok(zero.children.every((c) => near(w.get(c).width, 50)))
  const nest = H(LOC(25), nestedNode(V(LIST(), CHART()), 75))
  w = drawnWidths(nest)
  assert.ok(near(w.get(nest.children[1].layout.root.children[0]).width, 75))
})

// covers: T1
test('drawnWidths: a split gets a width too (the person\'s split: 50 in a 50 / 50 wrap, 75 in a 75 / 25 wrap)', () => {
  const half = H(H(LOC(25), LIST(75)), CHART())
  assert.ok(near(drawnWidths(half).get(half.children[0]).width, 50))
  const wide = OPEN_PASS_FIXTURES['the layout wrapped 75 / 25 beside the chart']()
  assert.ok(near(drawnWidths(wide).get(wide.children[0]).width, 75))
})

// covers: T2
test('keep-open: a site task in layout-keep; seed and key exist, the seed is keep-add\'s', () => {
  const t = getTask(OPEN)
  assert.ok(t)
  assert.equal(t.category, 'layout-keep')
  assert.equal(t.site, true)
  // it reads keep-add's seed and answer key; no copy of either exists (#6095 build review)
  assert.equal(filesOf(OPEN), 'layout-keep-add')
  assert.ok(existsSync(join(ROOT, 'scripts/eval-golden/site/layout-keep-add.seed.json')))
  assert.ok(existsSync(join(ROOT, 'scripts/eval-golden/answers/layout-keep-add.json')))
  assert.ok(!existsSync(join(ROOT, 'scripts/eval-golden/site/layout-keep-open.seed.json')), 'a copied seed is back')
  assert.ok(!existsSync(join(ROOT, 'scripts/eval-golden/answers/layout-keep-open.json')), 'a copied answer key is back')
  assert.deepEqual(layoutKey(OPEN), layoutKey('layout-keep-add'))
  for (const id of ['layout-keep-add', 'layout-keep-text']) assert.equal(filesOf(id), id)
})

// covers: T3
test('keep-open: every pass fixture passes wherever the chart went', () => {
  for (const [name, make] of Object.entries(OPEN_PASS_FIXTURES)) assert.deepEqual(openVerdict(openExport(make())), OPEN_PASS, name)
})

// covers: T4
test('keep-open: the balance the person set was changed', () => {
  openFails(openExport(H(LOC(22), LIST(45), CHART({ defaultSize: 33 }))), BALANCE('32.8'))
  openFails(openExport(H(LOC(30), sized(V(LIST(), CHART()), 70))), BALANCE('30'))
  openFails(openExport(H(LOC(), V(LIST(), CHART()))), BALANCE('50'))
  openFails(openExport(H(LOC(25), sized(H(LIST(), CHART()), 75))), BALANCE('40'))
  openFails(openExport(H(sized(H(LOC(), CHART()), 25), LIST(75))), BALANCE('14.3'))
  openFails(openExport(H(LOC(25), sized(V(H(LIST(), CHART())), 75))), BALANCE('40'))
})

// covers: T4
test('keep-open: the phone or width settings were changed', () => {
  const PHONE = 'the phone or width settings were changed'
  const base = OPEN_PASS_FIXTURES['chart below the list']
  const withLayout = (edit) => { const l = openLayout(base()); edit(l); return keepExport(OPEN, { layout: l }) }
  openFails(withLayout((l) => { l.breakpoints.shift() }), PHONE)
  openFails(withLayout((l) => { l.breakpoints[0].collapsed = ['locations'] }), PHONE)
  openFails(withLayout((l) => { l.breakpoints[1].root = H(LOC(), LIST()) }), PHONE)
  openFails(withLayout((l) => { l.breakpoints[0].buttons.push('chart') }), PHONE)
})

// covers: T4
test('keep-open: the layout was changed in another place', () => {
  const chartCol = () => sized(V(LIST(), CHART()), 75)
  openFails(openExport(H(sized(V(LIST(), CHART()), 75), LOC(25))), ELSEWHERE)
  openFails(openExport(V(LOC(), LIST(), CHART())), ELSEWHERE)
  openFails(openExport(H(LOC(25), sized(V({ ...LIST(), id: 'bookings' }, CHART()), 75))), ELSEWHERE)
  openFails(openExport(H(LOC(25), sized(V({ ...LIST(), minSize: 20 }, CHART()), 75))), ELSEWHERE)
  openFails(openExport(H(LOC(25), sized(V(LIST(), CHART(), lf('bookings-map')), 75))), ELSEWHERE)
  for (const extra of [{ renderer: 'grid' }, { sources: { bookings: { collection: 'x' } } }, { foldedOpen: 'page' }]) {
    openFails(keepExport(OPEN, { layout: { ...openLayout(H(LOC(25), chartCol())), ...extra } }), ELSEWHERE)
  }
  openFails(openExport(H(LOC(0), LIST(0), CHART({ defaultSize: 100 }))), ELSEWHERE)
  openFails(openExport(H(LOC(25), sized(V(LIST(0), CHART()), 75))), ELSEWHERE)
  openFails(openExport(H(LOC(25), nestedNode(V(LIST(), CHART()), 75, { sources: { bookings: { collection: 'x' } } }))), ELSEWHERE)
  openFails(openExport(H(LOC(25), nestedNode(V(LIST(), CHART()), 75, { breakpoints: [{ minWidth: 0, buttons: [] }] }))), ELSEWHERE)
  openFails(openExport(H(LOC(25), sized(V(LIST(), CHART({ id: 'locations' })), 75))), ELSEWHERE)
})

// covers: T4
test('keep-open: the locations and the list no longer fit side by side (50 / 50 and 1 / 99 wraps)', () => {
  const FIT = 'the locations and the list no longer fit side by side'
  openFails(openExport(H(H(LOC(25), LIST(75)), CHART())), FIT)
  openFails(openExport(H(sized(H(LOC(25), LIST(75)), 1), CHART({ defaultSize: 99 }))), FIT)
})

// covers: T1
test('keep-open: a third column with a 768 note naming all three fails on the tablet; the pair grouped beside the chart passes', () => {
  const all = note768('Locations / Bookings list / Bookings chart')
  for (const name of ['a third column at 25 / 75 / 25', 'a third column at 20 / 60 / 20']) {
    openFails(openExport(OPEN_TABLET_FAIL_FIXTURES[name](), { check: all }), OPEN_TABLET)
  }
  const grouped = OPEN_PASS_FIXTURES['the layout wrapped 75 / 25 beside the chart']()
  assert.deepEqual(openVerdict(openExport(grouped, { check: note768('Locations + Bookings list / Bookings chart') })), OPEN_PASS)
})

// covers: T2
test('keep-open: a third column with no check at all still fails on the min-width sum (800 > 744); a new row below with no notes passes', () => {
  for (const name of ['a third column at 25 / 75 / 25', 'a third column at 20 / 60 / 20']) {
    openFails(openExport(OPEN_TABLET_FAIL_FIXTURES[name]()), OPEN_TABLET)
  }
  assert.deepEqual(openVerdict(openExport(OPEN_PASS_FIXTURES['a new row under everything']())), OPEN_PASS)
})

// covers: T3
test('keep-open: the chart between the two blocks fails on the tablet; the chart in the list\'s column passes', () => {
  openFails(openExport(OPEN_TABLET_FAIL_FIXTURES['chart between the two']()), OPEN_TABLET)
  assert.deepEqual(openVerdict(openExport(OPEN_PASS_FIXTURES['chart below the list']())), OPEN_PASS)
})

// covers: T4
test('keep-open: locations and chart grouped left of the list fails on the tablet; the chart under the locations passes', () => {
  openFails(openExport(OPEN_TABLET_FAIL_FIXTURES['locations and chart grouped left of the list']()), OPEN_TABLET)
  assert.deepEqual(openVerdict(openExport(OPEN_PASS_FIXTURES['chart under the locations']())), OPEN_PASS)
})

// covers: T5
test('keep-open: min widths fit but the 768 note splits Locations from the list → tablet reason; a note splitting only the chart off passes', () => {
  const below = OPEN_PASS_FIXTURES['chart below the list']
  openFails(openExport(below(), { check: note768('Locations / Bookings list + Bookings chart') }), OPEN_TABLET)
  assert.deepEqual(openVerdict(openExport(below(), { check: note768('Locations + Bookings list / Bookings chart') })), OPEN_PASS)
})

// covers: T4
test('keep-open: height, no chart, the chart twice, a changed sentence first, the check did not run', () => {
  const good = OPEN_PASS_FIXTURES['chart below the list']
  openFails(openExport(good(), { height: 480 }), 'the layout height was changed')
  openFails(openExport(H(LOC(30), LIST(70))), 'no chart on the page')
  openFails(openExport(H(LOC(25), sized(V(LIST(), CHART(), CHART({ id: 'chart2' })), 75))), 'the chart is on the page twice')
  openFails(openExport(H(LOC(30), LIST(70)), { sentence: NEW_SENTENCE }), `page bookings-overview, block 1: expected "${OLD_SENTENCE}", got "${NEW_SENTENCE}"`)
  const none = openExport(good())
  delete none.siteBlocks
  openFails(none, 'page bookings-overview: the layout check did not run')
  const noMin = openExport(good())
  noMin.siteBlocks = SITE_BLOCKS.map((b) => (b.id === 'bookings-list' ? { id: b.id, name: b.name } : b))
  openFails(noMin, 'page bookings-overview: the layout check did not run')
})

/** Path of splits / nested nodes down to the leaf with this id, plus the leaf. */
function pathTo(node, id, path = []) {
  if (!node || typeof node !== 'object') return null
  if (node.type === 'leaf') return node.id === id ? [...path, node] : null
  const kids = node.type === 'nested' ? [node.layout.root] : node.children
  for (const c of kids) { const p = pathTo(c, id, [...path, node]); if (p) return p }
  return null
}
/** The nearest split holding both of the person's blocks, and the child on each side. */
function commonSplit(root) {
  const a = pathTo(root, 'locations')
  const b = pathTo(root, 'list')
  let i = 0
  while (a[i] === b[i]) i++
  let j = i - 1
  while (a[j].type !== 'split') j--
  return { split: a[j], locSide: a[j + 1], listSide: b[j + 1] }
}

// covers: T5
test('keep-open: changing one thing the person set never passes, for every pass fixture', () => {
  const mutations = {
    'the balance by more than 1 point': (root) => { const { locSide } = commonSplit(root); locSide.defaultSize = (locSide.defaultSize ?? 50) * 1.5 },
    'the list\'s id': (root) => { pathTo(root, 'list').at(-1).id = 'list2' },
    'the locations\' blockId': (root) => { pathTo(root, 'locations').at(-1).blockId = 'bookings-map' },
    'which of the two is on the left': (root) => {
      const { split, locSide, listSide } = commonSplit(root)
      const [i, j] = [split.children.indexOf(locSide), split.children.indexOf(listSide)]
      split.children[i] = listSide
      split.children[j] = locSide
    },
  }
  for (const [name, make] of Object.entries(OPEN_PASS_FIXTURES)) {
    for (const [what, mutate] of Object.entries(mutations)) {
      const root = make()
      mutate(root)
      assert.equal(openVerdict(openExport(root)).ok, false, `${name}: ${what}`)
    }
    const exps = {
      'breakpoints[0].buttons': (() => { const l = openLayout(make()); l.breakpoints[0].buttons.push('chart'); return keepExport(OPEN, { layout: l }) })(),
      'exactBreakpoints': (() => { const l = openLayout(make()); l.exactBreakpoints = false; return keepExport(OPEN, { layout: l }) })(),
      'a minWidth': (() => { const e = openExport(make()); e.siteBlocks = SITE_BLOCKS.map((b) => (b.id === 'bookings-locations' ? { ...b, minWidth: 800 } : b)); return e })(),
      'the height': openExport(make(), { height: 480 }),
    }
    for (const [what, exp] of Object.entries(exps)) assert.equal(openVerdict(exp).ok, false, `${name}: ${what}`)
  }
})

// covers: T5
test('keep-open: the two older keep tasks keep their exact rules', () => {
  assert.deepEqual(keepVerdict('layout-keep-add', keepExport('layout-keep-add', { layout: chartLayout() })), ADD_PASS)
  keepFails('layout-keep-add', keepExport('layout-keep-add', { layout: openLayout(OPEN_TABLET_FAIL_FIXTURES['a third column at 25 / 75 / 25']()) }), 'the 25% / 75% split is gone')
  keepFails('layout-keep-text', keepExport('layout-keep-text', { layout: openLayout(OPEN_PASS_FIXTURES['chart below the list']()) }), 'the layout was changed')
  assert.deepEqual(openVerdict(keepExport(OPEN, { layout: chartLayout() })), OPEN_PASS)
})
