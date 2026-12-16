import { afterEach, describe, expect, it } from 'vitest';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import {
  BASE_REF,
  HarnessError,
  PACK_POLICY,
  RELEASE_BRANCH,
  SCRATCH_PREFIX,
  TIMEOUTS,
  createContext,
  detectMode,
  createScratch,
  fetchBase,
} from '../../../scripts/lib/release-check/context.js';
import { WIP_MARKER_TEXT } from '../../../scripts/lib/release-check/changelog.js';
import { createGit } from '../../../scripts/lib/git.js';
import { createTempGitRepo, gitOnlyExec } from '../helpers/temp-git-repo.js';

const cleanup: string[] = [];

afterEach(() => {
  for (const dir of cleanup.splice(0)) rmSync(dir, { recursive: true, force: true });
});

/** Creates a context against a temp repository and tracks its scratch directory for removal. */
async function contextFor(repoDir: string, options: Record<string, unknown> = {}) {
  const ctx = await createContext({ exec: gitOnlyExec(), repo: repoDir, noFetch: true, ...options } as never);
  cleanup.push(ctx.scratch);
  return ctx;
}

describe('constants', () => {
  it('exports the documented timeouts', () => {
    expect(TIMEOUTS.npmCi).toBe(15 * 60_000);
    expect(TIMEOUTS.npmTest).toBe(15 * 60_000);
    expect(TIMEOUTS.npmBuild).toBe(15 * 60_000);
    expect(TIMEOUTS.typecheck).toBe(15 * 60_000);
    expect(TIMEOUTS.pack).toBe(5 * 60_000);
    expect(TIMEOUTS.audit).toBe(5 * 60_000);
    expect(TIMEOUTS.git).toBe(60_000);
    expect(TIMEOUTS.fetch).toBe(60_000);
  });

  it('exports the pack policy, deep-frozen, and repository constants', () => {
    expect(PACK_POLICY).toEqual({
      forbidden: ['src/', 'tests/', 'fixtures/', 'scripts/', 'docs/agents/'],
      allowed: ['docs/agents/project-manifest/'],
      required: ['docs/agents/project-manifest/README.md'],
    });
    expect(Object.isFrozen(PACK_POLICY)).toBe(true);
    expect(Object.isFrozen(PACK_POLICY.forbidden)).toBe(true);
    expect(Object.isFrozen(PACK_POLICY.allowed)).toBe(true);
    expect(Object.isFrozen(PACK_POLICY.required)).toBe(true);
    expect(BASE_REF).toBe('origin/main');
    expect(RELEASE_BRANCH).toBe('main');
    expect(WIP_MARKER_TEXT).toBe('**WIP; UNRELEASED**');
  });
});

describe('gitOnlyExec helper guard', () => {
  it('refuses npm and non-git commands', () => {
    const exec = gitOnlyExec();
    expect(() => exec.run('npm', ['--version'])).toThrow();
    expect(() => exec.runNpm()).toThrow();
    expect(exec.resolveNpm()).toBeNull();
  });
});

describe('detectMode', () => {
  it('maps main to release', async () => {
    const repo = createTempGitRepo();
    const ctx = await contextFor(repo.dir);
    expect(ctx.mode).toBe('release');
    expect(ctx.modeSource).toBe('branch');
    expect(ctx.branch).toBe('main');
  });

  it('maps a feature branch to pre-merge', async () => {
    const repo = createTempGitRepo();
    repo.git('checkout', '-b', 'feature-x');
    const ctx = await contextFor(repo.dir);
    expect(ctx.mode).toBe('pre-merge');
    expect(ctx.modeSource).toBe('branch');
  });

  it('gives null on a detached HEAD', async () => {
    const repo = createTempGitRepo();
    repo.git('checkout', '--detach');
    const ctx = await contextFor(repo.dir);
    expect(ctx.mode).toBeNull();
    expect(ctx.branch).toBe('');
  });

  it('lets the --mode override win and records the flag as source', async () => {
    const repo = createTempGitRepo();
    repo.git('checkout', '--detach');
    const ctx = await contextFor(repo.dir, { mode: 'pre-merge' });
    expect(ctx.mode).toBe('pre-merge');
    expect(ctx.modeSource).toBe('flag');
    const onMain = createTempGitRepo();
    const forced = await contextFor(onMain.dir, { mode: 'pre-merge' });
    expect(forced.mode).toBe('pre-merge');
    expect(forced.modeSource).toBe('flag');
  });

  it('rejects an invalid override', async () => {
    const repo = createTempGitRepo();
    const git = createGit({ run: gitOnlyExec().run, repo: repo.dir });
    await expect(detectMode({ git }, { mode: 'nope' as never })).rejects.toBeInstanceOf(HarnessError);
  });
});

describe('fetchBase', () => {
  it('records ok against a reachable local origin', async () => {
    const repo = createTempGitRepo();
    const ctx = await contextFor(repo.dir, { noFetch: false });
    expect(ctx.fetch.status).toBe('ok');
    expect(ctx.baseResolved).toBe(true);
  });

  it('records failed against an unreachable origin path', async () => {
    const repo = createTempGitRepo();
    repo.git('remote', 'set-url', 'origin', path.join(repo.dir, '..', 'does-not-exist.git'));
    const ctx = await contextFor(repo.dir, { noFetch: false });
    expect(ctx.fetch.status).toBe('failed');
    expect(ctx.fetch.detail).not.toBe('');
  });

  it('records skipped with --no-fetch', async () => {
    const repo = createTempGitRepo();
    const ctx = await contextFor(repo.dir, { noFetch: true });
    expect(ctx.fetch).toEqual({ status: 'skipped', detail: '--no-fetch' });
  });

  it('runs git fetch origin with prompts disabled and a 60 s timeout', async () => {
    const calls: { command: string; args: string[]; options: any }[] = [];
    const run = async (command: string, args: string[], options: any) => {
      calls.push({ command, args, options });
      return { exitCode: 0, signal: null, timedOut: false, spawnError: null, stdout: '', stderr: '' };
    };
    const git = createGit({ run: run as never, repo: tmpdir() });
    const ctx: any = { git, noFetch: false, baseRef: BASE_REF, fetch: { status: 'skipped', detail: '' }, baseResolved: false };
    await fetchBase(ctx);
    const fetchCall = calls.find((c) => c.args[0] === 'fetch');
    expect(fetchCall).toBeDefined();
    expect(fetchCall!.command).toBe('git');
    expect(fetchCall!.args).toEqual(['fetch', 'origin']);
    expect(fetchCall!.options.timeoutMs).toBe(60_000);
    expect(fetchCall!.options.env.GIT_TERMINAL_PROMPT).toBe('0');
    expect(fetchCall!.options.env.GCM_INTERACTIVE).toBe('never');
    expect(ctx.fetch.status).toBe('ok');
  });

  it('redacts URL userinfo in a failed fetch detail', async () => {
    const run = async (_c: string, args: string[]) => ({
      exitCode: args[0] === 'fetch' ? 128 : 0,
      signal: null,
      timedOut: false,
      spawnError: null,
      stdout: '',
      stderr: args[0] === 'fetch' ? "fatal: unable to access 'https://user:secret@example.com/r.git/'" : '',
    });
    const git = createGit({ run: run as never, repo: tmpdir() });
    const ctx: any = { git, noFetch: false, baseRef: BASE_REF, fetch: { status: 'skipped', detail: '' }, baseResolved: false };
    await fetchBase(ctx);
    expect(ctx.fetch.status).toBe('failed');
    expect(ctx.fetch.detail).toContain('https://***@example.com');
    expect(ctx.fetch.detail).not.toContain('secret');
  });

  it('records a timed-out fetch as failed', async () => {
    const run = async (_c: string, args: string[]) => ({
      exitCode: args[0] === 'fetch' ? null : 0,
      signal: args[0] === 'fetch' ? 'SIGTERM' : null,
      timedOut: args[0] === 'fetch',
      spawnError: null,
      stdout: '',
      stderr: '',
    });
    const git = createGit({ run: run as never, repo: tmpdir() });
    const ctx: any = { git, noFetch: false, baseRef: BASE_REF, fetch: { status: 'skipped', detail: '' }, baseResolved: false };
    await fetchBase(ctx);
    expect(ctx.fetch.status).toBe('failed');
    expect(ctx.fetch.detail).toContain('timed out');
  });
});

describe('scratch directory', () => {
  it('creates and keeps a default directory under os.tmpdir()', async () => {
    const repo = createTempGitRepo();
    const ctx = await contextFor(repo.dir);
    expect(path.basename(ctx.scratch).startsWith(SCRATCH_PREFIX)).toBe(true);
    expect(path.relative(realpathSync(tmpdir()), ctx.scratch).startsWith('..')).toBe(false);
    expect(existsSync(ctx.scratch)).toBe(true);
  });

  it('rejects a scratch directory inside the repository as a harness error', async () => {
    const repo = createTempGitRepo();
    const inside = path.join(repo.dir, 'logs');
    await expect(
      createContext({ exec: gitOnlyExec(), repo: repo.dir, noFetch: true, scratch: inside }),
    ).rejects.toBeInstanceOf(HarnessError);
    expect(existsSync(inside)).toBe(false);
  });

  it('rejects a scratch path that reaches the repository through a symlink', async () => {
    const repo = createTempGitRepo();
    const holder = mkdtempSync(path.join(realpathSync(tmpdir()), 'release-check-link-'));
    cleanup.push(holder);
    const link = path.join(holder, 'link');
    try {
      symlinkSync(repo.dir, link, 'dir');
    } catch {
      return; // symlinks unavailable (e.g. unprivileged Windows)
    }
    await expect(
      createContext({ exec: gitOnlyExec(), repo: repo.dir, noFetch: true, scratch: path.join(link, 'logs') }),
    ).rejects.toBeInstanceOf(HarnessError);
  });

  it('creates and keeps an explicit directory outside the repository', async () => {
    const repo = createTempGitRepo();
    const holder = mkdtempSync(path.join(realpathSync(tmpdir()), 'release-check-scratch-'));
    cleanup.push(holder);
    const target = path.join(holder, 'nested', 'logs');
    const ctx = await createContext({ exec: gitOnlyExec(), repo: repo.dir, noFetch: true, scratch: target });
    expect(ctx.scratch).toBe(realpathSync(target));
    mkdirSync(path.join(ctx.scratch, 'x'));
  });
});

describe('createContext', () => {
  it('requires an exec object', async () => {
    const repo = createTempGitRepo();
    await expect(createContext({ repo: repo.dir } as never)).rejects.toThrow(TypeError);
  });

  it('builds ctx.git once from the injected exec.run', async () => {
    const repo = createTempGitRepo();
    const seen: string[] = [];
    const base = gitOnlyExec();
    const exec = {
      ...base,
      run: (command: string, args: string[], options?: never) => {
        seen.push(command);
        return base.run(command, args, options);
      },
    };
    const ctx = await createContext({ exec, repo: repo.dir, noFetch: true });
    cleanup.push(ctx.scratch);
    expect(seen.length).toBeGreaterThan(0);
    expect(seen.every((c) => c === 'git')).toBe(true);
    expect(ctx.exec).toBe(exec);
    expect(typeof ctx.git.currentBranch).toBe('function');
  });

  it('records the git version and head', async () => {
    const repo = createTempGitRepo();
    const ctx = await contextFor(repo.dir);
    expect(ctx.gitVersion).toMatch(/\d+\.\d+/);
    expect(ctx.head).toMatch(/^[0-9a-f]{40}/);
    expect(ctx.npm).toBeNull();
  });

  it('records npm resolution tier and version from the exec', async () => {
    const repo = createTempGitRepo();
    const base = gitOnlyExec();
    const exec = {
      run: base.run,
      resolveNpm: () => ({ via: 'npm_execpath', command: 'node', prefixArgs: [], argv: (a: string[]) => a }),
      runNpm: async () => ({
        exitCode: 0,
        signal: null,
        timedOut: false,
        spawnError: null,
        stdout: '10.9.0\n',
        stderr: '',
      }),
    };
    const ctx = await createContext({ exec: exec as never, repo: repo.dir, noFetch: true });
    cleanup.push(ctx.scratch);
    expect(ctx.npm).toEqual({ via: 'npm_execpath', version: '10.9.0' });
  });

  it('raises a harness error for a directory that is not a git repository', async () => {
    const dir = mkdtempSync(path.join(realpathSync(tmpdir()), 'release-check-nogit-'));
    cleanup.push(dir);
    await expect(createContext({ exec: gitOnlyExec(), repo: dir, noFetch: true })).rejects.toBeInstanceOf(HarnessError);
  });
});

describe('scratch cleanup and validation', () => {
  function holderDir(): string {
    const holder = mkdtempSync(path.join(realpathSync(tmpdir()), 'release-check-cleanup-'));
    cleanup.push(holder);
    return holder;
  }

  function nonGitDir(): string {
    const dir = mkdtempSync(path.join(realpathSync(tmpdir()), 'release-check-nogit-'));
    cleanup.push(dir);
    return dir;
  }

  it('rejects an empty or blank --scratch and creates no directory', async () => {
    const repo = createTempGitRepo();
    for (const blank of ['', '   ']) {
      const err = await createContext({ exec: gitOnlyExec(), repo: repo.dir, noFetch: true, scratch: blank }).catch((e) => e);
      expect(err).toBeInstanceOf(HarnessError);
      expect(err.message).toContain('--scratch');
    }
  });

  it('createScratch reports the realpath and the first created directory', () => {
    const repo = createTempGitRepo();
    const holder = holderDir();
    const target = path.join(holder, 'a', 'b');
    const made = createScratch(realpathSync(repo.dir), target);
    expect(made.path).toBe(realpathSync(target));
    expect(made.createdRoot).toBe(path.join(realpathSync(holder), 'a'));
    const again = createScratch(realpathSync(repo.dir), target);
    expect(again.createdRoot).toBeNull();
    const dflt = createScratch(realpathSync(repo.dir));
    cleanup.push(dflt.path);
    expect(dflt.createdRoot).not.toBeNull();
    expect(realpathSync(dflt.createdRoot as string)).toBe(dflt.path);
  });

  it('removes the mkdtemp default directory when context creation fails', async () => {
    const before = new Set(readdirSync(realpathSync(tmpdir())).filter((n) => n.startsWith(SCRATCH_PREFIX)));
    await expect(createContext({ exec: gitOnlyExec(), repo: nonGitDir(), noFetch: true })).rejects.toBeInstanceOf(HarnessError);
    const after = readdirSync(realpathSync(tmpdir())).filter((n) => n.startsWith(SCRATCH_PREFIX) && !before.has(n));
    expect(after).toEqual([]);
  });

  it('removes new parents of a requested directory but keeps the existing one', async () => {
    const holder = holderDir();
    const target = path.join(holder, 'a', 'b');
    await expect(
      createContext({ exec: gitOnlyExec(), repo: nonGitDir(), noFetch: true, scratch: target }),
    ).rejects.toBeInstanceOf(HarnessError);
    expect(existsSync(path.join(holder, 'a'))).toBe(false);
    expect(existsSync(holder)).toBe(true);
  });

  it('keeps a pre-existing scratch directory and its contents on failure', async () => {
    const holder = holderDir();
    const scratch = path.join(holder, 'keep');
    mkdirSync(scratch);
    writeFileSync(path.join(scratch, 'f.txt'), 'x');
    await expect(
      createContext({ exec: gitOnlyExec(), repo: nonGitDir(), noFetch: true, scratch }),
    ).rejects.toBeInstanceOf(HarnessError);
    expect(existsSync(path.join(scratch, 'f.txt'))).toBe(true);
  });

  it('keeps the scratch directory after a successful context creation', async () => {
    const repo = createTempGitRepo();
    const holder = holderDir();
    const ctx = await createContext({ exec: gitOnlyExec(), repo: repo.dir, noFetch: true, scratch: path.join(holder, 'ok') });
    expect(existsSync(ctx.scratch)).toBe(true);
  });
});
