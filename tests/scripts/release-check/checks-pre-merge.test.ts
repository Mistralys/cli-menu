import { describe, expect, it } from 'vitest';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { preMergeChecks } from '../../../scripts/lib/release-check/checks/pre-merge.js';
import { createContext } from '../../../scripts/lib/release-check/context.js';
import { assertRegistry, runChecks } from '../../../scripts/lib/release-check/runner.js';
import { createTempGitRepo, gitOnlyExec } from '../helpers/temp-git-repo.js';

const gitVersion = /(\d+)\.(\d+)/.exec(execFileSync('git', ['version'], { encoding: 'utf8' })) ?? ['', '0', '0'];
const HAS_MERGE_TREE = Number(gitVersion[1]) > 2 || (Number(gitVersion[1]) === 2 && Number(gitVersion[2]) >= 38);

function check(id: string) {
  const found = preMergeChecks.find((c) => c.id === id);
  if (found === undefined) throw new Error(id);
  return found;
}

type Repo = ReturnType<typeof createTempGitRepo>;

async function contextFor(repo: Repo, options: { noFetch?: boolean; exec?: ReturnType<typeof gitOnlyExec> } = {}) {
  const scratch = mkdtempSync(path.join(realpathSync(tmpdir()), 'premerge-scratch-'));
  const exec = options.exec ?? gitOnlyExec();
  const ctx = await createContext({ exec, repo: repo.dir, scratch, noFetch: options.noFetch, mode: 'pre-merge' });
  return { ctx, exec };
}

const run = (id: string, ctx: unknown) => check(id).run(ctx as never);

const pkg = (version: string) => JSON.stringify({ name: 'p', version });
const lock = (version: string, rootVersion = version) => JSON.stringify({ name: 'p', version, packages: { '': { name: 'p', version: rootVersion } } });
const changelog = (heading: string, body = 'Summary paragraph.\n\n- A change\n') => `# Changelog\n\n${heading}\n\n${body}\n## v1.0.0\n\n- Old\n`;

/** main with a released 1.1.0 (tagged) and a feature branch checked out. */
function featureRepo(extra: Record<string, string> = {}) {
  const repo = createTempGitRepo();
  repo.commit('Release 1.1.0', { 'package.json': pkg('1.1.0'), 'package-lock.json': lock('1.1.0'), 'CHANGELOG.md': changelog('## v1.1.0') });
  repo.git('tag', 'v1.1.0');
  repo.push('main');
  repo.git('checkout', '-b', 'feature');
  if (Object.keys(extra).length > 0) repo.commit('Feature work', extra);
  return repo;
}

describe('registry shape', () => {
  it('matches the inventory rows', () => {
    assertRegistry([
      {
        id: 'S3',
        step: 'S3',
        title: 't',
        kind: 'mechanical',
        modes: ['pre-merge'],
        run: async () => {
          throw new Error('not run');
        },
      },
      ...preMergeChecks,
    ]);
    expect(preMergeChecks.map((c) => [c.id, c.step, c.kind, c.requires, c.needs])).toEqual([
      ['M1', 'M1', 'mechanical', undefined, ['git', 'fresh-base']],
      ['M2.heading', 'M2', 'mechanical', undefined, ['git', 'base']],
      ['M2.version', 'M2', 'mechanical', undefined, ['git', 'base']],
      ['M2.tag', 'M2', 'mechanical', undefined, ['git']],
      ['M2.entry', 'M2', 'evidence', undefined, ['git', 'base']],
      ['M3.deps', 'M3', 'mechanical', undefined, undefined],
      ['M3.exit', 'M3', 'mechanical', undefined, undefined],
      ['M3.sigint', 'M3', 'evidence', undefined, ['git', 'base']],
      ['M3.tests', 'M3', 'evidence', undefined, ['git', 'base']],
      ['M3.docs', 'M3', 'evidence', undefined, ['git', 'base']],
      ['M4', 'M4', 'mechanical', 'S3', ['git']],
    ]);
    for (const c of preMergeChecks) expect(c.modes).toEqual(['pre-merge']);
  });
});

describe('M1 merge-readiness', () => {
  const runM1 = async (repo: Repo, noFetch = false) => {
    const { ctx, exec } = await contextFor(repo, { noFetch });
    const [result] = await runChecks({ checks: [check('M1')], exec, ctx });
    return result;
  };

  it.skipIf(!HAS_MERGE_TREE)('passes on a clean merge and notes a branch that is behind', async () => {
    const repo = featureRepo({ 'feature.txt': 'f\n' });
    repo.git('checkout', 'main');
    repo.commit('Upstream moved', { 'other.txt': 'o\n' });
    repo.push('main');
    repo.git('checkout', 'feature');
    const r = await runM1(repo);
    expect(r.status).toBe('PASS');
    expect(r.evidence).toMatchObject({ baseline: 'origin/main', behind: 1, ahead: 1, conflicts: [] });
    expect(r.notes).toEqual([expect.stringContaining('integrate upstream')]);
  });

  it.skipIf(!HAS_MERGE_TREE)('notes that there is nothing to merge when ahead is 0', async () => {
    const r = await runM1(featureRepo());
    expect(r.status).toBe('PASS');
    expect(r.notes).toEqual([expect.stringContaining('nothing to merge')]);
  });

  it.skipIf(!HAS_MERGE_TREE)('fails with the conflicting files', async () => {
    const repo = featureRepo({ 'a.txt': 'branch\n' });
    repo.git('checkout', 'main');
    repo.commit('Upstream a', { 'a.txt': 'main\n' });
    repo.push('main');
    repo.git('checkout', 'feature');
    const r = await runM1(repo);
    expect(r.status).toBe('FAIL');
    expect(r.evidence.conflicts).toEqual(['a.txt']);
    expect(r.evidence.baseline).toBe('origin/main');
  });

  it('is NOT_RUN network when the fetch fails', async () => {
    const repo = featureRepo();
    repo.git('remote', 'set-url', 'origin', path.join(repo.dir, 'nowhere.git'));
    const r = await runM1(repo);
    expect(r.status).toBe('NOT_RUN');
    expect(r.notRunReason).toBe('network');
  });

  it('is NOT_RUN unavailable when origin/main does not resolve', async () => {
    const r = await runM1(createTempGitRepo({ origin: false }), true);
    expect(r.status).toBe('NOT_RUN');
    expect(r.notRunReason).toBe('unavailable');
  });

  it('is NOT_RUN unavailable on git older than 2.38, naming the version', async () => {
    const repo = featureRepo();
    const { ctx } = await contextFor(repo, { noFetch: true });
    const git = { ...ctx.git, version: async () => ({ raw: 'git version 2.37.1', major: 2, minor: 37, patch: 1 }) };
    const r = await run('M1', { ...ctx, git });
    expect(r.status).toBe('NOT_RUN');
    expect(r.notRunReason).toBe('unavailable');
    expect(r.detail).toContain('2.37');
  });

  it('is NOT_RUN unavailable when merge-tree fails with an exit code above 1', async () => {
    const repo = featureRepo();
    const { ctx } = await contextFor(repo, { noFetch: true });
    const { GitError } = await import('../../../scripts/lib/git.js');
    const git = {
      ...ctx.git,
      version: async () => ({ raw: 'git version 2.45.0', major: 2, minor: 45, patch: 0 }),
      mergeTreeConflicts: async () => {
        throw new GitError('git merge-tree failed with exit code 128', { args: ['merge-tree'], exitCode: 128, stderr: '' });
      },
    };
    const r = await run('M1', { ...ctx, git });
    expect(r.status).toBe('NOT_RUN');
    expect(r.notRunReason).toBe('unavailable');
    expect(r.detail).toContain('exit code 128');
  });
});

describe('M2.heading', () => {
  const heading = async (head: string, body?: string, tag = 'v1.1.0') => {
    const repo = featureRepo();
    repo.write({ 'CHANGELOG.md': changelog(head, body) });
    if (tag !== 'v1.1.0') repo.git('tag', tag);
    const { ctx } = await contextFor(repo, { noFetch: true });
    return run('M2.heading', ctx);
  };

  it('row 1: WIP and ahead passes', async () => {
    const r = await heading('## v1.2.0 - **WIP; UNRELEASED**');
    expect(r.status).toBe('PASS');
    expect(r.evidence).toEqual({ version: '1.2.0', latestTag: 'v1.1.0', wip: true, summary: true, row: 'wip-ahead' });
    expect(r.notes).toEqual([]);
  });

  it('row 2: finalized and ahead passes with a note', async () => {
    const r = await heading('## v1.2.0');
    expect(r.status).toBe('PASS');
    expect(r.evidence.row).toBe('finalized-ahead');
    expect(r.notes[0]).toContain('finalized ahead of release');
  });

  it('row 3: no marker and no summary fails', async () => {
    const r = await heading('## v1.2.0', '- A change\n');
    expect(r.status).toBe('FAIL');
    expect(r.evidence.row).toBe('unfinalized');
    expect(r.fix).toMatch(/marker/);
  });

  it('row 4: not ahead of the tag fails, WIP or not', async () => {
    const equal = await heading('## v1.1.0 - **WIP; UNRELEASED**');
    expect(equal.status).toBe('FAIL');
    expect(equal.evidence.row).toBe('not-ahead');
  });

  it('uses the highest semver tag merged into HEAD, not the nearest tag', async () => {
    const repo = featureRepo();
    repo.commit('Later commit');
    repo.git('tag', 'v0.9.0'); // nearest tag by topology, but lower
    repo.git('tag', 'nightly'); // non-semver
    repo.write({ 'CHANGELOG.md': changelog('## v1.2.0 - **WIP; UNRELEASED**') });
    const { ctx } = await contextFor(repo, { noFetch: true });
    const r = await run('M2.heading', ctx);
    expect(r.evidence.latestTag).toBe('v1.1.0');
    expect(r.status).toBe('PASS');
  });

  it('fails when the changelog has no version heading', async () => {
    const repo = featureRepo();
    repo.write({ 'CHANGELOG.md': '# Changelog\n' });
    const { ctx } = await contextFor(repo, { noFetch: true });
    expect((await run('M2.heading', ctx)).status).toBe('FAIL');
  });
});

describe('M2.version', () => {
  const versionResult = async (committed: Record<string, string> | null, working?: Record<string, string>) => {
    const repo = featureRepo(committed ?? {});
    if (working !== undefined) repo.write(working);
    const { ctx } = await contextFor(repo, { noFetch: true });
    return run('M2.version', ctx);
  };

  it('passes when nothing changed', async () => {
    expect((await versionResult(null)).status).toBe('PASS');
  });

  it.each([
    ['package.json version', { 'package.json': pkg('1.2.0') }],
    ['package-lock.json version', { 'package-lock.json': lock('1.2.0', '1.1.0') }],
    ['package-lock.json packages[""].version', { 'package-lock.json': lock('1.1.0', '1.2.0') }],
  ])('fails on a committed bump of %s and names both files in the fix', async (_label, files) => {
    const r = await versionResult(files);
    expect(r.status).toBe('FAIL');
    expect(r.fix).toContain('package.json');
    expect(r.fix).toContain('package-lock.json');
    expect(r.detail).not.toContain('fixed in the working tree');
  });

  it('says the fix is in the working tree when only the committed history bumps', async () => {
    const r = await versionResult(
      { 'package.json': pkg('1.2.0'), 'package-lock.json': lock('1.2.0') },
      { 'package.json': pkg('1.1.0'), 'package-lock.json': lock('1.1.0') },
    );
    expect(r.status).toBe('FAIL');
    expect(r.detail).toContain('fixed in the working tree, needs a commit');
  });

  it('fails on a working-tree-only bump', async () => {
    const r = await versionResult(null, { 'package.json': pkg('1.2.0') });
    expect(r.status).toBe('FAIL');
    expect(r.detail).toContain('uncommitted');
    expect(r.evidence.workingTreeOnly).toEqual(['packageVersion']);
  });
});

describe('M2.tag', () => {
  it.each(['1.2.0', 'v1.2.0'])('fails when the tag %s exists for the entry version', async (tag) => {
    const repo = featureRepo({ 'CHANGELOG.md': changelog('## v1.2.0 - **WIP; UNRELEASED**') });
    repo.git('tag', tag);
    const { ctx } = await contextFor(repo, { noFetch: true });
    expect((await run('M2.tag', ctx)).status).toBe('FAIL');
  });

  it('passes without a tag for the entry version', async () => {
    const repo = featureRepo({ 'CHANGELOG.md': changelog('## v1.2.0 - **WIP; UNRELEASED**') });
    const { ctx } = await contextFor(repo, { noFetch: true });
    expect((await run('M2.tag', ctx)).status).toBe('PASS');
  });
});

describe('M2.entry', () => {
  const entryResult = async (files: Record<string, string>) => {
    const repo = featureRepo(files);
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
    diffs.length = 0;
    const result = await run('M2.entry', ctx);
    return { result, diffs };
  };

  it('passes on a docs-only change', async () => {
    const { result } = await entryResult({ 'docs/guide.md': 'x\n' });
    expect(result.status).toBe('PASS');
  });

  it('returns REVIEW with questions on a src change, using one git diff', async () => {
    const { result, diffs } = await entryResult({ 'src/a.ts': 'export {};\n' });
    expect(result.status).toBe('REVIEW');
    expect(result.review).toHaveLength(2);
    expect(result.evidence.srcFiles).toEqual(['src/a.ts']);
    expect(result.evidence.changelogInDiff).toBe(false);
    expect(diffs).toHaveLength(1);
  });

  it('returns REVIEW when a dependencies field changed', async () => {
    const { result } = await entryResult({ 'package.json': JSON.stringify({ name: 'p', version: '1.1.0', dependencies: { x: '1' } }) });
    expect(result.status).toBe('REVIEW');
  });
});

describe('M4 branch hygiene', () => {
  it('passes on a clean branch', async () => {
    const { ctx } = await contextFor(featureRepo(), { noFetch: true });
    const r = await run('M4', ctx);
    expect(r.status).toBe('PASS');
    expect(r.notes).toEqual([]);
  });

  it('fails on a tracked dist file', async () => {
    const { ctx } = await contextFor(featureRepo({ 'dist/index.js': '' }), { noFetch: true });
    const r = await run('M4', ctx);
    expect(r.status).toBe('FAIL');
    expect(r.evidence.trackedDist).toEqual(['dist/index.js']);
  });

  it('fails on a tracked tarball in the diff', async () => {
    const { ctx } = await contextFor(featureRepo({ 'pkg-1.2.0.tgz': 'x' }), { noFetch: true });
    const r = await run('M4', ctx);
    expect(r.status).toBe('FAIL');
    expect(r.evidence.trackedTarballs).toEqual(['pkg-1.2.0.tgz']);
  });

  it('notes the uncommitted changes and the uncommitted skill file', async () => {
    const skill = '.claude/skills/release-check/SKILL.md';
    const repo = featureRepo({ [skill]: 'v1\n' });
    writeFileSync(path.join(repo.dir, skill), 'v2\n');
    repo.write({ 'scratch.txt': 'x\n' });
    const { ctx } = await contextFor(repo, { noFetch: true });
    const r = await run('M4', ctx);
    expect(r.status).toBe('PASS');
    expect(r.notes.some((n) => n.includes('not part of the merge') && n.includes('scratch.txt'))).toBe(true);
    expect(r.notes.some((n) => n.includes('the skill file itself is uncommitted'))).toBe(true);
  });

  it('notes log and image files in the diff', async () => {
    const { ctx } = await contextFor(featureRepo({ 'debug.log': 'x', 'shot.png': 'x', 'src/ok.ts': '' }), { noFetch: true });
    const r = await run('M4', ctx);
    expect(r.status).toBe('PASS');
    expect(r.notes).toEqual([expect.stringMatching(/debug\.log.*shot\.png|shot\.png.*debug\.log/)]);
  });

  it('skips the diff scan with a note when origin/main does not resolve', async () => {
    const repo = createTempGitRepo({ origin: false });
    const { ctx } = await contextFor(repo, { noFetch: true });
    const r = await run('M4', ctx);
    expect(r.status).toBe('PASS');
    expect(r.notes).toEqual([expect.stringContaining('does not resolve')]);
  });
});

describe('M3.deps', () => {
  it('passes when dependencies is empty or absent', async () => {
    const { ctx } = await contextFor(featureRepo({ 'package.json': JSON.stringify({ name: 'p', version: '1.1.0', dependencies: {} }) }), { noFetch: true });
    expect((await run('M3.deps', ctx)).status).toBe('PASS');
    const { ctx: bare } = await contextFor(featureRepo(), { noFetch: true });
    expect((await run('M3.deps', bare)).status).toBe('PASS');
  });

  it('fails when dependencies is non-empty', async () => {
    const { ctx } = await contextFor(featureRepo({ 'package.json': JSON.stringify({ name: 'p', version: '1.1.0', dependencies: { left: '1' } }) }), { noFetch: true });
    const r = await run('M3.deps', ctx);
    expect(r.status).toBe('FAIL');
    expect(r.evidence.dependencies).toEqual(['left']);
  });
});

describe('M3.exit', () => {
  it('fails with file:line hits for a code-line process.exit', async () => {
    const { ctx } = await contextFor(featureRepo({ 'src/deep/a.ts': 'export {};\nprocess.exit(1);\n' }), { noFetch: true });
    const r = await run('M3.exit', ctx);
    expect(r.status).toBe('FAIL');
    expect(r.detail).toContain('src/deep/a.ts:2');
    expect(r.evidence.hits).toEqual([{ file: 'src/deep/a.ts', line: 2, text: 'process.exit(1);' }]);
  });

  it('passes when only comment lines mention process.exit', async () => {
    const { ctx } = await contextFor(featureRepo({ 'src/a.ts': '/**\n * Never calls process.exit(1).\n */\n// process.exit(2)\nexport {};\n' }), { noFetch: true });
    expect((await run('M3.exit', ctx)).status).toBe('PASS');
  });

  it('fails when src does not exist', async () => {
    const { ctx } = await contextFor(featureRepo(), { noFetch: true });
    expect((await run('M3.exit', ctx)).status).toBe('FAIL');
  });
});

describe('M3 evidence checks', () => {
  const evidenceResult = async (id: string, files: Record<string, string>) => {
    const repo = featureRepo(files);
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
    diffs.length = 0;
    const result = await run(id, ctx);
    return { result, diffs, ctx };
  };

  it('M3.sigint passes without a changed src file', async () => {
    const { result } = await evidenceResult('M3.sigint', { 'docs/a.md': 'x\n' });
    expect(result.status).toBe('PASS');
  });

  it('M3.sigint returns REVIEW with the per-file pattern hits', async () => {
    const { result, diffs } = await evidenceResult('M3.sigint', { 'src/a.ts': 'process.on("SIGINT", f);\n', 'src/b.ts': 'export {};\n' });
    expect(result.status).toBe('REVIEW');
    expect(result.evidence.lineHits).toEqual({ 'src/a.ts': [{ line: 1, text: 'process.on("SIGINT", f);' }], 'src/b.ts': [] });
    expect(diffs).toHaveLength(1);
  });

  it('M3.tests passes when every changed source has a changed mirror test', async () => {
    const { result } = await evidenceResult('M3.tests', { 'src/a.ts': 'export {};\n', 'tests/a.test.ts': 'x\n' });
    expect(result.status).toBe('PASS');
  });

  it('M3.tests passes when no source changed', async () => {
    const { result } = await evidenceResult('M3.tests', { 'docs/a.md': 'x\n' });
    expect(result.status).toBe('PASS');
  });

  it('M3.tests returns REVIEW for missing mirrors and lists the other changed tests', async () => {
    const { result } = await evidenceResult('M3.tests', { 'src/a.ts': 'export {};\n', 'tests/other.test.ts': 'x\n' });
    expect(result.status).toBe('REVIEW');
    expect(result.evidence.missingMirrors).toEqual(['src/a.ts']);
    expect(result.evidence.otherChangedTests).toEqual(['tests/other.test.ts']);
  });

  it('M3.tests returns REVIEW for an existing but unchanged mirror', async () => {
    const repo = featureRepo({ 'src/a.ts': 'export {};\n', 'tests/a.test.ts': 'x\n' });
    repo.git('checkout', 'main');
    repo.git('merge', '--ff-only', 'feature');
    repo.push('main');
    repo.git('checkout', 'feature');
    repo.commit('Change source', { 'src/a.ts': 'export const a = 1;\n' });
    const { ctx } = await contextFor(repo, { noFetch: true });
    const r = await run('M3.tests', ctx);
    expect(r.status).toBe('REVIEW');
    expect(r.evidence.unchangedMirrors).toEqual(['src/a.ts']);
  });

  it('M3.docs passes without src or dependency changes', async () => {
    const { result } = await evidenceResult('M3.docs', { 'docs/a.md': 'x\n' });
    expect(result.status).toBe('PASS');
  });

  it('M3.docs returns REVIEW with grouped evidence', async () => {
    const { result, diffs } = await evidenceResult('M3.docs', {
      'src/new.ts': 'export {};\n',
      'README.md': 'r\n',
      'docs/agents/project-manifest/file-tree.md': 'm\n',
      'package.json': JSON.stringify({ name: 'p', version: '1.1.0', devDependencies: { x: '1' } }),
    });
    expect(result.status).toBe('REVIEW');
    expect(result.evidence).toMatchObject({
      srcAdded: ['src/new.ts'],
      srcChanged: [],
      readmeChanged: true,
      manifestDocsChanged: ['docs/agents/project-manifest/file-tree.md'],
      dependencyChanges: [{ field: 'devDependencies', change: 'added' }],
    });
    expect(diffs).toHaveLength(1);
  });

  it('M3.docs returns REVIEW for a dependency change alone', async () => {
    const { result } = await evidenceResult('M3.docs', { 'package.json': JSON.stringify({ name: 'p', version: '1.1.0', dependencies: { x: '1' } }) });
    expect(result.status).toBe('REVIEW');
  });
});
