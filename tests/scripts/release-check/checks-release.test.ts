import { describe, expect, it } from 'vitest';
import { mkdtempSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { releaseChecks } from '../../../scripts/lib/release-check/checks/release.js';
import { createContext } from '../../../scripts/lib/release-check/context.js';
import { assertRegistry, runChecks } from '../../../scripts/lib/release-check/runner.js';
import { createTempGitRepo, gitOnlyExec } from '../helpers/temp-git-repo.js';

function check(id: string) {
  const found = releaseChecks.find((c) => c.id === id);
  if (found === undefined) throw new Error(id);
  return found;
}

const pkg = (version: string) => JSON.stringify({ name: 'p', version });
const changelog = (heading: string, body = 'Summary paragraph.\n\n- A change\n') => `# Changelog\n\n${heading}\n\n${body}\n## v1.0.0\n\n- Old\n`;

type Repo = ReturnType<typeof createTempGitRepo>;

/** Real run context over a temp repository; git only, npm can never spawn. */
async function contextFor(repo: Repo, options: { noFetch?: boolean; exec?: ReturnType<typeof gitOnlyExec> } = {}) {
  const scratch = mkdtempSync(path.join(realpathSync(tmpdir()), 'release-scratch-'));
  const exec = options.exec ?? gitOnlyExec();
  const ctx = await createContext({ exec, repo: repo.dir, scratch, noFetch: options.noFetch });
  return { ctx, exec };
}

const run = (id: string, ctx: unknown) => check(id).run(ctx as never);

describe('registry shape', () => {
  it('matches the inventory rows', () => {
    assertRegistry([
      {
        id: 'S3',
        step: 'S3',
        title: 't',
        kind: 'mechanical',
        modes: ['release'],
        run: async () => {
          throw new Error('not run');
        },
      },
      ...releaseChecks,
    ]);
    const table = releaseChecks.map((c) => [c.id, c.step, c.kind, c.requires, c.needs]);
    expect(table).toEqual([
      ['R1', 'R1', 'mechanical', undefined, ['git', 'fresh-base']],
      ['R2.version', 'R2', 'mechanical', undefined, undefined],
      ['R2.finalized', 'R2', 'mechanical', undefined, undefined],
      ['R2.bump', 'R2', 'evidence', undefined, ['git']],
      ['R3', 'R3', 'mechanical', undefined, ['git']],
      ['R4', 'R4', 'mechanical', undefined, ['npm']],
      ['R5', 'R5', 'mechanical', 'S3', ['git']],
    ]);
    for (const c of releaseChecks) expect(c.modes).toEqual(['release']);
  });
});

describe('R1 branch state', () => {
  const runR1 = async (repo: Repo, noFetch = false) => {
    const { ctx, exec } = await contextFor(repo, { noFetch });
    const [result] = await runChecks({ checks: [check('R1')], exec, ctx });
    return result;
  };

  it('passes only on 0 0', async () => {
    const r = await runR1(createTempGitRepo());
    expect(r.status).toBe('PASS');
    expect(r.evidence).toEqual({ behind: 0, ahead: 0, baseline: 'origin/main' });
  });

  it('fails with the counts when origin is ahead', async () => {
    const repo = createTempGitRepo();
    repo.commit('Second');
    repo.push('main');
    repo.git('reset', '--hard', 'HEAD~1');
    const r = await runR1(repo);
    expect(r.status).toBe('FAIL');
    expect(r.evidence).toEqual({ behind: 1, ahead: 0, baseline: 'origin/main' });
  });

  it('fails with the counts when local is ahead', async () => {
    const repo = createTempGitRepo();
    repo.commit('Local only');
    const r = await runR1(repo);
    expect(r.status).toBe('FAIL');
    expect(r.evidence).toEqual({ behind: 0, ahead: 1, baseline: 'origin/main' });
  });

  it('is NOT_RUN network when the fetch fails', async () => {
    const repo = createTempGitRepo();
    repo.git('remote', 'set-url', 'origin', path.join(repo.dir, 'does-not-exist.git'));
    const r = await runR1(repo);
    expect(r.status).toBe('NOT_RUN');
    expect(r.notRunReason).toBe('network');
  });

  it('is NOT_RUN unavailable when origin/main does not resolve', async () => {
    const r = await runR1(createTempGitRepo({ origin: false }), true);
    expect(r.status).toBe('NOT_RUN');
    expect(r.notRunReason).toBe('unavailable');
  });
});

describe('R2.version', () => {
  const versionResult = async (pkgVersion: string | null, heading: string | null) => {
    const repo = createTempGitRepo({ origin: false });
    const files: Record<string, string> = {};
    if (pkgVersion !== null) files['package.json'] = pkg(pkgVersion);
    if (heading !== null) files['CHANGELOG.md'] = changelog(heading);
    repo.write(files);
    const { ctx } = await contextFor(repo, { noFetch: true });
    return run('R2.version', ctx);
  };

  it('passes when the changelog is strictly ahead', async () => {
    const r = await versionResult('1.1.0', '## v1.2.0');
    expect(r.status).toBe('PASS');
    expect(r.evidence).toEqual({ changelogVersion: '1.2.0', packageVersion: '1.1.0' });
  });

  it.each([
    ['equal', '1.1.0', '## v1.1.0'],
    ['lower', '1.1.0', '## v1.0.5'],
    ['unparsable changelog version', '1.1.0', '## v1.x'],
    ['missing changelog heading', '1.1.0', null],
    ['missing package version', null, '## v1.2.0'],
  ])('fails on %s', async (_label, pkgVersion, heading) => {
    const r = await versionResult(pkgVersion, heading);
    expect(r.status).toBe('FAIL');
  });

  it('fails when a version is not valid semver', async () => {
    const r = await versionResult('not-a-version', '## v1.2.0');
    expect(r.status).toBe('FAIL');
    expect(r.detail).toContain('not a valid semantic version');
  });
});

describe('R2.finalized', () => {
  const finalizedResult = async (heading: string, body?: string) => {
    const repo = createTempGitRepo({ origin: false });
    repo.write({ 'package.json': pkg('1.1.0'), 'CHANGELOG.md': changelog(heading, body) });
    const { ctx } = await contextFor(repo, { noFetch: true });
    return run('R2.finalized', ctx);
  };

  it('fails when the WIP marker is present', async () => {
    const r = await finalizedResult('## v1.2.0 - **WIP; UNRELEASED**');
    expect(r.status).toBe('FAIL');
    expect(r.fix).toContain('WIP');
  });

  it('passes without notes for a finalized entry with a summary', async () => {
    const r = await finalizedResult('## v1.2.0');
    expect(r.status).toBe('PASS');
    expect(r.notes).toEqual([]);
  });

  it('adds a note and keeps PASS when there is no summary paragraph', async () => {
    const r = await finalizedResult('## v1.2.0', '- A change\n');
    expect(r.status).toBe('PASS');
    expect(r.notes).toEqual(['the top changelog entry 1.2.0 has no summary paragraph']);
  });
});

describe('R2.bump', () => {
  it('returns REVIEW with the bump, the log and the grouped changes, using one git diff', async () => {
    const repo = createTempGitRepo({ origin: false });
    repo.commit('Release 1.1.0', { 'package.json': pkg('1.1.0') });
    repo.git('tag', 'v1.1.0');
    repo.commit('Add feature', { 'src/feature.ts': 'export {};\n', 'tests/feature.test.ts': '' });
    repo.write({ 'CHANGELOG.md': changelog('## v1.2.0') });
    repo.commit('Changelog');

    const base = gitOnlyExec();
    const diffs: string[][] = [];
    const exec = {
      ...base,
      run: (command: string, args: string[], options?: never) => {
        if (args[0] === 'diff') diffs.push(args);
        return base.run(command, args, options);
      },
    };
    const { ctx } = await contextFor(repo, { noFetch: true, exec });
    const r = await run('R2.bump', ctx);

    expect(r.status).toBe('REVIEW');
    expect(r.review.length).toBeGreaterThan(0);
    expect(r.command).toBe('git log --oneline v1.1.0..HEAD');
    expect(r.evidence.latestTag).toBe('v1.1.0');
    expect(r.evidence.bump).toBe('minor');
    const commits = r.evidence.commits as string[];
    expect(commits).toHaveLength(2);
    expect(commits[0]).toMatch(/Changelog$/);
    const groups = r.evidence.groups as Record<string, string[]>;
    expect(groups.src).toEqual(['src/feature.ts']);
    expect(groups.tests).toEqual(['tests/feature.test.ts']);
    expect(groups.changelog).toEqual(['CHANGELOG.md']);
    expect(diffs).toHaveLength(1);
  });

  it('is NOT_RUN unavailable when no release tag exists', async () => {
    const repo = createTempGitRepo({ origin: false });
    const { ctx } = await contextFor(repo, { noFetch: true });
    const r = await run('R2.bump', ctx);
    expect(r.status).toBe('NOT_RUN');
    expect(r.notRunReason).toBe('unavailable');
  });
});

describe('R3 git tag gap', () => {
  const tagResult = async (tag: string | null) => {
    const repo = createTempGitRepo({ origin: false });
    repo.commit('Changelog', { 'package.json': pkg('1.1.0'), 'CHANGELOG.md': changelog('## v1.2.0') });
    if (tag !== null) repo.git('tag', tag);
    const { ctx } = await contextFor(repo, { noFetch: true });
    return run('R3', ctx);
  };

  it('passes when neither tag form exists', async () => {
    const r = await tagResult('v1.1.0');
    expect(r.status).toBe('PASS');
  });

  it.each(['1.2.0', 'v1.2.0'])('fails when the tag %s exists', async (tag) => {
    const r = await tagResult(tag);
    expect(r.status).toBe('FAIL');
    expect(r.evidence.existing).toEqual([tag]);
  });
});

describe('R4 publish access', () => {
  function npmContext(script: { exitCode?: number; stdout?: string; stderr?: string }) {
    const scratch = mkdtempSync(path.join(realpathSync(tmpdir()), 'release-r4-'));
    const exec = {
      run: () => {
        throw new Error('unexpected run');
      },
      resolveNpm: () => ({ via: 'path' }),
      runNpm: async (args: string[]) => {
        expect(args).toEqual(['whoami']);
        const stem = path.join(scratch, 'whoami');
        writeFileSync(`${stem}.stdout.log`, script.stdout ?? '');
        writeFileSync(`${stem}.stderr.log`, script.stderr ?? '');
        writeFileSync(`${stem}.log`, `${script.stdout ?? ''}${script.stderr ?? ''}`);
        return {
          exitCode: script.exitCode ?? 0,
          signal: null,
          timedOut: false,
          spawnError: null,
          stdoutPath: `${stem}.stdout.log`,
          stderrPath: `${stem}.stderr.log`,
          logPath: `${stem}.log`,
        };
      },
    };
    return { exec, repo: scratch, scratch };
  }

  it('passes with the account name', async () => {
    const r = await run('R4', npmContext({ stdout: 'mistralys\n' }));
    expect(r.status).toBe('PASS');
    expect(r.evidence.account).toBe('mistralys');
    expect(r.command).toBe('npm whoami');
  });

  it('fails on E401 with the npm login fix and an action-needed detail', async () => {
    const r = await run('R4', npmContext({ exitCode: 1, stderr: 'npm error code E401\nnpm error need auth\n' }));
    expect(r.status).toBe('FAIL');
    expect(r.fix).toBe('npm login');
    expect(r.detail).toMatch(/^action needed/);
  });

  it('fails on ENEEDAUTH', async () => {
    const r = await run('R4', npmContext({ exitCode: 1, stderr: 'npm error code ENEEDAUTH\n' }));
    expect(r.status).toBe('FAIL');
    expect(r.fix).toBe('npm login');
  });

  it('is NOT_RUN network when offline', async () => {
    const r = await run('R4', npmContext({ exitCode: 1, stderr: 'npm error code ENOTFOUND\nnpm error network request failed\n' }));
    expect(r.status).toBe('NOT_RUN');
    expect(r.notRunReason).toBe('network');
  });

  it('fails on another error and on an empty account', async () => {
    expect((await run('R4', npmContext({ exitCode: 1, stderr: 'npm error odd\n' }))).status).toBe('FAIL');
    expect((await run('R4', npmContext({ stdout: '\n' }))).status).toBe('FAIL');
  });
});

describe('R5 git working tree', () => {
  it('passes on an empty status', async () => {
    const { ctx } = await contextFor(createTempGitRepo({ origin: false }), { noFetch: true });
    const r = await run('R5', ctx);
    expect(r.status).toBe('PASS');
    expect(r.evidence.entries).toEqual([]);
  });

  it('lists dirty entries in the evidence', async () => {
    const repo = createTempGitRepo({ origin: false });
    repo.write({ 'README.md': 'changed\n', 'stray.txt': 'x\n' });
    const { ctx } = await contextFor(repo, { noFetch: true });
    const r = await run('R5', ctx);
    expect(r.status).toBe('FAIL');
    const entries = r.evidence.entries as { status: string; path: string }[];
    expect(entries.map((e) => e.path).sort()).toEqual(['README.md', 'stray.txt']);
    expect(r.detail).toContain('stray.txt');
  });

  it('sees untracked files even when the user config hides them', async () => {
    const repo = createTempGitRepo({ origin: false });
    repo.git('config', 'status.showUntrackedFiles', 'no');
    repo.write({ 'stray.txt': 'x\n' });
    const { ctx } = await contextFor(repo, { noFetch: true });
    expect((await run('R5', ctx)).status).toBe('FAIL');
  });
});
