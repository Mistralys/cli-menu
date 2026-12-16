import { afterEach, describe, expect, it } from 'vitest';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { npmCiNotes, parseVitestSummary, sharedChecks } from '../../../scripts/lib/release-check/checks/shared.js';
import { PACK_POLICY, TIMEOUTS } from '../../../scripts/lib/release-check/context.js';
import { assertRegistry, runChecks } from '../../../scripts/lib/release-check/runner.js';

const FIXTURES = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../fixtures/release-check');
const fixture = (name: string) => readFileSync(path.join(FIXTURES, name), 'utf8');

interface Script {
  exitCode?: number | null;
  stdout?: string;
  stderr?: string;
  timedOut?: boolean;
  spawnError?: string | null;
}

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

const PKG = {
  name: 'p',
  main: './dist/index.cjs',
  module: './dist/index.js',
  types: './dist/index.d.ts',
  files: ['dist', 'docs/*.md', 'docs/agents/project-manifest'],
};

/** A repository directory with package.json and (optionally) the dist entry files. */
function makeRepo(options: { pkg?: object; dist?: boolean } = {}) {
  const root = mkdtempSync(path.join(realpathSync(tmpdir()), 'shared-checks-'));
  dirs.push(root);
  const repo = path.join(root, 'repo');
  const scratch = path.join(root, 'scratch');
  mkdirSync(path.join(repo, 'dist'), { recursive: true });
  mkdirSync(scratch);
  writeFileSync(path.join(repo, 'package.json'), JSON.stringify(options.pkg ?? PKG));
  if (options.dist !== false) {
    for (const f of ['index.cjs', 'index.js', 'index.d.ts']) writeFileSync(path.join(repo, 'dist', f), '');
  }
  return { repo, scratch };
}

/** Fake exec: scripted per npm command line; writes real log files like `run()` does. */
function fakeContext(scripts: Record<string, Script>, repoOptions?: Parameters<typeof makeRepo>[0]) {
  const { repo, scratch } = makeRepo(repoOptions);
  const calls: string[] = [];
  const timeouts: Record<string, number | undefined> = {};
  let n = 0;
  const exec = {
    run: () => {
      throw new Error('unexpected run');
    },
    resolveNpm: () => ({ via: 'path' }),
    runNpm: async (args: string[], options: { logDir: string; capture: string; timeoutMs?: number }) => {
      const key = args.join(' ');
      calls.push(key);
      timeouts[key] = options.timeoutMs;
      const s = scripts[key];
      if (s === undefined) throw new Error(`unscripted npm call: ${key}`);
      n += 1;
      const stem = path.join(options.logDir, `${n}-fake`);
      writeFileSync(`${stem}.stdout.log`, s.stdout ?? '');
      writeFileSync(`${stem}.stderr.log`, s.stderr ?? '');
      writeFileSync(`${stem}.log`, `${s.stdout ?? ''}${s.stderr ?? ''}`);
      return {
        exitCode: s.exitCode === undefined ? 0 : s.exitCode,
        signal: null,
        timedOut: s.timedOut ?? false,
        spawnError: s.spawnError ?? null,
        stdoutPath: `${stem}.stdout.log`,
        stderrPath: `${stem}.stderr.log`,
        logPath: `${stem}.log`,
      };
    },
  };
  const ctx = { exec, repo, scratch, mode: 'pre-merge' as const, gitAvailable: true, baseResolved: true };
  return { ctx, exec, calls, timeouts };
}

function check(id: string) {
  const found = sharedChecks.find((c) => c.id === id);
  if (found === undefined) throw new Error(id);
  return found;
}

const run = (id: string, ctx: unknown) => check(id).run(ctx as never);

describe('registry shape', () => {
  it('declares requires and needs as the inventory does', () => {
    assertRegistry([...sharedChecks]);
    expect(sharedChecks.map((c) => c.id)).toEqual(['S0', 'S1', 'S2', 'S3', 'S4', 'S5']);
    for (const id of ['S1', 'S2', 'S3', 'S5']) expect(check(id).requires).toBe('S0');
    expect(check('S4').requires).toBe('S3');
    expect(check('S0').requires).toBeUndefined();
    for (const c of sharedChecks) {
      expect(c.needs).toEqual(['npm']);
      expect(c.kind).toBe('mechanical');
      expect(c.modes).toEqual(['release', 'pre-merge']);
    }
  });

  it('blocks dependants through the runner when S0 fails', async () => {
    const { ctx, exec } = fakeContext({ ci: { exitCode: 1, stderr: 'npm error boom\n' } });
    const results = await runChecks({ checks: [...sharedChecks], exec, ctx: ctx as never });
    expect(results.map((r) => [r.id, r.status])).toEqual([
      ['S0', 'FAIL'],
      ['S1', 'NOT_RUN'],
      ['S2', 'NOT_RUN'],
      ['S3', 'NOT_RUN'],
      ['S4', 'NOT_RUN'],
      ['S5', 'NOT_RUN'],
    ]);
  });
});

describe('S0 clean install', () => {
  it('passes on exit 0 and collects warnings and the vulnerability summary as notes', async () => {
    const { ctx } = fakeContext({ ci: { stdout: fixture('npm-ci-warnings.txt') } });
    const r = await run('S0', ctx);
    expect(r.status).toBe('PASS');
    expect(r.command).toBe('npm ci');
    expect(r.log).toMatch(/\.log$/);
    expect(r.notes.filter((n) => n.startsWith('npm warn'))).toHaveLength(2);
    expect(r.notes.some((n) => /found 2 vulnerabilities/.test(n))).toBe(true);
  });

  it('ignores a zero vulnerability summary', () => {
    expect(npmCiNotes('found 0 vulnerabilities\n')).toEqual([]);
  });

  it('fails with the fix on a non-network error', async () => {
    const { ctx } = fakeContext({ ci: { exitCode: 1, stderr: 'npm error code EUSAGE\nnpm error lock file out of sync\n' } });
    const r = await run('S0', ctx);
    expect(r.status).toBe('FAIL');
    expect(r.detail).toContain('lock file out of sync');
    expect(r.fix).toMatch(/npm install.*lock file/);
    expect(r.command).toBe('npm ci');
    expect(r.log).not.toBeNull();
  });

  it('is NOT_RUN network on a network failure', async () => {
    const { ctx } = fakeContext({ ci: { exitCode: 1, stderr: fixture('npm-ci-enotfound.txt') } });
    const r = await run('S0', ctx);
    expect(r.status).toBe('NOT_RUN');
    expect(r.notRunReason).toBe('network');
  });

  it('fails on a timeout and is NOT_RUN tool-missing when npm cannot start', async () => {
    const timedOut = await run('S0', fakeContext({ ci: { exitCode: null, timedOut: true } }).ctx);
    expect(timedOut.status).toBe('FAIL');
    expect(timedOut.detail).toContain('timed out');
    const missing = await run('S0', fakeContext({ ci: { exitCode: null, spawnError: 'ENOENT' } }).ctx);
    expect(missing.status).toBe('NOT_RUN');
    expect(missing.notRunReason).toBe('tool-missing');
  });
});

describe('S1 type check', () => {
  it('maps exit codes to PASS and FAIL', async () => {
    const ok = await run('S1', fakeContext({ 'run typecheck': {} }).ctx);
    expect(ok.status).toBe('PASS');
    expect(ok.command).toBe('npm run typecheck');
    const bad = await run('S1', fakeContext({ 'run typecheck': { exitCode: 2, stdout: 'src/a.ts(1,1): error TS2322\n' } }).ctx);
    expect(bad.status).toBe('FAIL');
    expect(bad.detail).toContain('TS2322');
    expect(bad.log).not.toBeNull();
  });

  it('runs the type check with the dedicated typecheck timeout', async () => {
    const fake = fakeContext({ 'run typecheck': {} });
    await run('S1', fake.ctx);
    expect(fake.timeouts['run typecheck']).toBe(TIMEOUTS.typecheck);
  });
});

describe('S2 test suite', () => {
  it('parses the Vitest summary into evidence', () => {
    expect(parseVitestSummary(fixture('vitest-summary.txt'))).toEqual({
      testFiles: { passed: 20, failed: 1, skipped: 1, todo: 0, total: 22 },
      tests: { passed: 499, failed: 2, skipped: 3, todo: 0, total: 504 },
    });
    expect(parseVitestSummary('nothing here')).toBeNull();
  });

  it('includes the summary on PASS and still passes without one', async () => {
    const withSummary = await run('S2', fakeContext({ test: { stdout: ' Test Files  22 passed (22)\n      Tests  501 passed | 2 skipped (503)\n' } }).ctx);
    expect(withSummary.status).toBe('PASS');
    expect(withSummary.evidence.vitest).toMatchObject({ testFiles: { passed: 22 }, tests: { passed: 501, skipped: 2 } });
    const without = await run('S2', fakeContext({ test: { stdout: 'ok\n' } }).ctx);
    expect(without.status).toBe('PASS');
    expect(without.evidence.vitest).toBeUndefined();
  });

  it('fails on a non-zero exit and keeps the summary as evidence', async () => {
    const r = await run('S2', fakeContext({ test: { exitCode: 1, stdout: fixture('vitest-summary.txt') } }).ctx);
    expect(r.status).toBe('FAIL');
    expect(r.evidence.vitest).toBeDefined();
    expect(r.command).toBe('npm test');
  });
});

describe('S3 build and dist output', () => {
  it('passes when the build succeeds and every entry exists', async () => {
    const r = await run('S3', fakeContext({ 'run build': {} }).ctx);
    expect(r.status).toBe('PASS');
    expect(r.evidence.missing).toEqual([]);
  });

  it('derives the entry list from package.json and reports missing entries', async () => {
    const pkg = { ...PKG, exports: { '.': { import: './dist/index.js', require: './dist/extra.cjs' } } };
    const r = await run('S3', fakeContext({ 'run build': {} }, { pkg }).ctx);
    expect(r.status).toBe('FAIL');
    expect(r.evidence.missing).toEqual(['dist/extra.cjs']);
    expect(r.detail).toContain('dist/extra.cjs');
  });

  it('fails when the build fails, without checking the entries', async () => {
    const r = await run('S3', fakeContext({ 'run build': { exitCode: 1, stderr: 'build broke\n' } }, { dist: false }).ctx);
    expect(r.status).toBe('FAIL');
    expect(r.detail).toContain('build broke');
  });
});

describe('S4 packed contents', () => {
  const key = 'pack --dry-run --json --ignore-scripts';

  it('passes on a good pack', async () => {
    const r = await run('S4', fakeContext({ [key]: { stdout: fixture('npm-pack-dry-run.json') } }).ctx);
    expect(r.status).toBe('PASS');
    expect(r.command).toBe(`npm ${key}`);
  });

  it('fails on a missing required entry', async () => {
    const pack = JSON.parse(fixture('npm-pack-dry-run.json'));
    pack[0].files = pack[0].files.filter((f: { path: string }) => f.path !== 'dist/index.d.ts');
    const r = await run('S4', fakeContext({ [key]: { stdout: JSON.stringify(pack) } }).ctx);
    expect(r.status).toBe('FAIL');
    expect(r.evidence.missing).toEqual(['dist/index.d.ts']);
  });

  it.each(['src/a.ts', 'tests/a.test.ts', 'fixtures/x.json', 'scripts/cli.js'])('fails on a forbidden path %s', async (p) => {
    const pack = JSON.parse(fixture('npm-pack-dry-run.json'));
    pack[0].files.push({ path: p });
    const r = await run('S4', fakeContext({ [key]: { stdout: JSON.stringify(pack) } }).ctx);
    expect(r.status).toBe('FAIL');
    expect(r.evidence.forbidden).toEqual([p]);
  });

  it('fails naming a path under docs/agents/ outside the manifest', async () => {
    const pack = JSON.parse(fixture('npm-pack-dry-run.json'));
    pack[0].files.push({ path: 'docs/agents/research/x.md' });
    const r = await run('S4', fakeContext({ [key]: { stdout: JSON.stringify(pack) } }).ctx);
    expect(r.status).toBe('FAIL');
    expect(r.detail).toContain('docs/agents/research/x.md');
    expect(r.evidence.forbidden).toEqual(['docs/agents/research/x.md']);
  });

  it('fails when the manifest README is missing from the pack', async () => {
    const pack = JSON.parse(fixture('npm-pack-dry-run.json'));
    pack[0].files = pack[0].files.filter((f: { path: string }) => f.path !== 'docs/agents/project-manifest/README.md');
    const r = await run('S4', fakeContext({ [key]: { stdout: JSON.stringify(pack) } }).ctx);
    expect(r.status).toBe('FAIL');
    expect(r.evidence.missing).toEqual(['docs/agents/project-manifest/README.md']);
  });

  it('passes on a pack with the manifest and the guides, and records the policy', async () => {
    const pack = JSON.parse(fixture('npm-pack-dry-run.json'));
    pack[0].files.push({ path: 'docs/agents/project-manifest/api-surface.md' }, { path: 'docs/releasing.md' });
    const r = await run('S4', fakeContext({ [key]: { stdout: JSON.stringify(pack) } }).ctx);
    expect(r.status).toBe('PASS');
    expect(r.evidence.policy).toEqual(PACK_POLICY);
  });

  it('fails on a files entry with no packed path', async () => {
    const pkg = { ...PKG, files: [...PKG.files, 'extra'] };
    const r = await run('S4', fakeContext({ [key]: { stdout: fixture('npm-pack-dry-run.json') } }, { pkg }).ctx);
    expect(r.status).toBe('FAIL');
    expect(r.evidence.emptyFilesEntries).toEqual(['extra']);
  });

  it('fails with a detail pointing to the log when the JSON does not parse', async () => {
    const r = await run('S4', fakeContext({ [key]: { stdout: 'not json' } }).ctx);
    expect(r.status).toBe('FAIL');
    expect(r.log).not.toBeNull();
    expect(r.detail).toContain(r.log as string);
  });

  it('turns unexpected top-level entries into notes', async () => {
    const pack = JSON.parse(fixture('npm-pack-dry-run.json'));
    pack[0].files.push({ path: 'stray.txt' });
    const r = await run('S4', fakeContext({ [key]: { stdout: JSON.stringify(pack) } }).ctx);
    expect(r.status).toBe('PASS');
    expect(r.notes).toEqual(['unexpected top-level entry in the pack: stray.txt']);
  });

  it('fails when npm pack exits non-zero', async () => {
    const r = await run('S4', fakeContext({ [key]: { exitCode: 1, stderr: 'npm error nope\n' } }).ctx);
    expect(r.status).toBe('FAIL');
  });
});

describe('S5 dependency advisories', () => {
  const key = 'audit --omit=dev --audit-level=high --json';

  it('passes on a clean report', async () => {
    const clean = JSON.stringify({ metadata: { vulnerabilities: { info: 0, low: 0, moderate: 0, high: 0, critical: 0, total: 0 } } });
    const r = await run('S5', fakeContext({ [key]: { stdout: clean } }).ctx);
    expect(r.status).toBe('PASS');
    expect(r.notes).toEqual([]);
  });

  it('passes with below-high counts as notes', async () => {
    const r = await run('S5', fakeContext({ [key]: { stdout: fixture('npm-audit-below-high.json') } }).ctx);
    expect(r.status).toBe('PASS');
    expect(r.notes).toEqual(['2 low severity advisories (below the high audit level)', '1 moderate severity advisories (below the high audit level)']);
  });

  it('fails on high or critical advisories', async () => {
    const r = await run('S5', fakeContext({ [key]: { exitCode: 1, stdout: fixture('npm-audit-high.json') } }).ctx);
    expect(r.status).toBe('FAIL');
    expect(r.detail).toContain('2 high or critical');
  });

  it('is NOT_RUN network on a network error code', async () => {
    const r = await run('S5', fakeContext({ [key]: { exitCode: 1, stdout: fixture('npm-audit-network-error.json') } }).ctx);
    expect(r.status).toBe('NOT_RUN');
    expect(r.notRunReason).toBe('network');
  });

  it('fails with the npm error code for any other error', async () => {
    const stdout = JSON.stringify({ message: 'bad', error: { code: 'EAUDITNOLOCK', summary: 'needs a lockfile', detail: '' } });
    const r = await run('S5', fakeContext({ [key]: { exitCode: 1, stdout } }).ctx);
    expect(r.status).toBe('FAIL');
    expect(r.detail).toContain('EAUDITNOLOCK');
    expect(r.evidence.errorCode).toBe('EAUDITNOLOCK');
  });

  it('fails when the output is not parseable', async () => {
    const r = await run('S5', fakeContext({ [key]: { stdout: 'garbage' } }).ctx);
    expect(r.status).toBe('FAIL');
    expect(r.detail).toContain(r.log as string);
  });
});
