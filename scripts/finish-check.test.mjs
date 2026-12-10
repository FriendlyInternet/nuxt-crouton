// Contract for scripts/finish-check.mjs (#3761, epic #3700). Every side effect is injected:
// no real git, Fallow, node --test or vitest runs here — the fake `exec` answers by command.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
  parseStatus,
  fallowCommand,
  parseFallow,
  selectTests,
  scanSuppressions,
  finishCheck,
  formatText,
  unquotePath,
  API_REFERENCE,
  touchesApiReference,
  parseApiReference,
} from './finish-check.mjs';

const ROOT = '/repo';
// Built from parts so this file never itself "adds" the patterns it tests for.
const IGNORE = 'fallow' + '-ignore';
const SKIP = 'it' + '.skip(';
const TODO = 'test' + '.todo(';
const ONLY = 'it' + '.only(';
const LINT_NEXT = '// ' + 'eslint' + '-disable-next-line no-console';
const LINT_BLOCK = '/* ' + 'eslint' + '-disable */';
const TS_IGN = '// @ts-' + 'ignore';
const TS_EXP = '// @ts-' + 'expect-error';
const COE = 'continue-on-' + 'error: true';
const ORT = '|| ' + 'true';
const GATED = 'Gates untouched';

const PASS = { code: 0, stdout: JSON.stringify({ verdict: 'pass', complexity: { findings: [] } }), stderr: '' };

/** A fake world: status/diff/fallow/vitest answers, files on disk, and a log of every call. */
function world({
  status = '',
  diff = '',
  diffResult,
  fallow = PASS,
  vitestList = '',
  files = {},
  exists = [],
  nodeTest = { code: 0, stdout: '', stderr: '' },
  vitestRun = { code: 0, stdout: '', stderr: '' },
  rootFails = false,
  apiRef = { code: 0, stdout: 'api-reference pages are up to date\n', stderr: '' },
  timeoutMs,
  clock,
} = {}) {
  const calls = [];
  const reads = [];
  const exec = (cmd, args) => {
    calls.push([cmd, ...args]);
    const key = `${cmd} ${args.slice(0, 3).join(' ')}`;
    if (key.startsWith('git rev-parse')) {
      return rootFails
        ? { code: 128, stdout: '', stderr: 'fatal: not a git repository (or any of the parent directories): .git' }
        : { code: 0, stdout: `${ROOT}\n`, stderr: '' };
    }
    if (key.startsWith('git status')) return { code: 0, stdout: status, stderr: '' };
    if (key.startsWith('git diff')) return diffResult || { code: 0, stdout: diff, stderr: '' };
    if (key.startsWith('npx --no-install fallow')) return fallow;
    if (key.startsWith('npx --no-install vitest') && args[2] === 'list') return { code: 0, stdout: vitestList, stderr: '' };
    if (key.startsWith('npx --no-install vitest') && args[2] === 'run') return vitestRun;
    if (cmd === 'node' && args[0] === '--test') return nodeTest;
    if (cmd === 'node' && args[0] === 'scripts/gen-api-reference.mjs' && args[1] === '--check') return apiRef;
    throw new Error(`unexpected exec: ${cmd} ${args.join(' ')}`);
  };
  const readFile = (p) => {
    reads.push(p);
    const rel = p.startsWith(`${ROOT}/`) ? p.slice(ROOT.length + 1) : p;
    if (!(rel in files)) throw new Error(`ENOENT ${p}`);
    return files[rel];
  };
  const existsFn = (p) => exists.some((rel) => p === `${ROOT}/${rel}`);
  let t = 0;
  const now = clock || (() => t++);
  return { deps: { exec, readFile, exists: existsFn, cwd: ROOT, now, timeoutMs }, calls, reads };
}

const fallowFail = (report) => ({ code: 1, stdout: JSON.stringify({ verdict: 'fail', ...report }), stderr: '' });

// ── the five agreed cases (+ 6, aimed at the Rule) ──────────────────────────────────────────

test('1. a function over the complexity threshold → red with file:line, exit 1', () => {
  const { deps } = world({
    status: ' M scripts/a.mjs\n',
    fallow: fallowFail({ complexity: { findings: [{ path: 'scripts/a.mjs', line: 12, name: 'f', cyclomatic: 22, introduced: true }] } }),
  });
  const r = finishCheck(deps);
  assert.equal(r.status, 'red');
  assert.equal(r.exitCode, 1);
  assert.equal(r.findings.length, 1);
  assert.equal(r.findings[0].file, 'scripts/a.mjs');
  assert.equal(r.findings[0].line, 12);
  assert.match(r.findings[0].message, /cyclomatic 22/);
});

test('2. a clean diff → green, exit 0', () => {
  const { deps } = world({ status: ' M scripts/a.mjs\n', diff: diffFor('scripts/a.mjs', 1, ['const x = 1;']) });
  const r = finishCheck(deps);
  assert.equal(r.status, 'green');
  assert.equal(r.exitCode, 0);
  assert.deepEqual(r.findings, []);
});

test('3. a diff that adds a Fallow ignore comment → red at that line, exit 1', () => {
  const { deps } = world({
    status: ' M scripts/a.mjs\n',
    diff: diffFor('scripts/a.mjs', 5, [`// ${IGNORE}-next-line complexity`]),
  });
  const r = finishCheck(deps);
  assert.equal(r.status, 'red');
  assert.equal(r.exitCode, 1);
  assert.deepEqual(r.findings.map((f) => `${f.file}:${f.line}`), ['scripts/a.mjs:5']);
});

test('4. Fallow not runnable (binary missing) → not-run, exit 2, never green', () => {
  const missing = { error: Object.assign(new Error('spawn npx ENOENT'), { code: 'ENOENT' }) };
  const r1 = finishCheck(world({ status: ' M scripts/a.mjs\n', fallow: missing }).deps);
  assert.equal(r1.status, 'not-run');
  assert.equal(r1.exitCode, 2);
  assert.match(r1.reason, /fallow/i);

  const garbage = { code: 1, stdout: 'npm ERR! could not determine executable to run', stderr: '' };
  const r2 = finishCheck(world({ status: ' M scripts/a.mjs\n', fallow: garbage }).deps);
  assert.equal(r2.status, 'not-run');
  assert.equal(r2.exitCode, 2);
  assert.notEqual(r2.status, 'green');
});

test('5. untracked files count; junk and deletions are not run', () => {
  const status = [
    ' D scripts/old.test.mjs',
    ' M scripts/a.mjs',
    '?? scripts/new.mjs',
    '?? decompose-pidev-prompt-1.txt',
    '?? pocs/status/tests/x.test.ts',
  ].join('\n');
  const { deps, calls, reads } = world({
    status,
    files: {
      'scripts/new.mjs': `export const a = 1;\nexport const b = 2;\n// ${IGNORE}\n`,
      'pocs/status/tests/x.test.ts': 'it("x", () => {});\n',
    },
  });
  const r = finishCheck(deps);
  assert.deepEqual(r.files, ['scripts/a.mjs', 'scripts/new.mjs', 'pocs/status/tests/x.test.ts']);
  const flat = calls.map((c) => c.join(' '));
  assert.ok(!flat.some((c) => c.startsWith('node --test') && c.includes('scripts/old.test.mjs')));
  assert.ok(!reads.some((p) => p.includes('decompose-pidev-prompt-1.txt')));
  assert.ok(!flat.some((c) => c.includes('decompose-pidev-prompt-1.txt')));
  assert.deepEqual(r.notRun, [{ file: 'pocs/status/tests/x.test.ts', reason: 'not covered by the finish check' }]);
  assert.ok(!r.findings.some((f) => f.file === 'pocs/status/tests/x.test.ts'));
  assert.deepEqual(r.findings.map((f) => `${f.file}:${f.line}`), ['scripts/new.mjs:3']);
  assert.equal(r.status, 'red');
  assert.equal(r.exitCode, 1);
});

test('6. the Rule: a changed test that could not be run is never green', () => {
  const pocs = finishCheck(world({ status: '?? pocs/status/tests/x.test.ts\n', files: { 'pocs/status/tests/x.test.ts': 'ok\n' } }).deps);
  assert.equal(pocs.status, 'not-run');
  assert.equal(pocs.exitCode, 2);
  assert.deepEqual(pocs.findings, []);
  assert.deepEqual(pocs.notRun, [{ file: 'pocs/status/tests/x.test.ts', reason: 'not covered by the finish check' }]);

  const spec = world({ status: ' M packages/crouton-core/test/e2e/a.spec.ts\n', vitestList: '' });
  const r2 = finishCheck(spec.deps);
  assert.equal(r2.status, 'not-run');
  assert.equal(r2.exitCode, 2);
  assert.match(r2.reason, /not matched by its package's vitest include/);
  assert.ok(!spec.calls.some((c) => c[0] === 'npx' && c[3] === 'run'));

  const deps = finishCheck(world({ status: '?? scripts/x.deps-test.mjs\n', files: { 'scripts/x.deps-test.mjs': 'ok\n' } }).deps);
  assert.equal(deps.status, 'not-run');
  assert.equal(deps.exitCode, 2);
});

// ── extra cases ──────────────────────────────────────────────────────────────────────────────

test('fallowCommand always passes --base HEAD; coverage only when the file exists', () => {
  const [cmd, without] = fallowCommand({ repoRoot: ROOT, hasCoverage: false });
  assert.equal(cmd, 'npx');
  assert.deepEqual(without.slice(0, 2), ['--no-install', 'fallow']);
  assert.ok(without.join(' ').includes('--base HEAD'));
  assert.ok(!without.includes('--coverage'));
  const [, withCov] = fallowCommand({ repoRoot: ROOT, hasCoverage: true });
  assert.ok(withCov.join(' ').includes('--base HEAD'));
  assert.ok(withCov.join(' ').includes(`--coverage coverage/coverage-final.json --coverage-root ${ROOT}`));
});

test('coverage file present → passed to Fallow, no note; absent → note', () => {
  const a = world({ status: ' M scripts/a.mjs\n', exists: ['coverage/coverage-final.json'] });
  const ra = finishCheck(a.deps);
  assert.ok(a.calls.some((c) => c.includes('--coverage')));
  assert.equal(ra.note, undefined);
  const b = world({ status: ' M scripts/a.mjs\n' });
  const rb = finishCheck(b.deps);
  assert.ok(!b.calls.some((c) => c.includes('--coverage')));
  assert.equal(rb.note, 'no coverage file — CRAP results can differ from CI');
});

test('nothing changed → green with note "nothing changed"', () => {
  const r = finishCheck(world({ status: '?? decompose-pidev-prompt-9.txt\n' }).deps);
  assert.equal(r.status, 'green');
  assert.equal(r.exitCode, 0);
  assert.equal(r.note, 'nothing changed');
});

test('--timeout 1 with one changed file → not-run "timed out"', () => {
  let t = 0;
  const r = finishCheck(world({ status: ' M scripts/a.mjs\n', timeoutMs: 1, clock: () => (t += 5) }).deps);
  assert.equal(r.status, 'not-run');
  assert.equal(r.exitCode, 2);
  assert.match(r.reason, /timed out after 1ms/);
});

test('an exec killed by its timeout → not-run "timed out"', () => {
  const killed = { code: null, signal: 'SIGTERM', error: Object.assign(new Error('spawnSync npx ETIMEDOUT'), { code: 'ETIMEDOUT' }) };
  const r = finishCheck(world({ status: ' M scripts/a.mjs\n', fallow: killed }).deps);
  assert.equal(r.status, 'not-run');
  assert.match(r.reason, /timed out/);
});

test('a git read killed by its timeout → not-run "timed out", not "not a git checkout"', () => {
  const { deps } = world();
  const exec = (cmd, args, opts) => (args[0] === 'rev-parse'
    ? { code: null, signal: 'SIGTERM', stdout: '', stderr: '', error: Object.assign(new Error('spawnSync git ETIMEDOUT'), { code: 'ETIMEDOUT' }) }
    : deps.exec(cmd, args, opts));
  const r = finishCheck({ ...deps, exec });
  assert.equal(r.status, 'not-run');
  assert.match(r.reason, /timed out/);
  assert.doesNotMatch(r.reason, /not a git checkout/);
});

test('not a git checkout → not-run, exit 2', () => {
  const r = finishCheck(world({ rootFails: true }).deps);
  assert.equal(r.status, 'not-run');
  assert.equal(r.exitCode, 2);
  assert.match(r.reason, /not a git checkout/);
});

test('a deleted test alone next to a clean modified file → green (deletions do not count)', () => {
  const { deps, calls } = world({ status: ' D scripts/old.test.mjs\n M scripts/a.mjs\n' });
  const r = finishCheck(deps);
  assert.equal(r.status, 'green');
  assert.ok(!calls.some((c) => c[0] === 'node'));
});

test('changed node test runs with node --test; a failure is red', () => {
  const ok = world({ status: ' M scripts/a.test.mjs\n' });
  assert.equal(finishCheck(ok.deps).status, 'green');
  assert.ok(ok.calls.some((c) => c.join(' ') === 'node --test scripts/a.test.mjs'));
  const bad = finishCheck(world({ status: ' M scripts/metrics/a.test.mjs\n', nodeTest: { code: 1, stdout: '', stderr: '' } }).deps);
  assert.equal(bad.status, 'red');
  assert.deepEqual(bad.findings.map((f) => f.file), ['scripts/metrics/a.test.mjs']);
});

test('changed packages test included by vitest → vitest run', () => {
  const file = 'packages/crouton-core/tests/d1.test.ts';
  const w = world({ status: ` M ${file}\n`, vitestList: `[@fyit/crouton-core] ${file}\n` });
  const r = finishCheck(w.deps);
  assert.equal(r.status, 'green');
  assert.ok(w.calls.some((c) => c.join(' ') === `npx --no-install vitest run ${file}`));
});

test('.fallowrc.json raising a threshold is a finding; lowering is not', () => {
  const raised = scanSuppressions({
    diffText: [
      'diff --git a/.fallowrc.json b/.fallowrc.json',
      '--- a/.fallowrc.json',
      '+++ b/.fallowrc.json',
      '@@ -130 +130 @@',
      '-    "maxCrap": 30,',
      '+    "maxCrap": 60,',
    ].join('\n'),
    untracked: {},
    paths: ['.fallowrc.json'],
  });
  assert.deepEqual(raised.map((f) => `${f.file}:${f.line}`), ['.fallowrc.json:130']);
  assert.match(raised[0].message, /raises a Fallow threshold/);
  const lowered = scanSuppressions({
    diffText: ['diff --git a/.fallowrc.json b/.fallowrc.json', '--- a/.fallowrc.json', '+++ b/.fallowrc.json', '@@ -130 +130 @@', '-    "maxCrap": 60,', '+    "maxCrap": 30,'].join('\n'),
    untracked: {},
    paths: ['.fallowrc.json'],
  });
  assert.deepEqual(lowered, []);
});

test('.fallowrc.json raising duplicates.minOccurrences is a finding → red through finishCheck', () => {
  const diffText = [
    'diff --git a/.fallowrc.json b/.fallowrc.json',
    '--- a/.fallowrc.json',
    '+++ b/.fallowrc.json',
    '@@ -196 +196 @@',
    '-    "minOccurrences": 3,',
    '+    "minOccurrences": 50,',
  ].join('\n');
  const raised = scanSuppressions({ diffText, untracked: {}, paths: ['.fallowrc.json'] });
  assert.deepEqual(raised.map((f) => `${f.file}:${f.line}`), ['.fallowrc.json:196']);
  assert.match(raised[0].message, /minOccurrences 3 → 50/);
  const r = finishCheck(world({ status: ' M .fallowrc.json\n', diff: diffText }).deps);
  assert.equal(r.status, 'red');
  assert.equal(r.exitCode, 1);
  assert.ok(r.findings.some((f) => f.file === '.fallowrc.json' && f.line === 196));
});

test('a changed or deleted Fallow baseline file is a finding', () => {
  const f = scanSuppressions({ diffText: '', untracked: {}, paths: ['.fallow-health-baseline.json', '.fallow-dupes-baseline.json'] });
  assert.deepEqual(f.map((x) => `${x.file}:${x.line}`), ['.fallow-health-baseline.json:1', '.fallow-dupes-baseline.json:1']);
  const r = finishCheck(world({ status: ' D .fallow-dead-code-baseline.json\n' }).deps);
  assert.equal(r.status, 'red');
});

test('skip / todo added in a test is a finding; only is not', () => {
  const skip = scanSuppressions({ diffText: diffFor('scripts/a.test.mjs', 7, [`${SKIP}'x', () => {})`, `${TODO}'y')`]), untracked: {}, paths: [] });
  assert.deepEqual(skip.map((f) => `${f.file}:${f.line}`), ['scripts/a.test.mjs:7', 'scripts/a.test.mjs:8']);
  const only = scanSuppressions({ diffText: diffFor('scripts/a.test.mjs', 7, [`${ONLY}'x', () => {})`]), untracked: {}, paths: [] });
  assert.deepEqual(only, []);
  const notATest = scanSuppressions({ diffText: diffFor('scripts/a.mjs', 7, [`${SKIP}'x')`]), untracked: {}, paths: [] });
  assert.deepEqual(notATest, []);
});

test('parseStatus: renames take the new path, D in either column is deleted, DENY dropped', () => {
  const s = parseStatus('R  scripts/old.mjs -> scripts/new.mjs\nD  scripts/gone.mjs\n M .pi/settings.json\nAM scripts/x.mjs\n');
  assert.deepEqual(s.changed, ['scripts/new.mjs', 'scripts/x.mjs']);
  assert.deepEqual(s.deleted, ['scripts/gone.mjs']);
  assert.deepEqual(s.untracked, []);
});

test('parseFallow: dead code + clone instances map to changed files; unmapped fail stays red', () => {
  const changed = new Set(['scripts/a.mjs']);
  const out = parseFallow(fallowFail({
    dead_code: {
      summary: { total: 1 },
      unused_exports: [{ path: 'scripts/a.mjs', line: 3, export_name: 'unusedThing', introduced: true }, { path: 'scripts/a.mjs', line: 9, export_name: 'old', introduced: false }],
    },
    duplication: { clone_groups: [{ introduced: true, instances: [{ file: 'scripts/a.mjs', start_line: 20 }, { file: 'scripts/other.mjs', start_line: 4 }] }] },
  }), changed, ROOT);
  assert.equal(out.ran, true);
  assert.deepEqual(out.findings.map((f) => `${f.file}:${f.line}`), ['scripts/a.mjs:3', 'scripts/a.mjs:20']);
  assert.match(out.findings[0].message, /unused_exports: unusedThing/);

  const unmapped = parseFallow(fallowFail({ complexity: { findings: [{ path: 'scripts/other.mjs', line: 1, name: 'g', cyclomatic: 30, introduced: true }] } }), changed, ROOT);
  assert.equal(unmapped.findings.length, 1);
  assert.match(unmapped.findings[0].message, /verdict fail/);

  const errored = parseFallow({ code: 2, stdout: JSON.stringify({ message: 'could not determine changed files', exit_code: 2 }), stderr: '' }, changed, ROOT);
  assert.equal(errored.ran, false);
  assert.match(errored.reason, /could not determine changed files/);
});

test('selectTests sorts files into node / vitest / not run', () => {
  const s = selectTests(['scripts/a.test.mjs', 'scripts/lib/b.test.mjs', 'packages/p/tests/c.test.ts', 'packages/p/e2e/d.spec.ts', 'pocs/x/y.test.ts', 'scripts/a.mjs'], {
    vitestIncludes: () => new Set(['packages/p/tests/c.test.ts']),
  });
  assert.deepEqual(s.node, ['scripts/a.test.mjs', 'scripts/lib/b.test.mjs']);
  assert.deepEqual(s.vitest, ['packages/p/tests/c.test.ts']);
  assert.deepEqual(s.notRun, [
    { file: 'packages/p/e2e/d.spec.ts', reason: "not matched by its package's vitest include" },
    { file: 'pocs/x/y.test.ts', reason: 'not covered by the finish check' },
  ]);
});

test('formatText prints a summary line, file:line findings, not-run tests and the note', () => {
  const text = formatText({
    status: 'red',
    files: ['scripts/a.mjs'],
    findings: [{ file: 'scripts/a.mjs', line: 5, message: 'adds a Fallow ignore comment' }],
    notRun: [{ file: 'pocs/x.test.ts', reason: 'not covered by the finish check' }],
    note: 'no coverage file — CRAP results can differ from CI',
  });
  const lines = text.split('\n');
  assert.equal(lines[0], 'finish-check: RED (1 finding)');
  assert.ok(lines.includes('scripts/a.mjs:5 — adds a Fallow ignore comment'));
  assert.ok(lines.some((l) => l.includes('pocs/x.test.ts') && l.includes('not run')));
  assert.ok(lines.some((l) => l.includes('no coverage file')));
  assert.match(formatText({ status: 'not-run', files: [], findings: [], reason: 'timed out after 1ms' }), /^finish-check: not run — timed out after 1ms/);
  assert.match(formatText({ status: 'green', files: [], findings: [] }), /^finish-check: green/);
});

// ── build-review fixes: anything it could not check is not run, never green ──────────────────────

test('the Rule: git diff exits non-zero → suppression scan not run, never green', () => {
  const r = finishCheck(world({
    status: ' M scripts/a.mjs\n',
    diffResult: { code: 128, stdout: '', stderr: "fatal: ambiguous argument 'HEAD': unknown revision" },
  }).deps);
  assert.equal(r.status, 'not-run');
  assert.equal(r.exitCode, 2);
  assert.match(r.reason, /suppression scan not run: git diff failed \(fatal: ambiguous argument 'HEAD'/);

  const spawnFail = finishCheck(world({
    status: ' M scripts/a.mjs\n',
    diffResult: { code: null, stdout: '', stderr: '', error: new Error('spawn git EACCES') },
  }).deps);
  assert.equal(spawnFail.status, 'not-run');
  assert.match(spawnFail.reason, /git diff failed \(spawn git EACCES\)/);
});

test('the Rule: an untracked file that cannot be read → its scan is not run, never green', () => {
  // scripts/new.mjs is untracked but missing from `files`, so readFile throws.
  const { deps, reads } = world({ status: '?? scripts/new.mjs\n' });
  const r = finishCheck(deps);
  assert.ok(reads.includes(`${ROOT}/scripts/new.mjs`));
  assert.equal(r.status, 'not-run');
  assert.equal(r.exitCode, 2);
  assert.match(r.reason, /suppression scan not run on scripts\/new\.mjs: could not read it/);
});

test('the Rule: quoted file names (space, non-ASCII) are unquoted, read and scanned', () => {
  assert.equal(unquotePath('"my file.mjs"'), 'my file.mjs');
  assert.equal(unquotePath('"scripts/caf\\303\\251.mjs"'), 'scripts/café.mjs');
  assert.equal(unquotePath('"a\\tb\\"c\\\\d"'), 'a\tb"c\\d');
  assert.equal(unquotePath('scripts/plain.mjs'), 'scripts/plain.mjs');

  const s = parseStatus('?? "scripts/my file.mjs"\nR  "scripts/old name.mjs" -> "scripts/caf\\303\\251.mjs"\n M scripts/a.mjs\n');
  assert.deepEqual(s.changed, ['scripts/my file.mjs', 'scripts/café.mjs', 'scripts/a.mjs']);
  assert.deepEqual(s.untracked, ['scripts/my file.mjs']);

  // Through finishCheck: the untracked quoted name is read under its real name and its
  // ignore comment is found; the quoted diff header maps the tracked finding to the real name.
  const { deps, reads } = world({
    status: '?? "scripts/my file.mjs"\n M "scripts/caf\\303\\251.mjs"\n',
    files: { 'scripts/my file.mjs': `// ${IGNORE}\n` },
    diff: [
      'diff --git "a/scripts/caf\\303\\251.mjs" "b/scripts/caf\\303\\251.mjs"',
      '--- "a/scripts/caf\\303\\251.mjs"',
      '+++ "b/scripts/caf\\303\\251.mjs"',
      '@@ -3,0 +4 @@',
      `+// ${IGNORE}`,
    ].join('\n'),
  });
  const r = finishCheck(deps);
  assert.ok(reads.includes(`${ROOT}/scripts/my file.mjs`));
  assert.deepEqual(r.files, ['scripts/my file.mjs', 'scripts/café.mjs']);
  assert.deepEqual(r.findings.map((f) => `${f.file}:${f.line}`).sort(), ['scripts/café.mjs:4', 'scripts/my file.mjs:1']);
  assert.equal(r.status, 'red');
  assert.ok(!/could not read/.test(r.reason || ''));
});

test('the Rule: Fallow exit 0 without a verdict → not run, never green', () => {
  const noVerdict = { code: 0, stdout: JSON.stringify({ complexity: { findings: [] } }), stderr: '' };
  const r = finishCheck(world({ status: ' M scripts/a.mjs\n', fallow: noVerdict }).deps);
  assert.equal(r.status, 'not-run');
  assert.equal(r.exitCode, 2);
  assert.match(r.reason, /fallow did not run cleanly/);

  const emptyJson = finishCheck(world({ status: ' M scripts/a.mjs\n', fallow: { code: 0, stdout: '{}', stderr: '' } }).deps);
  assert.equal(emptyJson.status, 'not-run');
});

/** A diff with ` ` context and `+` added rows (each row is `[' ' | '+', text]`) under one `@@` header. */
function diffWithContext(file, start, rows) {
  const newCount = rows.length;
  const oldCount = rows.filter(([k]) => k !== '+').length;
  return [
    `diff --git a/${file} b/${file}`,
    `--- a/${file}`,
    `+++ b/${file}`,
    `@@ -${start},${oldCount} +${start},${newCount} @@`,
    ...rows.map(([k, t]) => `${k}${t}`),
  ].join('\n');
}

const gated = (findings) => findings.filter((f) => f.message.includes(GATED));
const scanDiff = (diffText) => gated(scanSuppressions({ diffText, untracked: {}, paths: [] }));
const scanFile = (file, content) => gated(scanSuppressions({ diffText: '', untracked: { [file]: content }, paths: [] }));

// covers: T1
test('lint-disable and ts-ignore markers on added lines → one finding each; removed/context → none', () => {
  for (const marker of [LINT_NEXT, LINT_BLOCK, TS_IGN, TS_EXP]) {
    const f = scanDiff(diffFor('scripts/a.mjs', 5, ['const a = 1;', marker]));
    assert.equal(f.length, 1, marker);
    assert.equal(f[0].line, 6);
    assert.equal(f[0].file, 'scripts/a.mjs');
    const removed = [
      'diff --git a/scripts/a.mjs b/scripts/a.mjs', '--- a/scripts/a.mjs', '+++ b/scripts/a.mjs',
      '@@ -5,2 +5,1 @@', `-${marker}`, ' const a = 1;',
    ].join('\n');
    assert.equal(scanDiff(removed).length, 0, `removed ${marker}`);
    assert.equal(scanDiff(diffWithContext('scripts/a.mjs', 5, [[' ', marker], ['+', 'const b = 2;']])).length, 0, `context ${marker}`);
  }
  assert.match(scanDiff(diffFor('scripts/a.mjs', 1, [LINT_NEXT]))[0].message, /fix the code instead/);
  assert.match(scanDiff(diffFor('scripts/a.mjs', 1, [TS_IGN]))[0].message, /fix the type instead/);
});

// covers: T2
test('continue-on-error set to true needs a # reason on this or the previous line', () => {
  const file = '.github/workflows/x.yml';
  assert.equal(scanDiff(diffFor(file, 3, ['        # safe: only a breadcrumb', `        ${COE}`])).length, 0);
  assert.equal(scanDiff(diffFor(file, 3, [`        ${COE} # why: best effort`])).length, 0);
  const none = scanDiff(diffFor(file, 3, [`        ${COE}`]));
  assert.equal(none.length, 1);
  assert.match(none[0].message, /no reason comment/);
  const always = scanDiff(diffWithContext(file, 3, [[' ', '        if: ${{ always() }}'], ['+', `        ${COE}`]]));
  assert.equal(always.length, 1);
  assert.equal(always[0].line, 4);
});

// covers: T3
test('OR-true needs a # reason; extra spaces still count', () => {
  assert.equal(scanDiff(diffFor('scripts/a.sh', 1, [`npm run x ${ORT}`])).length, 1);
  assert.equal(scanDiff(diffFor('scripts/a.sh', 1, [`foo ${ORT} # best effort, the step retries`])).length, 0);
  assert.equal(scanDiff(diffFor('scripts/a.sh', 1, [`npm run x ||  ${'true'}`])).length, 1);
  assert.equal(scanDiff(diffFor('.github/workflows/x.yml', 1, [`  run: npm run x ${ORT}`])).length, 1);
  assert.equal(scanDiff(diffFor('.github/workflows/x.yaml', 1, [`  run: npm run x ${ORT}`])).length, 1);
});

test('OR-true in a JS/TS file is an ordinary expression → no finding', () => {
  assert.equal(scanDiff(diffFor('scripts/a.mjs', 1, [`const x = a ${ORT}`])).length, 0);
  assert.equal(scanDiff(diffFor('packages/p/a.ts', 1, [`const x = a ${ORT}`])).length, 0);
  assert.equal(scanFile('scripts/new.mjs', `const x = a ${ORT}`).length, 0);
});

// covers: T4
test('the same rules on an untracked file read the previous line from the file', () => {
  const bad = scanFile('scripts/new.mjs', ['steps:', `  ${COE}`, TS_IGN].join('\n'));
  assert.equal(bad.length, 2);
  assert.deepEqual(bad.map((f) => f.line).sort(), [2, 3]);
  const good = scanFile('scripts/new.mjs', ['steps:', '  # why: optional step', `  ${COE}`].join('\n'));
  assert.equal(good.length, 0);
});

// covers: T5
test('end to end: diff read with one context line; context # reason green, context always() red', () => {
  const file = '.github/workflows/x.yml';
  const ok = world({ status: ` M ${file}\n`, diff: diffWithContext(file, 3, [[' ', '        # why: optional'], ['+', `        ${COE}`]]) });
  const r1 = finishCheck(ok.deps);
  const diffCall = ok.calls.find((c) => c[0] === 'git' && c[1] === 'diff');
  assert.ok(diffCall.includes('--unified=1'));
  assert.equal(r1.status, 'green');

  const bad = world({ status: ` M ${file}\n`, diff: diffWithContext(file, 3, [[' ', '        if: ${{ always() }}'], ['+', `        ${COE}`]]) });
  const r2 = finishCheck(bad.deps);
  assert.equal(r2.status, 'red');
  assert.ok(r2.findings.some((f) => f.file === file && f.line === 4 && f.message.includes(GATED)));
});

// covers: T6
test('the finish check and its test do not flag themselves when scanned as fully added', () => {
  for (const name of ['finish-check.mjs', 'finish-check.test.mjs']) {
    const content = fs.readFileSync(fileURLToPath(new URL(`./${name}`, import.meta.url)), 'utf8');
    assert.deepEqual(scanFile(`scripts/${name}`, content), [], name);
  }
  assert.equal(scanFile('scripts/control.mjs', TS_IGN).length, 1);
});

// ── generated API reference (#4796) ─────────────────────────────────────────────────────────

const STALE = (...pages) => ({ code: 1, stdout: '', stderr: `${pages.map((p) => `stale: ${p}`).join('\n')}\nRun: node scripts/gen-api-reference.mjs\n` });
const apiCalls = (calls) => calls.filter((c) => c.includes('scripts/gen-api-reference.mjs'));

// covers: T1
test('API reference: a changed core component with stale pages → red, one finding naming the fix and the page', () => {
  const { deps } = world({ status: ' M packages/crouton-core/app/components/Foo.vue\n', apiRef: STALE('docs/content/8.api-reference/components.md') });
  const r = finishCheck(deps);
  assert.equal(r.status, 'red');
  const api = r.findings.filter((f) => f.message.includes('API reference'));
  assert.equal(api.length, 1);
  assert.match(api[0].message, /node scripts\/gen-api-reference\.mjs/);
  assert.match(api[0].message, /docs\/content\/8\.api-reference\/components\.md/);
});

// covers: T2
test('API reference: a changed core component with up-to-date pages → no finding, checked once', () => {
  const { deps, calls } = world({ status: ' M packages/crouton-core/app/components/Foo.vue\n' });
  const r = finishCheck(deps);
  assert.equal(r.status, 'green');
  assert.ok(!r.findings.some((f) => f.message.includes('API reference')));
  assert.equal(apiCalls(calls).length, 1);
  assert.deepEqual(apiCalls(calls)[0], [API_REFERENCE.check[0], ...API_REFERENCE.check[1]]);
});

// covers: T3
test('API reference: a run that only deletes a core composable still runs the check, and stale is red', () => {
  const { deps, calls } = world({ status: ' D packages/crouton-core/app/composables/useBar.ts\n', apiRef: STALE('docs/content/8.api-reference/composables.md') });
  const r = finishCheck(deps);
  assert.equal(apiCalls(calls).length, 1);
  assert.equal(r.status, 'red');
  assert.ok(r.findings.some((f) => f.message.includes('composables.md')));
});

// covers: T4
test('API reference: core types and auth server utils both trigger the check', () => {
  for (const file of ['packages/crouton-core/app/types/x.ts', 'packages/crouton-auth/server/utils/y.ts']) {
    const { deps, calls } = world({ status: ` M ${file}\n` });
    finishCheck(deps);
    assert.equal(apiCalls(calls).length, 1, file);
  }
});

// covers: T5
test('API reference: an app-only change never runs the check', () => {
  const { deps, calls } = world({ status: ' M apps/velo/app/pages/index.vue\n' });
  finishCheck(deps);
  assert.equal(apiCalls(calls).length, 0);
});

// covers: T6
test('API reference: a crash (exit 1, no stale line) → not-run, never a stale finding', () => {
  const { deps } = world({ status: ' M packages/crouton-core/app/components/Foo.vue\n', apiRef: { code: 1, stdout: '', stderr: 'TypeError: boom\n    at x\n' } });
  const r = finishCheck(deps);
  assert.equal(r.status, 'not-run');
  assert.match(r.reason, /API reference check/);
  assert.ok(!r.findings.some((f) => f.message.includes('gen-api-reference.mjs and keep')));
  assert.ok(!r.reason.includes('gen-api-reference.mjs and keep'));
});

// covers: T7
test('API reference: a timed-out check is not-run for itself only — Fallow still runs and reports', () => {
  const file = 'packages/crouton-core/app/components/Foo.vue';
  const { deps } = world({
    status: ` M ${file}\n`,
    timeoutMs: 1000000,
    apiRef: { code: null, signal: 'SIGTERM', error: { code: 'ETIMEDOUT', message: 'spawnSync node ETIMEDOUT' } },
    fallow: fallowFail({ complexity: { findings: [{ path: file, line: 3, name: 'f', cyclomatic: 30, introduced: true }] } }),
  });
  const r = finishCheck(deps);
  assert.equal(r.status, 'red');
  assert.match(r.reason, /API reference check not run: timed out/);
  assert.ok(r.findings.some((f) => f.file === file && /cyclomatic 30/.test(f.message)));
});

// covers: T8
test('API reference: every API-reference path in the skills-doc workflow is a trigger here', () => {
  const yml = fs.readFileSync(fileURLToPath(new URL('../.github/workflows/skills-doc.yml', import.meta.url)), 'utf8');
  const prBlock = yml.slice(yml.indexOf('pull_request:'), yml.indexOf('push:'));
  const globs = [...prBlock.matchAll(/^\s*- '([^']+)'/gm)].map((m) => m[1]);
  const skip = new Set([
    '.claude/skills/**', '.claude/agents/**', 'scripts/gen-skills-doc.mjs', 'scripts/harness-layers.mjs',
    'docs/content/8.api-reference/**', 'writeups/architecture/skills-and-triggers.html',
  ]);
  const checked = globs.filter((g) => !skip.has(g));
  assert.ok(checked.length >= 6, `only ${checked.length} globs parsed`);
  for (const glob of checked) {
    const sample = glob.replace('**', 'a/b.ts').replace('*', 'pkg');
    assert.ok(touchesApiReference([sample]), `${glob} (sample ${sample}) does not trigger the check`);
  }
});

// covers: T9
test('parseApiReference: spawn error and exit 2 are not-run; two stale lines → one finding listing both', () => {
  assert.equal(parseApiReference({ error: new Error('spawn node ENOENT') }).ran, false);
  assert.equal(parseApiReference({ code: 2, stdout: '', stderr: 'bad flag\n' }).ran, false);
  const r = parseApiReference(STALE('docs/content/8.api-reference/a.md', 'docs/content/8.api-reference/b.md'));
  assert.equal(r.ran, true);
  assert.equal(r.findings.length, 1);
  assert.match(r.findings[0].message, /a\.md, docs\/content\/8\.api-reference\/b\.md/);
});

/** A minimal `git diff HEAD --unified=0` for added lines starting at `start` in `file`. */
function diffFor(file, start, added) {
  return [
    `diff --git a/${file} b/${file}`,
    `--- a/${file}`,
    `+++ b/${file}`,
    `@@ -${start - 1},0 +${start},${added.length} @@`,
    ...added.map((l) => `+${l}`),
  ].join('\n');
}
