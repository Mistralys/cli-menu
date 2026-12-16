/**
 * Run context of the release-check tool.
 *
 * Holds the repository constants as plain exports and builds the context
 * object (`ctx`) that every check receives: the injected `exec`, the
 * `GitClient`, the detected mode, the outcome of `git fetch origin`, the tool
 * versions and the scratch directory.
 *
 * Nothing here spawns a process directly. Git goes through `ctx.git` (built
 * from the injected `exec.run`) and npm through the injected `exec`, so a test
 * passes a fake or `gitOnlyExec()` and can never start a real npm by accident.
 */

import { mkdirSync, mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { createGit } from '../git.js';

/** The baseline every comparison is made against. */
export const BASE_REF = 'origin/main';

/** The branch a release is cut from; being on it selects `release` mode. */
export const RELEASE_BRANCH = 'main';

/**
 * What the packed tarball may and must contain (checked by S4).
 *
 * A packed path is flagged when it starts with a `forbidden` prefix and with no
 * `allowed` prefix, so `docs/agents/` stays closed to every new folder while
 * the project manifest below it ships. Each `required` path must be packed.
 *
 * @type {Readonly<import('./pack.js').PackPolicy>}
 */
export const PACK_POLICY = Object.freeze({
  forbidden: Object.freeze(['src/', 'tests/', 'fixtures/', 'scripts/', 'docs/agents/']),
  allowed: Object.freeze(['docs/agents/project-manifest/']),
  required: Object.freeze(['docs/agents/project-manifest/README.md']),
});

const MINUTE = 60_000;

/** Per-command timeouts in milliseconds. */
export const TIMEOUTS = Object.freeze({
  npmCi: 15 * MINUTE,
  npmTest: 15 * MINUTE,
  npmBuild: 15 * MINUTE,
  typecheck: 15 * MINUTE,
  pack: 5 * MINUTE,
  audit: 5 * MINUTE,
  git: MINUTE,
  fetch: 60_000,
});

/** Scratch directory name prefix under `os.tmpdir()`. */
export const SCRATCH_PREFIX = 'cli-menu-release-check-';

/** The valid run modes. */
export const MODES = Object.freeze(['release', 'pre-merge']);

/** @typedef {'release'|'pre-merge'} Mode */
/** @typedef {'branch'|'flag'} ModeSource */
/** @typedef {{status: 'ok'|'failed'|'skipped', detail: string}} FetchOutcome */

/**
 * @typedef {object} RunContext
 * @property {import('../exec.js').ExecObject} exec Injected process execution.
 * @property {string} repo Repository root (realpath).
 * @property {import('../git.js').GitClient} git Git client bound to `repo`.
 * @property {string} baseRef
 * @property {string} releaseBranch
 * @property {string} branch Current branch name, `''` on a detached HEAD.
 * @property {string|null} head Commit id of HEAD, `null` when it does not resolve.
 * @property {Mode|null} mode
 * @property {ModeSource} modeSource
 * @property {boolean} noFetch `--no-fetch` was given.
 * @property {FetchOutcome} fetch Outcome of `git fetch origin`.
 * @property {boolean} baseResolved `baseRef` resolves to a commit.
 * @property {boolean} gitAvailable Always true once a context exists (a missing git is a harness error).
 * @property {string} gitVersion Trimmed `git version` output.
 * @property {{via: string, version: string|null}|null} npm Resolution tier and version, `null` when npm cannot be resolved.
 * @property {string} scratch Absolute scratch directory (outside the repository).
 * @property {string} platform
 * @property {string} node
 */

/**
 * @typedef {object} CreateContextOptions
 * @property {import('../exec.js').ExecObject} exec Required; there is no default, by design.
 * @property {string} repo Repository root.
 * @property {Mode} [mode] `--mode` override.
 * @property {boolean} [noFetch] `--no-fetch`.
 * @property {string} [scratch] `--scratch`; default is a new directory under `os.tmpdir()`.
 */

/** A problem with the environment of the run itself (exit code 2 at the CLI). */
export class HarnessError extends Error {
  /** @param {string} message */
  constructor(message) {
    super(message);
    this.name = 'HarnessError';
  }
}

/**
 * @param {string} parent
 * @param {string} child
 * @returns {boolean} `child` is `parent` or lies inside it.
 */
export function isInside(parent, child) {
  const rel = path.relative(parent, child);
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
}

/**
 * Resolves symlinks of the part of `target` that exists and appends the rest,
 * so the location of a directory that is yet to be created can be judged.
 *
 * @param {string} target
 * @returns {string}
 */
export function resolveFuture(target) {
  const absolute = path.resolve(target);
  const rest = [];
  let current = absolute;
  for (;;) {
    try {
      return path.join(realpathSync(current), ...rest.reverse());
    } catch (err) {
      const parent = path.dirname(current);
      if (parent === current || /** @type {NodeJS.ErrnoException} */ (err).code !== 'ENOENT') throw err;
      rest.push(path.basename(current));
      current = parent;
    }
  }
}

/**
 * Detects the run mode: `main` gives `release`, any other branch `pre-merge`,
 * and a detached HEAD `null`. `override` (`--mode`) wins and records
 * `modeSource: 'flag'`.
 *
 * @param {Pick<RunContext, 'git'>} ctx
 * @param {{mode?: Mode}} [options]
 * @returns {Promise<{mode: Mode|null, modeSource: ModeSource, branch: string}>}
 */
export async function detectMode(ctx, options = {}) {
  if (options.mode !== undefined && !MODES.includes(options.mode)) {
    throw new HarnessError(`Invalid mode ${JSON.stringify(options.mode)}: expected "release" or "pre-merge".`);
  }
  const branch = await ctx.git.currentBranch();
  if (options.mode !== undefined) return { mode: options.mode, modeSource: 'flag', branch };
  if (branch === '') return { mode: null, modeSource: 'branch', branch };
  return { mode: branch === RELEASE_BRANCH ? 'release' : 'pre-merge', modeSource: 'branch', branch };
}

/**
 * Replaces URL userinfo (`scheme://user:secret@host`) with `***`, so a
 * credential embedded in a remote URL never reaches the report.
 *
 * @param {string} text
 * @returns {string}
 */
function redactUserinfo(text) {
  return text.replace(/([a-z][a-z0-9+.-]*:\/\/)[^\s/@]+@/gi, '$1***@');
}

/**
 * Runs `git fetch origin` unless `--no-fetch` was given, and records the
 * outcome on `ctx.fetch`. A failed fetch is data, not an error: checks decide
 * what a stale `origin/main` means for them. Also refreshes `ctx.baseResolved`.
 *
 * @param {Pick<RunContext, 'git'|'noFetch'|'fetch'|'baseResolved'|'baseRef'>} ctx
 * @returns {Promise<FetchOutcome>}
 */
export async function fetchBase(ctx) {
  /** @type {FetchOutcome} */
  let outcome;
  if (ctx.noFetch) {
    outcome = { status: 'skipped', detail: '--no-fetch' };
  } else {
    try {
      await ctx.git.fetchOrigin({ timeoutMs: TIMEOUTS.fetch, env: { GCM_INTERACTIVE: 'never' } });
      outcome = { status: 'ok', detail: '' };
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      const timedOut = /** @type {{timedOut?: boolean}} */ (err).timedOut === true;
      outcome = { status: 'failed', detail: timedOut ? `timed out after ${TIMEOUTS.fetch} ms` : redactUserinfo(message) };
    }
  }
  ctx.fetch = outcome;
  ctx.baseResolved = (await ctx.git.revParse(ctx.baseRef)) !== null;
  return outcome;
}

/**
 * @typedef {object} ScratchDirectory
 * @property {string} path Absolute realpath of the scratch directory.
 * @property {string|null} createdRoot The first directory this call actually created
 *   (the `mkdtemp` path by default), `null` when the requested directory and all
 *   its parents already existed. Only this tree may be removed on a failed run.
 */

/**
 * Creates the scratch directory and verifies it lies outside the repository.
 * An explicit directory is created if missing and kept; the default is a new
 * `os.tmpdir()/cli-menu-release-check-*` directory, also kept after the run.
 *
 * @param {string} repo Repository root (realpath).
 * @param {string} [requested]
 * @returns {ScratchDirectory}
 */
export function createScratch(repo, requested) {
  if (requested !== undefined) {
    if (requested.trim() === '') {
      throw new HarnessError('--scratch must not be empty or blank; pass a directory outside the repository.');
    }
    const resolved = resolveFuture(requested);
    if (isInside(repo, resolved)) {
      throw new HarnessError(`Scratch directory ${resolved} is inside the repository ${repo}; choose one outside it.`);
    }
    const made = mkdirSync(resolved, { recursive: true });
    // On Windows, recursive mkdir reports the first created directory with a `\\?\` namespace prefix.
    const createdRoot = made === undefined ? null : made.replace(/^\\\\\?\\(?=[A-Za-z]:)/, '');
    return { path: realpathSync(resolved), createdRoot };
  }
  const created = mkdtempSync(path.join(tmpdir(), SCRATCH_PREFIX));
  const real = realpathSync(created);
  if (isInside(repo, real)) {
    rmSync(created, { recursive: true, force: true });
    throw new HarnessError(`Scratch directory ${real} is inside the repository ${repo}; pass --scratch outside it.`);
  }
  return { path: real, createdRoot: created };
}

/**
 * Builds the run context.
 *
 * @param {CreateContextOptions} options
 * @returns {Promise<RunContext>}
 */
export async function createContext(options) {
  const { exec } = options;
  if (exec === undefined || exec === null || typeof exec.run !== 'function') {
    throw new TypeError('createContext(): an `exec` object is required.');
  }
  if (typeof options.repo !== 'string' || options.repo === '') {
    throw new TypeError('createContext(): `repo` must be a non-empty string.');
  }
  let repo;
  try {
    repo = realpathSync(options.repo);
  } catch {
    throw new HarnessError(`Repository ${options.repo} does not exist.`);
  }

  // Validate the scratch location before any git or network work happens.
  const scratchDir = createScratch(repo, options.scratch);
  try {
    return await buildContext(options, exec, repo, scratchDir.path);
  } catch (err) {
    if (scratchDir.createdRoot !== null) {
      rmSync(scratchDir.createdRoot, { recursive: true, force: true });
    }
    throw err;
  }
}

/**
 * @param {CreateContextOptions} options
 * @param {import('../exec.js').ExecObject} exec
 * @param {string} repo
 * @param {string} scratch
 * @returns {Promise<RunContext>}
 */
async function buildContext(options, exec, repo, scratch) {
  const git = createGit({ run: exec.run, repo, timeoutMs: TIMEOUTS.git });

  let gitVersion;
  try {
    gitVersion = (await git.version()).raw;
  } catch (err) {
    throw new HarnessError(`git is not available: ${err instanceof Error ? err.message : String(err)}`);
  }

  /** @type {Awaited<ReturnType<typeof detectMode>>} */
  let detected;
  try {
    detected = await detectMode({ git }, { mode: options.mode });
  } catch (err) {
    if (err instanceof HarnessError) throw err;
    throw new HarnessError(`${repo} is not a git repository: ${err instanceof Error ? err.message : String(err)}`);
  }

  /** @type {RunContext} */
  const ctx = {
    exec,
    repo,
    git,
    baseRef: BASE_REF,
    releaseBranch: RELEASE_BRANCH,
    branch: detected.branch,
    head: await git.revParse('HEAD'),
    mode: detected.mode,
    modeSource: detected.modeSource,
    noFetch: options.noFetch === true,
    fetch: { status: 'skipped', detail: 'not run' },
    baseResolved: false,
    gitAvailable: true,
    gitVersion,
    npm: await detectNpm(exec),
    scratch,
    platform: process.platform,
    node: process.version,
  };

  await fetchBase(ctx);
  return ctx;
}

/**
 * Records how npm resolves and its version. `null` when npm cannot be
 * resolved; a version that cannot be read is `null` rather than an error.
 *
 * @param {import('../exec.js').ExecObject} exec
 * @returns {Promise<{via: string, version: string|null}|null>}
 */
async function detectNpm(exec) {
  const invocation = exec.resolveNpm();
  if (invocation === null) return null;
  try {
    const result = await exec.runNpm(['--version'], { capture: 'text', timeoutMs: TIMEOUTS.git });
    const stdout = 'stdout' in result ? result.stdout.trim() : '';
    const ok = result.exitCode === 0 && result.spawnError === null && !result.timedOut;
    return { via: invocation.via, version: ok && stdout !== '' ? stdout : null };
  } catch {
    return { via: invocation.via, version: null };
  }
}
