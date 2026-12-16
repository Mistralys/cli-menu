/**
 * Read-only git client for the release-check tooling.
 *
 * `createGit({run, repo})` returns a `GitClient` bound to one repository root.
 * Every git process is spawned through the injected `run` (the `run` function
 * of an `exec` object), so a test can intercept git with a fake. This module
 * has no process-spawning import and no dependency on the exec module.
 *
 * Read-only guarantee: only the subcommands in {@link ALLOWED_SUBCOMMANDS} can
 * be issued, anything else throws before `run` is called. Two commands still
 * write, by design: `fetch origin` updates remote-tracking refs and
 * `FETCH_HEAD`, and `merge-tree --write-tree` writes unreferenced objects.
 * No ref, index or working-tree file changes.
 */

/**
 * Structural types of the injected spawner (declared here, not imported, so
 * this module has no dependency on the process-execution module).
 *
 * @typedef {object} RunOptions
 * @property {string} [cwd]
 * @property {NodeJS.ProcessEnv} [env]
 * @property {number} [timeoutMs]
 * @property {'text'} [capture]
 */
/**
 * @typedef {object} RunResult
 * @property {number|null} exitCode
 * @property {string|null} signal
 * @property {boolean} timedOut
 * @property {string|null} spawnError
 * @property {string} [stdout]
 * @property {string} [stderr]
 */

/**
 * @typedef {object} GitCallOptions
 * @property {number[]} [allowExitCodes] Non-zero exit codes that are not errors (zero is always fine).
 * @property {number} [timeoutMs] Overrides the client's default timeout.
 * @property {NodeJS.ProcessEnv} [env] Extra child environment, merged over the client's fixed settings.
 */

/**
 * @typedef {object} GitOutput
 * @property {string} stdout
 * @property {string} stderr
 * @property {number} exitCode
 */

/**
 * @typedef {object} StatusEntry
 * @property {string} status Two-character porcelain `XY` code (`' M'`, `'??'`, `'R '`, ...).
 * @property {string} path Path relative to the repository root (the new path for renames).
 * @property {string} [origPath] Original path of a rename or copy.
 */

/**
 * @typedef {object} ChangedFile
 * @property {string} status Status letter (`A`, `M`, `D`, `R`, `C`, `T`, ...).
 * @property {string} path Path relative to the repository root (the new path for renames).
 * @property {string} [oldPath] Original path of a rename or copy.
 */

/**
 * @typedef {object} GitVersion
 * @property {string} raw Trimmed `git version` output.
 * @property {number} major
 * @property {number} minor
 * @property {number} patch
 */

/**
 * @typedef {object} GitClient
 * @property {(args: string[], options?: GitCallOptions) => Promise<GitOutput>} git
 *   Low-level call every method uses; enforces the allowlist and the argument rules.
 * @property {() => Promise<string>} currentBranch Branch name, or `''` on a detached HEAD.
 * @property {(options?: Pick<GitCallOptions, 'timeoutMs'|'env'>) => Promise<void>} fetchOrigin
 * @property {(ref: string) => Promise<string|null>} revParse Commit id the ref resolves to, or `null`.
 * @property {(base: string) => Promise<{behind: number, ahead: number}>} aheadBehind
 *   Commits `base` has that HEAD lacks (`behind`) and the reverse (`ahead`).
 * @property {(base: string) => Promise<{clean: boolean, files: string[]}>} mergeTreeConflicts
 *   Needs git 2.38 or newer; older versions throw a `GitError`.
 * @property {(base: string) => Promise<ChangedFile[]>} changedFiles Changes on HEAD since the merge base with `base`.
 * @property {(ref: string, filePath: string) => Promise<string|null>} showFile File content at `ref`, or `null` when absent.
 * @property {(options?: {merged?: string}) => Promise<string[]>} tags Tag names, newest version first.
 * @property {(tag?: string|null) => Promise<{hash: string, subject: string}[]>} logSince Commits after `tag` up to HEAD.
 * @property {() => Promise<{entries: StatusEntry[]}>} readWorkingTreeStatus
 * @property {(filePath: string) => Promise<string[]>} trackedFiles
 * @property {() => Promise<GitVersion>} version
 */

/**
 * @typedef {object} CreateGitOptions
 * @property {(command: string, args: string[], options?: RunOptions) => Promise<RunResult>} run Injected spawner.
 * @property {string} repo Repository root; used as `cwd` for every call.
 * @property {number} [timeoutMs] Default per-call timeout.
 */

/** Default per-call timeout when none is configured. */
const DEFAULT_TIMEOUT_MS = 60_000;

/**
 * Subcommands that may be issued. A `null` rule means any arguments are fine;
 * a function receives the arguments after the subcommand and returns whether
 * they are acceptable.
 *
 * @type {Readonly<Record<string, ((rest: string[]) => boolean)|null>>}
 */
const ALLOWED_SUBCOMMANDS = Object.freeze({
  branch: (rest) => rest.length === 1 && rest[0] === '--show-current',
  fetch: (rest) => rest.length === 1 && rest[0] === 'origin',
  'rev-parse': null,
  'rev-list': null,
  'merge-tree': null,
  diff: null,
  show: null,
  status: null,
  'ls-files': null,
  tag: (rest) => rest[0] === '--list',
  log: null,
  version: (rest) => rest.length === 0,
});

/** Options that make a read command write a file or run a configured program. */
const FORBIDDEN_OPTION = /^--(?:output(?:=|$)|ext-diff$|textconv$|open-files-in-pager)/;

/**
 * A git command failed: non-zero exit, timeout, or spawn failure.
 */
export class GitError extends Error {
  /**
   * @param {string} message
   * @param {{args: string[], exitCode: number|null, stderr: string, timedOut?: boolean, spawnError?: string|null}} details
   */
  constructor(message, details) {
    super(message);
    this.name = 'GitError';
    this.args = details.args;
    this.exitCode = details.exitCode;
    this.stderr = details.stderr;
    this.timedOut = details.timedOut ?? false;
    this.spawnError = details.spawnError ?? null;
  }
}

/**
 * Validates a ref (or revision expression) before it reaches git: no leading
 * `-` (option injection), no whitespace, no control characters.
 *
 * @param {unknown} ref
 * @returns {string} The ref, unchanged.
 */
export function assertRef(ref) {
  if (typeof ref !== 'string' || ref === '') {
    throw new TypeError('Git ref must be a non-empty string.');
  }
  if (ref.startsWith('-')) {
    throw new TypeError(`Git ref ${JSON.stringify(ref)} must not start with "-".`);
  }
  // eslint-disable-next-line no-control-regex
  if (/[\s\u0000-\u001f\u007f]/.test(ref)) {
    throw new TypeError(`Git ref ${JSON.stringify(ref)} must not contain whitespace or control characters.`);
  }
  return ref;
}

/**
 * @param {unknown} filePath
 * @returns {string}
 */
function assertPath(filePath) {
  if (typeof filePath !== 'string' || filePath === '') {
    throw new TypeError('Git path must be a non-empty string.');
  }
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u001f\u007f]/.test(filePath)) {
    throw new TypeError(`Git path ${JSON.stringify(filePath)} must not contain control characters.`);
  }
  return filePath;
}

/**
 * @param {string[]} args
 */
function assertAllowed(args) {
  if (!Array.isArray(args) || args.length === 0 || args.some((a) => typeof a !== 'string')) {
    throw new TypeError('Git arguments must be a non-empty array of strings.');
  }
  const [sub, ...rest] = args;
  if (!Object.hasOwn(ALLOWED_SUBCOMMANDS, sub)) {
    throw new Error(`Git subcommand "${sub}" is not on the read-only allowlist.`);
  }
  const rule = ALLOWED_SUBCOMMANDS[sub];
  if (rule !== null && !rule(rest)) {
    throw new Error(`Git invocation "${args.join(' ')}" is not on the read-only allowlist.`);
  }
  const separator = rest.indexOf('--');
  const options = separator === -1 ? rest : rest.slice(0, separator);
  const forbidden = options.find((a) => FORBIDDEN_OPTION.test(a));
  if (forbidden !== undefined) {
    throw new Error(`Git option "${forbidden}" is not allowed in read-only mode.`);
  }
}

/**
 * Splits NUL-terminated output into its fields, dropping the trailing empty one.
 *
 * @param {string} text
 * @returns {string[]}
 */
function splitNul(text) {
  const parts = text.split('\0');
  if (parts.length > 0 && parts[parts.length - 1] === '') parts.pop();
  return parts;
}

/**
 * Parses `git status --porcelain=v1 -z` output.
 *
 * @param {string} text
 * @returns {StatusEntry[]}
 */
export function parseStatusZ(text) {
  const tokens = splitNul(text);
  /** @type {StatusEntry[]} */
  const entries = [];
  for (let i = 0; i < tokens.length; i += 1) {
    const token = tokens[i];
    if (token.length < 4 || token[2] !== ' ') {
      throw new Error(`Unexpected git status entry ${JSON.stringify(token)}.`);
    }
    const status = token.slice(0, 2);
    const entry = { status, path: token.slice(3) };
    if (status.includes('R') || status.includes('C')) {
      i += 1;
      if (i >= tokens.length) throw new Error(`Git status entry ${JSON.stringify(token)} lacks its original path.`);
      entries.push({ ...entry, origPath: tokens[i] });
    } else {
      entries.push(entry);
    }
  }
  return entries;
}

/**
 * Parses `git diff -z --name-status` output.
 *
 * @param {string} text
 * @returns {ChangedFile[]}
 */
export function parseNameStatusZ(text) {
  const tokens = splitNul(text);
  /** @type {ChangedFile[]} */
  const files = [];
  for (let i = 0; i < tokens.length; i += 1) {
    const code = tokens[i];
    const status = code.charAt(0);
    if (status === 'R' || status === 'C') {
      if (i + 2 >= tokens.length) throw new Error(`Git diff entry ${JSON.stringify(code)} lacks its paths.`);
      files.push({ status, path: tokens[i + 2], oldPath: tokens[i + 1] });
      i += 2;
    } else {
      if (i + 1 >= tokens.length) throw new Error(`Git diff entry ${JSON.stringify(code)} lacks its path.`);
      files.push({ status, path: tokens[i + 1] });
      i += 1;
    }
  }
  return files;
}

/**
 * Builds a `GitClient` bound to one repository root.
 *
 * @param {CreateGitOptions} options
 * @returns {GitClient}
 */
export function createGit(options) {
  const { run, repo } = options;
  if (typeof run !== 'function') throw new TypeError('createGit(): `run` must be a function.');
  if (typeof repo !== 'string' || repo === '') throw new TypeError('createGit(): `repo` must be a non-empty string.');
  const defaultTimeout = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;

  /** @type {GitClient['git']} */
  async function git(args, callOptions = {}) {
    assertAllowed(args);
    const result = await run('git', args, {
      cwd: repo,
      capture: 'text',
      timeoutMs: callOptions.timeoutMs ?? defaultTimeout,
      env: { ...callOptions.env, GIT_TERMINAL_PROMPT: '0', LC_ALL: 'C', GIT_OPTIONAL_LOCKS: '0' },
    });
    const label = `git ${args.join(' ')}`;
    if (result.spawnError) {
      throw new GitError(`${label} could not be started: ${result.spawnError}`, {
        args,
        exitCode: null,
        stderr: result.stderr ?? '',
        spawnError: result.spawnError,
      });
    }
    if (result.timedOut) {
      throw new GitError(`${label} timed out`, { args, exitCode: null, stderr: result.stderr ?? '', timedOut: true });
    }
    const exitCode = result.exitCode;
    if (exitCode === null || (exitCode !== 0 && !(callOptions.allowExitCodes ?? []).includes(exitCode))) {
      const stderr = (result.stderr ?? '').trim();
      throw new GitError(`${label} failed with exit code ${exitCode}${stderr ? `: ${stderr}` : ''}`, {
        args,
        exitCode,
        stderr: result.stderr ?? '',
      });
    }
    return { stdout: result.stdout ?? '', stderr: result.stderr ?? '', exitCode };
  }

  /**
   * @param {string} text
   * @param {string} what
   * @returns {number}
   */
  function toCount(text, what) {
    const n = Number(text);
    if (!Number.isInteger(n) || n < 0) throw new Error(`Unexpected ${what} from git: ${JSON.stringify(text)}.`);
    return n;
  }

  return {
    git,

    async currentBranch() {
      return (await git(['branch', '--show-current'])).stdout.trim();
    },

    async fetchOrigin(fetchOptions = {}) {
      await git(['fetch', 'origin'], { timeoutMs: fetchOptions.timeoutMs, env: fetchOptions.env });
    },

    async revParse(ref) {
      assertRef(ref);
      const { stdout, exitCode } = await git(['rev-parse', '--verify', '--quiet', `${ref}^{commit}`], {
        allowExitCodes: [1],
      });
      return exitCode === 0 ? stdout.trim() : null;
    },

    async aheadBehind(base) {
      assertRef(base);
      const { stdout } = await git(['rev-list', '--left-right', '--count', `${base}...HEAD`]);
      const [behind, ahead, ...extra] = stdout.trim().split(/\s+/);
      if (ahead === undefined || extra.length > 0) {
        throw new Error(`Unexpected rev-list output from git: ${JSON.stringify(stdout)}.`);
      }
      return { behind: toCount(behind, 'behind count'), ahead: toCount(ahead, 'ahead count') };
    },

    async mergeTreeConflicts(base) {
      assertRef(base);
      const { stdout, exitCode } = await git(['merge-tree', '--write-tree', '--name-only', base, 'HEAD'], {
        allowExitCodes: [1],
      });
      if (exitCode === 0) return { clean: true, files: [] };
      // Output: tree id, the conflicted file names, a blank line, then messages.
      const lines = stdout.split('\n').slice(1);
      const blank = lines.indexOf('');
      const files = (blank === -1 ? lines : lines.slice(0, blank)).filter((l) => l !== '');
      return { clean: false, files };
    },

    async changedFiles(base) {
      assertRef(base);
      const { stdout } = await git(['diff', '-z', '--name-status', `${base}...HEAD`, '--']);
      return parseNameStatusZ(stdout);
    },

    async showFile(ref, filePath) {
      assertRef(ref);
      assertPath(filePath);
      // `ref:path` is one object-name argument, so it cannot take the `--`
      // separator; the ref is validated and the path is bound to it.
      const out = await git(['show', `${ref}:${filePath}`], { allowExitCodes: [128] });
      if (out.exitCode === 0) return out.stdout;
      // Exit 128 is git's generic fatal code: only a missing path or object means "absent".
      if (/does not exist|exists on disk, but not in|invalid object name|bad revision|unknown revision/i.test(out.stderr)) {
        return null;
      }
      throw new GitError(`git show ${ref}:${filePath} failed with exit code 128: ${out.stderr.trim()}`, {
        args: ['show', `${ref}:${filePath}`],
        exitCode: 128,
        stderr: out.stderr,
      });
    },

    async tags(tagOptions = {}) {
      /** @type {string[]} */
      const args = ['tag', '--list', '--sort=-v:refname'];
      if (tagOptions.merged !== undefined) args.push('--merged', assertRef(tagOptions.merged));
      const { stdout } = await git(args);
      return stdout.split('\n').filter((l) => l !== '');
    },

    async logSince(tag) {
      /** @type {string[]} */
      const args = ['log', '-z', '--format=%H%x1f%s'];
      if (tag !== undefined && tag !== null) args.push(`${assertRef(tag)}..HEAD`);
      else args.push('HEAD');
      args.push('--');
      const { stdout } = await git(args);
      return splitNul(stdout).map((record) => {
        const [hash, subject = ''] = record.split('\x1f');
        return { hash, subject };
      });
    },

    async readWorkingTreeStatus() {
      const { stdout } = await git(['status', '--porcelain=v1', '-z']);
      return { entries: parseStatusZ(stdout) };
    },

    async trackedFiles(filePath) {
      assertPath(filePath);
      const { stdout } = await git(['ls-files', '-z', '--', filePath]);
      return splitNul(stdout);
    },

    async version() {
      const raw = (await git(['version'])).stdout.trim();
      const match = /(\d+)\.(\d+)(?:\.(\d+))?/.exec(raw);
      if (!match) throw new Error(`Unrecognised git version output: ${JSON.stringify(raw)}.`);
      return { raw, major: Number(match[1]), minor: Number(match[2]), patch: Number(match[3] ?? 0) };
    },
  };
}
