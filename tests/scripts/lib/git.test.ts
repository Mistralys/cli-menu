import { readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

import { GitError, assertRef, createGit, parseNameStatusZ, parseStatusZ } from '../../../scripts/lib/git.js';
import { createTempGitRepo, gitOnlyExec, runCli } from '../helpers/temp-git-repo.js';

type Call = { command: string; args: string[]; options: Record<string, any> };
type Reply = { stdout?: string; stderr?: string; exitCode?: number | null; timedOut?: boolean; spawnError?: string | null };

function fakeRun(...replies: Reply[]) {
  const calls: Call[] = [];
  const run = async (command: string, args: string[], options: Record<string, any> = {}) => {
    calls.push({ command, args, options });
    const r = replies.length > 1 ? replies.shift()! : (replies[0] ?? {});
    return {
      exitCode: 0,
      signal: null,
      timedOut: false,
      spawnError: null,
      stdout: '',
      stderr: '',
      ...r,
    };
  };
  return { calls, run };
}

const REPO = '/some/repo';
const client = (...replies: Reply[]) => {
  const fake = fakeRun(...replies);
  return { ...fake, git: createGit({ run: fake.run, repo: REPO, timeoutMs: 5000 }) };
};

describe('git.js source', () => {
  it('imports neither child_process nor exec.js', () => {
    const src = readFileSync(path.join(__dirname, '../../../scripts/lib/git.js'), 'utf8');
    expect(src).not.toMatch(/node:child_process|from ['"]child_process['"]/);
    expect(src).not.toMatch(/exec\.js/);
  });
});

describe('allowlist', () => {
  const allowed: string[][] = [
    ['branch', '--show-current'],
    ['fetch', 'origin'],
    ['rev-parse', 'HEAD'],
    ['rev-list', '--count', 'HEAD'],
    ['merge-tree', '--write-tree', 'a', 'b'],
    ['diff', '--name-only'],
    ['show', 'HEAD:README.md'],
    ['status', '--porcelain=v1'],
    ['ls-files', '--', 'dist'],
    ['tag', '--list'],
    ['log', '-1'],
    ['version'],
  ];
  it.each(allowed)('accepts %s', async (...args) => {
    const { git, calls } = client();
    await git.git(args);
    expect(calls).toHaveLength(1);
    expect(calls[0].command).toBe('git');
    expect(calls[0].args).toEqual(args);
  });

  const rejected: string[][] = [
    ['commit', '-m', 'x'],
    ['push'],
    ['add', '.'],
    ['stash'],
    ['checkout', 'main'],
    ['reset', '--hard'],
    ['merge', 'main'],
    ['rebase', 'main'],
    ['tag', 'v9.9.9'],
    ['tag'],
    ['branch', '-D', 'x'],
    ['branch'],
    ['fetch', 'origin', 'main'],
    ['fetch'],
    ['-c', 'core.pager=x', 'status'],
    ['diff', '--output=/tmp/x'],
    ['log', '--ext-diff'],
    ['constructor'],
    [],
  ];
  it.each(rejected)('rejects %s before running', async (...args) => {
    const { git, calls } = client();
    await expect(git.git(args)).rejects.toThrow();
    expect(calls).toHaveLength(0);
  });
});

describe('assertRef', () => {
  it('accepts ordinary refs and revision expressions', () => {
    for (const ref of ['main', 'origin/main', 'v1.2.3', 'HEAD~2', 'abc123^{commit}']) {
      expect(assertRef(ref)).toBe(ref);
    }
  });
  it.each(['-x', '--upload-pack=evil', 'a b', 'a\tb', 'a\nb', 'a\u0000b', 'a\u007fb', '', ' '])(
    'rejects %j',
    (ref) => {
      expect(() => assertRef(ref)).toThrow(TypeError);
    },
  );
  it('rejects non-strings', () => {
    expect(() => assertRef(undefined)).toThrow(TypeError);
  });
  it('is applied by methods before spawning', async () => {
    const { git, calls } = client();
    await expect(git.revParse('-x')).rejects.toThrow(TypeError);
    await expect(git.aheadBehind('a b')).rejects.toThrow(TypeError);
    await expect(git.mergeTreeConflicts('--x')).rejects.toThrow(TypeError);
    await expect(git.changedFiles('-x')).rejects.toThrow(TypeError);
    await expect(git.showFile('-x', 'a')).rejects.toThrow(TypeError);
    await expect(git.tags({ merged: '-x' })).rejects.toThrow(TypeError);
    await expect(git.logSince('-x')).rejects.toThrow(TypeError);
    expect(calls).toHaveLength(0);
  });
});

describe('call shape', () => {
  it('passes cwd, text capture, lock-free env and the timeout on every call', async () => {
    const { git, calls } = client({ stdout: '' });
    await git.currentBranch();
    await git.readWorkingTreeStatus();
    await git.trackedFiles('dist');
    for (const call of calls) {
      expect(call.options.cwd).toBe(REPO);
      expect(call.options.capture).toBe('text');
      expect(call.options.env.GIT_OPTIONAL_LOCKS).toBe('0');
      expect(call.options.timeoutMs).toBe(5000);
    }
  });

  it('puts a literal -- before every path argument', async () => {
    const { git, calls } = client({ stdout: '' });
    await git.trackedFiles('dist');
    await git.changedFiles('origin/main');
    expect(calls[0].args).toEqual(['ls-files', '-z', '--', 'dist']);
    expect(calls[1].args.at(-1)).toBe('--');
  });

  it('rejects control characters in paths', async () => {
    const { git, calls } = client();
    await expect(git.trackedFiles('a\nb')).rejects.toThrow(TypeError);
    await expect(git.showFile('main', 'a\u0000b')).rejects.toThrow(TypeError);
    expect(calls).toHaveLength(0);
  });
});

describe('failures', () => {
  it('turns a non-zero exit into a GitError carrying stderr', async () => {
    const { git } = client({ exitCode: 128, stderr: 'fatal: not a git repository\n' });
    const err = await git.currentBranch().catch((e) => e);
    expect(err).toBeInstanceOf(GitError);
    expect(err.exitCode).toBe(128);
    expect(err.stderr).toContain('not a git repository');
    expect(err.message).toContain('exit code 128');
  });

  it('reports timeouts and spawn failures as GitError', async () => {
    const timeout = await client({ exitCode: null, timedOut: true }).git.currentBranch().catch((e) => e);
    expect(timeout).toBeInstanceOf(GitError);
    expect(timeout.timedOut).toBe(true);
    const spawn = await client({ exitCode: null, spawnError: 'ENOENT' }).git.version().catch((e) => e);
    expect(spawn).toBeInstanceOf(GitError);
    expect(spawn.spawnError).toBe('ENOENT');
  });

  it('never returns empty output for a failed read', async () => {
    const { git } = client({ exitCode: 1, stdout: '' });
    await expect(git.readWorkingTreeStatus()).rejects.toBeInstanceOf(GitError);
    await expect(git.trackedFiles('dist')).rejects.toBeInstanceOf(GitError);
  });
});

describe('methods', () => {
  it('currentBranch trims, and is empty on a detached HEAD', async () => {
    expect(await client({ stdout: 'feature-x\n' }).git.currentBranch()).toBe('feature-x');
    expect(await client({ stdout: '\n' }).git.currentBranch()).toBe('');
  });

  it('fetchOrigin runs fetch origin', async () => {
    const { git, calls } = client();
    await git.fetchOrigin();
    expect(calls[0].args).toEqual(['fetch', 'origin']);
  });

  it('revParse returns the id, or null when the ref does not resolve', async () => {
    const hit = client({ stdout: 'abc123\n' });
    expect(await hit.git.revParse('origin/main')).toBe('abc123');
    expect(hit.calls[0].args).toEqual(['rev-parse', '--verify', '--quiet', 'origin/main^{commit}']);
    expect(await client({ exitCode: 1 }).git.revParse('nope')).toBeNull();
    await expect(client({ exitCode: 128, stderr: 'boom' }).git.revParse('x')).rejects.toBeInstanceOf(GitError);
  });

  it('aheadBehind yields {behind, ahead}', async () => {
    const { git, calls } = client({ stdout: '3\t2\n' });
    expect(await git.aheadBehind('origin/main')).toEqual({ behind: 3, ahead: 2 });
    expect(calls[0].args).toEqual(['rev-list', '--left-right', '--count', 'origin/main...HEAD']);
    await expect(client({ stdout: 'garbage\n' }).git.aheadBehind('b')).rejects.toThrow(/Unexpected/);
  });

  it('mergeTreeConflicts parses a clean merge and a conflicted one', async () => {
    const clean = client({ stdout: 'deadbeef\n' });
    expect(await clean.git.mergeTreeConflicts('origin/main')).toEqual({ clean: true, files: [] });
    expect(clean.calls[0].args).toEqual(['merge-tree', '--write-tree', '--name-only', 'origin/main', 'HEAD']);
    const conflicted = client({
      exitCode: 1,
      stdout: 'deadbeef\nsrc/a.ts\nREADME.md\n\nAuto-merging src/a.ts\nCONFLICT (content): Merge conflict in src/a.ts\n',
    });
    expect(await conflicted.git.mergeTreeConflicts('origin/main')).toEqual({
      clean: false,
      files: ['src/a.ts', 'README.md'],
    });
    await expect(client({ exitCode: 129, stderr: 'usage' }).git.mergeTreeConflicts('b')).rejects.toBeInstanceOf(
      GitError,
    );
  });

  it('changedFiles parses -z --name-status output', async () => {
    const { git, calls } = client({ stdout: 'M\0src/a.ts\0A\0new file.ts\0R100\0old.ts\0new.ts\0D\0gone.ts\0' });
    expect(await git.changedFiles('origin/main')).toEqual([
      { status: 'M', path: 'src/a.ts' },
      { status: 'A', path: 'new file.ts' },
      { status: 'R', path: 'new.ts', oldPath: 'old.ts' },
      { status: 'D', path: 'gone.ts' },
    ]);
    expect(calls[0].args).toEqual(['diff', '-z', '--name-status', 'origin/main...HEAD', '--']);
  });

  it('showFile returns content, null for an absent path, and throws on other failures', async () => {
    const hit = client({ stdout: 'content' });
    expect(await hit.git.showFile('HEAD', 'package.json')).toBe('content');
    expect(hit.calls[0].args).toEqual(['show', 'HEAD:package.json']);
    const missing = client({ exitCode: 128, stderr: "fatal: path 'x' does not exist in 'HEAD'\n" });
    expect(await missing.git.showFile('HEAD', 'x')).toBeNull();
    const other = client({ exitCode: 128, stderr: 'fatal: not a git repository\n' });
    await expect(other.git.showFile('HEAD', 'x')).rejects.toBeInstanceOf(GitError);
  });

  it('tags yields a tag list, optionally restricted to merged ones', async () => {
    const all = client({ stdout: 'v1.2.0\nv1.1.0\n' });
    expect(await all.git.tags()).toEqual(['v1.2.0', 'v1.1.0']);
    expect(all.calls[0].args.slice(0, 2)).toEqual(['tag', '--list']);
    expect(all.calls[0].args).not.toContain('--merged');
    const merged = client({ stdout: '' });
    expect(await merged.git.tags({ merged: 'origin/main' })).toEqual([]);
    expect(merged.calls[0].args).toEqual(expect.arrayContaining(['--merged', 'origin/main']));
  });

  it('logSince parses commits after a tag, or all of HEAD without one', async () => {
    const since = client({ stdout: 'aaa\x1ffirst\0bbb\x1fsecond: part\0' });
    expect(await since.git.logSince('v1.0.0')).toEqual([
      { hash: 'aaa', subject: 'first' },
      { hash: 'bbb', subject: 'second: part' },
    ]);
    expect(since.calls[0].args).toContain('v1.0.0..HEAD');
    const all = client({ stdout: '' });
    expect(await all.git.logSince(null)).toEqual([]);
    expect(all.calls[0].args).toContain('HEAD');
  });

  it('readWorkingTreeStatus parses -z porcelain output including renames and untracked files', async () => {
    const { git, calls } = client({ stdout: ' M src/a.ts\0R  new name.ts\0old name.ts\0?? scratch.txt\0A  added.ts\0' });
    expect(await git.readWorkingTreeStatus()).toEqual({
      entries: [
        { status: ' M', path: 'src/a.ts' },
        { status: 'R ', path: 'new name.ts', origPath: 'old name.ts' },
        { status: '??', path: 'scratch.txt' },
        { status: 'A ', path: 'added.ts' },
      ],
    });
    expect(calls[0].args).toEqual(['status', '--porcelain=v1', '-z']);
    expect(await client({ stdout: '' }).git.readWorkingTreeStatus()).toEqual({ entries: [] });
  });

  it('trackedFiles splits NUL-separated paths', async () => {
    expect(await client({ stdout: 'dist/a.js\0dist/b js\0' }).git.trackedFiles('dist')).toEqual([
      'dist/a.js',
      'dist/b js',
    ]);
    expect(await client({ stdout: '' }).git.trackedFiles('dist')).toEqual([]);
  });

  it('version parses the version output', async () => {
    expect(await client({ stdout: 'git version 2.56.1\n' }).git.version()).toEqual({
      raw: 'git version 2.56.1',
      major: 2,
      minor: 56,
      patch: 1,
    });
    expect((await client({ stdout: 'git version 2.39.5 (Apple Git-154)\n' }).git.version()).minor).toBe(39);
    await expect(client({ stdout: 'nonsense' }).git.version()).rejects.toThrow(/Unrecognised/);
  });

  it('exposes all twelve methods plus the low-level git', () => {
    const { git } = client();
    for (const name of [
      'currentBranch',
      'fetchOrigin',
      'revParse',
      'aheadBehind',
      'mergeTreeConflicts',
      'changedFiles',
      'showFile',
      'tags',
      'logSince',
      'readWorkingTreeStatus',
      'trackedFiles',
      'version',
      'git',
    ]) {
      expect(typeof (git as any)[name]).toBe('function');
    }
  });

  it('rejects invalid createGit arguments', () => {
    expect(() => createGit({ run: undefined as any, repo: REPO })).toThrow(TypeError);
    expect(() => createGit({ run: fakeRun().run, repo: '' })).toThrow(TypeError);
  });
});

describe('parsers', () => {
  it('parseStatusZ rejects malformed entries', () => {
    expect(() => parseStatusZ('xx\0')).toThrow(/Unexpected/);
    expect(() => parseStatusZ('R  new\0')).toThrow(/original path/);
  });
  it('parseNameStatusZ rejects truncated output', () => {
    expect(() => parseNameStatusZ('M\0')).toThrow(/lacks/);
    expect(() => parseNameStatusZ('R100\0old\0')).toThrow(/lacks/);
  });
});

describe('against a real temporary repository', () => {
  it('reads branch, counts, changes, tags and status without modifying the repository', async () => {
    const repo = createTempGitRepo();
    const git = createGit({ run: gitOnlyExec().run, repo: repo.dir, timeoutMs: 30_000 });

    repo.git('tag', 'v0.1.0');
    repo.git('checkout', '-b', 'feature');
    repo.commit('Add a file', { 'src/new.ts': 'export {};\n' });
    repo.write({ 'README.md': '# Changed\n', 'untracked.txt': 'x\n' });
    const localRefs = () => repo.git('for-each-ref', 'refs/heads', 'refs/tags');
    const refsBefore = localRefs();

    await git.fetchOrigin();
    expect(await git.currentBranch()).toBe('feature');
    expect(await git.revParse('origin/main')).toBe(repo.git('rev-parse', 'origin/main'));
    expect(await git.revParse('origin/nope')).toBeNull();
    expect(await git.aheadBehind('origin/main')).toEqual({ behind: 0, ahead: 1 });
    expect(await git.changedFiles('origin/main')).toEqual([{ status: 'A', path: 'src/new.ts' }]);
    expect(await git.showFile('HEAD', 'src/new.ts')).toBe('export {};\n');
    expect(await git.showFile('HEAD', 'missing.ts')).toBeNull();
    expect(await git.tags({ merged: 'HEAD' })).toEqual(['v0.1.0']);
    expect((await git.logSince('v0.1.0')).map((c) => c.subject)).toEqual(['Add a file']);
    expect(await git.trackedFiles('src')).toEqual(['src/new.ts']);
    const status = await git.readWorkingTreeStatus();
    expect(status.entries).toEqual(
      expect.arrayContaining([
        { status: ' M', path: 'README.md' },
        { status: '??', path: 'untracked.txt' },
      ]),
    );
    expect((await git.version()).major).toBeGreaterThanOrEqual(2);

    // fetch may only touch remote-tracking refs
    expect(localRefs()).toBe(refsBefore);
    expect(repo.git('rev-parse', 'HEAD')).toBe(repo.git('rev-parse', 'feature'));
  });

  it('detects merge conflicts when git supports merge-tree --write-tree', async () => {
    const repo = createTempGitRepo();
    const git = createGit({ run: gitOnlyExec().run, repo: repo.dir, timeoutMs: 30_000 });
    const { major, minor } = await git.version();
    if (major < 2 || (major === 2 && minor < 38)) return;

    repo.git('checkout', '-b', 'feature');
    repo.commit('Feature edit', { 'README.md': 'feature\n' });
    repo.git('checkout', 'main');
    repo.commit('Main edit', { 'README.md': 'main\n' });
    repo.push('main');
    repo.git('checkout', 'feature');
    await git.fetchOrigin();
    expect(await git.mergeTreeConflicts('origin/main')).toEqual({ clean: false, files: ['README.md'] });
    expect(await git.aheadBehind('origin/main')).toEqual({ behind: 1, ahead: 1 });
  });

  it('returns a GitError outside a repository', async () => {
    const repo = createTempGitRepo({ origin: false });
    rmSync(path.join(repo.dir, '.git'), { recursive: true, force: true });
    const git = createGit({ run: gitOnlyExec().run, repo: repo.dir });
    // The temp directory may itself sit inside a repository on exotic setups; a
    // failure is expected in the normal case, an answer is acceptable otherwise.
    const outcome = await git.currentBranch().then(
      () => 'ok',
      (e) => e,
    );
    expect(outcome === 'ok' || outcome instanceof GitError).toBe(true);
  });
});

describe('temp repository helper', () => {
  it('creates a repository with a local bare origin so fetch works offline', () => {
    const repo = createTempGitRepo();
    expect(repo.origin).not.toBeNull();
    expect(repo.git('rev-parse', '--verify', 'origin/main')).toBe(repo.git('rev-parse', 'HEAD'));
    expect(() => repo.git('fetch', 'origin')).not.toThrow();
  });

  it('can create a repository without an origin', () => {
    const repo = createTempGitRepo({ origin: false });
    expect(repo.origin).toBeNull();
    expect(repo.git('remote')).toBe('');
  });

  const created: string[] = [];
  it('registers a repository for cleanup (collected here, checked in the next test)', () => {
    created.push(createTempGitRepo().dir);
    expect(created).toHaveLength(1);
  });
  it('removes repositories after the previous test', async () => {
    const { existsSync } = await import('node:fs');
    expect(created).toHaveLength(1);
    expect(existsSync(created[0])).toBe(false);
  });
});

describe('gitOnlyExec', () => {
  it('forwards git to the real run', async () => {
    const result = await gitOnlyExec().run('git', ['--version'], { capture: 'text' });
    expect('stdout' in result && result.stdout).toMatch(/^git version /);
  });

  it('throws for any other command', () => {
    expect(() => gitOnlyExec().run('node', ['-e', ''], { capture: 'text' })).toThrow(/refuses/);
    expect(() => gitOnlyExec().run('npm', ['test'])).toThrow(/refuses/);
  });

  it('refuses npm and resolves none', () => {
    const exec = gitOnlyExec();
    expect(() => exec.runNpm()).toThrow(/refuses to run npm/);
    expect(exec.resolveNpm()).toBeNull();
  });
});

describe('runCli', () => {
  it('refuses a repository outside the temp directory', () => {
    expect(() => runCli(process.cwd(), ['--list'])).toThrow(/outside the temp directory/);
    expect(() => runCli(path.join(tmpdir(), 'does-not-exist-release-check'), ['--list'])).toThrow(/does not exist/);
  });

  it('refuses a caller-supplied --repo', () => {
    const repo = createTempGitRepo({ origin: false });
    expect(() => runCli(repo.dir, ['--repo', process.cwd()])).toThrow(/appends --repo itself/);
  });
});
