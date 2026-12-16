/**
 * Shared helpers for the release-check tests: throwaway git repositories, the
 * git-only `exec`, and the one sanctioned way to spawn `scripts/release-check.js`.
 *
 * Together with `tests/scripts/lib/exec.test.ts`, this is the only test module
 * that imports from `scripts/lib/exec.js`.
 */
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach } from 'vitest';

import { run as realRun } from '../../../scripts/lib/exec.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const CLI = path.join(ROOT, 'scripts', 'release-check.js');

/** Identity and settings applied to every setup git call, independent of user config. */
const GIT_CONFIG = [
  '-c',
  'user.name=Release Check Test',
  '-c',
  'user.email=release-check@example.invalid',
  '-c',
  'core.autocrlf=false',
  '-c',
  'commit.gpgsign=false',
  '-c',
  'init.defaultBranch=main',
];

// Not `os.devNull`: on Windows that is `\\.\nul`, which git for Windows cannot open as a config file.
const EMPTY_GIT_CONFIG = process.platform === 'win32' ? 'NUL' : '/dev/null';

const GIT_ENV: NodeJS.ProcessEnv = {
  ...process.env,
  GIT_CONFIG_GLOBAL: EMPTY_GIT_CONFIG,
  GIT_CONFIG_NOSYSTEM: '1',
  GIT_TERMINAL_PROMPT: '0',
};

export interface TempGitRepo {
  /** Working clone; the repository under test. */
  readonly dir: string;
  /** Bare origin (`origin` remote of `dir`), or `null` for a repository without one. */
  readonly origin: string | null;
  /** Runs a git command in the working clone and returns its trimmed stdout. */
  git(...args: string[]): string;
  /** Writes (creating directories) files relative to the working clone. */
  write(files: Record<string, string>): void;
  /** Writes the files, stages everything and commits. Returns the commit id. */
  commit(message: string, files?: Record<string, string>): string;
  /** Pushes the current branch to origin (no-op without an origin). */
  push(branch?: string): void;
}

export interface TempGitRepoOptions {
  /** Create a local bare origin and push `main` to it. Default `true`. */
  origin?: boolean;
}

const roots: string[] = [];

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

function gitIn(cwd: string, args: string[]): string {
  return execFileSync('git', [...GIT_CONFIG, ...args], {
    cwd,
    env: GIT_ENV,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  }).trim();
}

/**
 * Creates a temporary repository on `main` with one initial commit. With the
 * default options a local bare origin exists and `origin/main` resolves, so
 * `git fetch origin` works offline. The repository is deleted after the test.
 */
export function createTempGitRepo(options: TempGitRepoOptions = {}): TempGitRepo {
  const withOrigin = options.origin ?? true;
  const root = mkdtempSync(path.join(realpathSync(tmpdir()), 'release-check-'));
  roots.push(root);
  const dir = path.join(root, 'work');
  mkdirSync(dir);
  let origin: string | null = null;
  if (withOrigin) {
    origin = path.join(root, 'origin.git');
    mkdirSync(origin);
    gitIn(origin, ['init', '--bare', '-b', 'main']);
  }
  gitIn(dir, ['init', '-b', 'main']);
  if (origin !== null) gitIn(dir, ['remote', 'add', 'origin', origin]);

  const write = (files: Record<string, string>) => {
    for (const [rel, content] of Object.entries(files)) {
      const target = path.join(dir, rel);
      mkdirSync(path.dirname(target), { recursive: true });
      writeFileSync(target, content);
    }
  };
  const repo: TempGitRepo = {
    dir,
    origin,
    git: (...args) => gitIn(dir, args),
    write,
    commit(message, files = {}) {
      write(files);
      gitIn(dir, ['add', '-A']);
      gitIn(dir, ['commit', '--allow-empty', '-m', message]);
      return gitIn(dir, ['rev-parse', 'HEAD']);
    },
    push(branch) {
      if (origin === null) return;
      gitIn(dir, ['push', '-u', 'origin', branch ?? gitIn(dir, ['branch', '--show-current'])]);
    },
  };
  repo.commit('Initial commit', { 'README.md': '# Temp repository\n' });
  repo.push('main');
  return repo;
}

/**
 * The `exec` object for git-dependent tests: `run` forwards `'git'` to the real
 * standalone `run` and refuses every other command, so a test can spawn git in
 * a temporary repository but never npm.
 */
export function gitOnlyExec() {
  return {
    run: (command: string, args: string[], options?: Parameters<typeof realRun>[2]) => {
      if (command !== 'git') {
        throw new Error(`gitOnlyExec() refuses to run "${command}": only git is allowed in tests.`);
      }
      return realRun(command, args, options);
    },
    runNpm: (): never => {
      throw new Error('gitOnlyExec() refuses to run npm.');
    },
    resolveNpm: (): null => null,
  };
}

export interface CliResult {
  status: number | null;
  stdout: string;
  stderr: string;
}

function isUnder(parent: string, child: string): boolean {
  const rel = path.relative(parent, child);
  return rel !== '' && !rel.startsWith('..') && !path.isAbsolute(rel);
}

/**
 * Spawns `scripts/release-check.js` against a temporary repository. `--repo`
 * is always appended, and a repository outside `os.tmpdir()` is refused, so a
 * test can never run the tool (and through it npm) against the real checkout.
 */
export function runCli(repo: string, args: string[] = []): CliResult {
  if (args.some((a) => a === '--repo' || a.startsWith('--repo='))) {
    throw new Error('runCli() appends --repo itself; do not pass it in args.');
  }
  let resolved: string;
  try {
    resolved = realpathSync(repo);
  } catch {
    throw new Error(`runCli() refuses a repository that does not exist: ${repo}`);
  }
  if (!isUnder(realpathSync(tmpdir()), resolved)) {
    throw new Error(`runCli() refuses a repository outside the temp directory: ${repo}`);
  }
  const result = spawnSync(process.execPath, [CLI, ...args, '--repo', resolved], {
    encoding: 'utf8',
    env: { ...GIT_ENV },
    timeout: 120_000,
  });
  return { status: result.status, stdout: result.stdout ?? '', stderr: result.stderr ?? '' };
}
