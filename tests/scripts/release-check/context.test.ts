import { afterEach, describe, expect, it } from 'vitest';
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import {
  BASE_REF,
  FORBIDDEN_PACK_PREFIXES,
  HarnessError,
  RELEASE_BRANCH,
  SCRATCH_PREFIX,
  TIMEOUTS,
  WIP_MARKER,
  createContext,
  detectMode,
  fetchBase,
} from '../../../scripts/lib/release-check/context.js';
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
    expect(TIMEOUTS.pack).toBe(5 * 60_000);
    expect(TIMEOUTS.audit).toBe(5 * 60_000);
    expect(TIMEOUTS.git).toBe(60_000);
    expect(TIMEOUTS.fetch).toBe(60_000);
  });

  it('exports the forbidden pack prefixes and repository constants', () => {
    expect([...FORBIDDEN_PACK_PREFIXES]).toEqual(['src/', 'tests/', 'fixtures/', 'scripts/']);
    expect(BASE_REF).toBe('origin/main');
    expect(RELEASE_BRANCH).toBe('main');
    expect(WIP_MARKER).toBe('**WIP; UNRELEASED**');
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
