/**
 * Process execution for the release-check tooling.
 *
 * This is the only module that imports `node:child_process`. Every spawn is
 * shell-less (`shell: false`); npm is run as `node npm-cli.js ...` where
 * possible, and through a literal-argument `cmd.exe` fallback on Windows.
 *
 * Nothing here constructs an exec object implicitly: callers (the two entry
 * points) call `createExec()`, and everything else receives the object by
 * injection, so a test can never spawn a real npm by accident.
 */

import { spawn } from 'node:child_process';
import { accessSync, constants, createWriteStream, existsSync, statSync } from 'node:fs';
import path from 'node:path';

/** @typedef {'log'|'text'} CaptureMode */

/**
 * @typedef {object} RunOptions
 * @property {string} [cwd]
 * @property {NodeJS.ProcessEnv} [env] Merged over the base child environment.
 * @property {number} [timeoutMs] Kill the child after this many milliseconds.
 * @property {CaptureMode} [capture] Default `'log'`.
 * @property {string} [logDir] Required for `'log'` capture; must exist.
 * @property {string} [label] Log file name stem; derived from the command when omitted.
 */

/**
 * @typedef {object} RunResultBase
 * @property {number|null} exitCode `null` when the child was killed or never started.
 * @property {string|null} signal
 * @property {boolean} timedOut
 * @property {string|null} spawnError Error code (`ENOENT`, `EINVAL`, ...) or message when the spawn failed.
 */
/**
 * @typedef {RunResultBase & {stdoutPath: string, stderrPath: string, logPath: string}} LogRunResult
 *   `logPath` is the combined stdout and stderr in arrival order.
 */
/** @typedef {RunResultBase & {stdout: string, stderr: string}} TextRunResult */
/** @typedef {LogRunResult|TextRunResult} RunResult */

/**
 * @typedef {object} NpmInvocation
 * @property {'npm_execpath'|'path'|'cmd'} via How npm was resolved.
 * @property {string} command Executable to spawn.
 * @property {string[]} prefixArgs Arguments placed before the npm arguments.
 * @property {(args: string[]) => string[]} argv Builds the full argument vector; validates literal arguments for `cmd`.
 */

/**
 * @typedef {object} ResolveNpmOptions
 * @property {NodeJS.Platform} [platform]
 * @property {NodeJS.ProcessEnv} [env]
 * @property {string} [execPath] Node executable; default `process.execPath`.
 * @property {(name: string) => boolean} [onPath] Whether an executable of this name is on PATH.
 * @property {(file: string) => boolean} [exists] File existence probe.
 */

/**
 * @typedef {object} ExecObject
 * @property {(command: string, args: string[], options?: RunOptions) => Promise<RunResult>} run
 * @property {(args: string[], options?: RunOptions) => Promise<RunResult>} runNpm
 * @property {(options?: ResolveNpmOptions) => NpmInvocation|null} resolveNpm
 */

/** Variables added to every child to keep logs parseable. */
const CHILD_ENV_DEFAULTS = Object.freeze({
  npm_config_update_notifier: 'false',
  npm_config_fund: 'false',
  NO_COLOR: '1',
});

/** Arguments the Windows `cmd.exe` fallback accepts: literals that need no quoting. */
const CMD_SAFE_ARG = /^[A-Za-z0-9@._:=/-]+$/;

const NETWORK_PATTERNS = [
  /\bENOTFOUND\b/,
  /\bEAI_AGAIN\b/,
  /\bECONNREFUSED\b/,
  /\bECONNRESET\b/,
  /\bETIMEDOUT\b/,
  /\bENETUNREACH\b/,
  /\bEHOSTUNREACH\b/,
  /request to \S+ failed/i,
];
const AUTH_PATTERNS = [/\bE401\b/, /\bENEEDAUTH\b/];

let logSequence = 0;

/**
 * Child environment: the process environment plus the log-friendly defaults,
 * then any caller overrides.
 *
 * @param {NodeJS.ProcessEnv} [overrides]
 * @returns {NodeJS.ProcessEnv}
 */
function childEnv(overrides) {
  return { ...process.env, ...CHILD_ENV_DEFAULTS, ...overrides };
}

/**
 * @param {string} command
 * @param {string[]} args
 * @param {string|undefined} label
 */
function logStem(command, args, label) {
  const raw = label ?? [path.basename(command), ...args.slice(0, 2)].join('-');
  const safe = raw.replace(/[^A-Za-z0-9._-]+/g, '_').slice(0, 60);
  logSequence += 1;
  return `${String(logSequence).padStart(3, '0')}-${safe}`;
}

const KILL_GRACE_MS = 1000;

/**
 * @param {string} dir
 * @returns {boolean}
 */
function isDirectory(dir) {
  try {
    return statSync(dir).isDirectory();
  } catch {
    return false;
  }
}

/**
 * Runs a command without a shell and captures its output.
 *
 * @param {string} command
 * @param {string[]} args
 * @param {RunOptions} [options]
 * @returns {Promise<RunResult>}
 */
export async function run(command, args, options = {}) {
  const capture = options.capture ?? 'log';
  if (capture !== 'log' && capture !== 'text') {
    throw new TypeError(`Unknown capture mode "${String(capture)}".`);
  }
  if (capture === 'log' && !options.logDir) {
    throw new TypeError("run(): capture 'log' requires a logDir.");
  }
  if (capture === 'log' && !isDirectory(/** @type {string} */ (options.logDir))) {
    throw new TypeError(`run(): logDir "${options.logDir}" is not an existing directory.`);
  }

  /** @type {import('node:fs').WriteStream[]} */
  const streams = [];
  /** @type {Promise<void>[]} */
  const streamsClosed = [];
  /** @type {import('node:fs').WriteStream|null} */
  let outFile = null;
  /** @type {import('node:fs').WriteStream|null} */
  let errFile = null;
  /** @type {import('node:fs').WriteStream|null} */
  let allFile = null;
  let stdoutPath = '';
  let stderrPath = '';
  let logPath = '';
  if (capture === 'log') {
    const stem = path.join(/** @type {string} */ (options.logDir), logStem(command, args, options.label));
    stdoutPath = `${stem}.stdout.log`;
    stderrPath = `${stem}.stderr.log`;
    logPath = `${stem}.log`;
    outFile = createWriteStream(stdoutPath, { mode: 0o600 });
    errFile = createWriteStream(stderrPath, { mode: 0o600 });
    allFile = createWriteStream(logPath, { mode: 0o600 });
    streams.push(outFile, errFile, allFile);
    // Listeners are attached at creation so a stream that closes early
    // (open failure) can never leave a later wait pending forever.
    for (const s of streams) {
      s.on('error', () => {});
      streamsClosed.push(new Promise((res) => s.once('close', () => res(undefined))));
    }
  }

  let stdout = '';
  let stderr = '';
  let timedOut = false;
  /** @type {string|null} */
  let spawnError = null;
  /** @type {number|null} */
  let exitCode = null;
  /** @type {string|null} */
  let signal = null;

  await new Promise((resolve) => {
    /** @type {import('node:child_process').ChildProcess} */
    let child;
    try {
      child = spawn(command, args, {
        shell: false,
        windowsHide: true,
        cwd: options.cwd,
        env: childEnv(options.env),
        stdio: ['ignore', 'pipe', 'pipe'],
      });
    } catch (err) {
      spawnError = errorCode(err);
      resolve(undefined);
      return;
    }

    let settled = false;
    function settle() {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      if (graceTimer) clearTimeout(graceTimer);
      resolve(undefined);
    }
    /** @type {NodeJS.Timeout|undefined} */
    let timer;
    /** @type {NodeJS.Timeout|undefined} */
    let graceTimer;
    if (options.timeoutMs !== undefined && options.timeoutMs > 0) {
      timer = setTimeout(() => {
        timedOut = true;
        child.kill('SIGKILL');
        // A grandchild may keep the stdio pipes open after the child dies, which
        // would delay 'close' indefinitely: bound the wait and drop the pipes.
        graceTimer = setTimeout(() => {
          child.stdout?.destroy();
          child.stderr?.destroy();
          settle();
        }, KILL_GRACE_MS);
      }, options.timeoutMs);
    }

    child.stdout?.on('data', (/** @type {Buffer} */ chunk) => {
      if (capture === 'log') {
        outFile?.write(chunk);
        allFile?.write(chunk);
      } else {
        stdout += chunk.toString('utf8');
      }
    });
    child.stderr?.on('data', (/** @type {Buffer} */ chunk) => {
      if (capture === 'log') {
        errFile?.write(chunk);
        allFile?.write(chunk);
      } else {
        stderr += chunk.toString('utf8');
      }
    });

    child.on('exit', (code, sig) => {
      exitCode = code;
      signal = sig;
    });
    child.on('error', (err) => {
      spawnError = errorCode(err);
      settle();
    });
    child.on('close', (code, sig) => {
      exitCode = code;
      signal = sig;
      settle();
    });
  });

  if (streams.length > 0) {
    for (const s of streams) s.end();
    await Promise.all(streamsClosed);
  }

  /** @type {RunResultBase} */
  const base = { exitCode, signal, timedOut, spawnError };
  return capture === 'log'
    ? { ...base, stdoutPath, stderrPath, logPath }
    : { ...base, stdout, stderr };
}

/**
 * @param {unknown} err
 * @returns {string}
 */
function errorCode(err) {
  if (err !== null && typeof err === 'object') {
    const e = /** @type {{code?: unknown, message?: unknown}} */ (err);
    if (typeof e.code === 'string') return e.code;
    if (typeof e.message === 'string') return e.message;
  }
  return String(err);
}

/**
 * Default PATH probe: is an executable called `name` on PATH?
 *
 * @param {NodeJS.ProcessEnv} env
 * @param {NodeJS.Platform} platform
 * @returns {(name: string) => boolean}
 */
function pathProbe(env, platform) {
  return (name) => {
    const dirs = (env.PATH ?? env.Path ?? '').split(path.delimiter).filter(Boolean);
    const exts =
      platform === 'win32' ? ['', ...(env.PATHEXT ?? '.COM;.EXE;.BAT;.CMD').split(';')] : [''];
    for (const dir of dirs) {
      for (const ext of exts) {
        try {
          accessSync(path.join(dir, name + ext), constants.X_OK);
          return true;
        } catch {
          // try the next candidate
        }
      }
    }
    return false;
  };
}

/**
 * Resolves how to invoke npm, in order:
 *
 * 1. `npm_execpath` naming an existing `npm-cli.js`: `node npm-cli.js ...`.
 * 2. POSIX: `npm` from PATH. Windows: `cmd.exe /d /s /c npm ...` (never a
 *    direct `npm.cmd` spawn), with every argument restricted to literals.
 * 3. Nothing resolves: `null`.
 *
 * No path next to `execPath` is ever probed.
 *
 * @param {ResolveNpmOptions} [options]
 * @returns {NpmInvocation|null}
 */
export function resolveNpm(options = {}) {
  const platform = options.platform ?? process.platform;
  const env = options.env ?? process.env;
  const execPath = options.execPath ?? process.execPath;
  const exists = options.exists ?? existsSync;
  const onPath = options.onPath ?? pathProbe(env, platform);

  const npmCli = env.npm_execpath;
  if (npmCli && /^npm-cli\.c?js$/.test(path.basename(npmCli)) && exists(npmCli)) {
    return {
      via: 'npm_execpath',
      command: execPath,
      prefixArgs: [npmCli],
      argv: (args) => [npmCli, ...args],
    };
  }

  if (platform === 'win32') {
    if (!onPath('npm')) return null;
    const prefixArgs = ['/d', '/s', '/c', 'npm'];
    return {
      via: 'cmd',
      command: 'cmd.exe',
      prefixArgs,
      argv: (args) => {
        for (const arg of args) {
          if (!CMD_SAFE_ARG.test(arg)) {
            throw new Error(
              `Refusing to pass argument ${JSON.stringify(arg)} to npm through cmd.exe: ` +
                'only literal characters [A-Za-z0-9@._:=/-] are allowed.',
            );
          }
        }
        return [...prefixArgs, ...args];
      },
    };
  }

  if (!onPath('npm')) return null;
  return { via: 'path', command: 'npm', prefixArgs: [], argv: (args) => [...args] };
}

/**
 * Runs npm with the given arguments. When npm cannot be resolved the result
 * carries `spawnError: 'ENOENT'` and no child is spawned.
 *
 * @param {string[]} args
 * @param {RunOptions & {resolve?: ResolveNpmOptions}} [options]
 * @returns {Promise<RunResult>}
 */
export async function runNpm(args, options = {}) {
  const { resolve, ...runOptions } = options;
  const invocation = resolveNpm(resolve);
  if (invocation === null) {
    return unspawned(runOptions.capture ?? 'log', 'ENOENT');
  }
  return run(invocation.command, invocation.argv(args), { label: `npm-${args[0] ?? ''}`, ...runOptions });
}

/**
 * @param {CaptureMode} capture
 * @param {string} spawnError
 * @returns {RunResult}
 */
function unspawned(capture, spawnError) {
  /** @type {RunResultBase} */
  const base = { exitCode: null, signal: null, timedOut: false, spawnError };
  return capture === 'log'
    ? { ...base, stdoutPath: '', stderrPath: '', logPath: '' }
    : { ...base, stdout: '', stderr: '' };
}

/**
 * Classifies a failed command's output.
 *
 * @param {string} stdout
 * @param {string} stderr
 * @returns {'network'|'auth'|null}
 */
export function classifyFailure(stdout, stderr) {
  const text = `${stdout}\n${stderr}`;
  if (NETWORK_PATTERNS.some((re) => re.test(text))) return 'network';
  if (AUTH_PATTERNS.some((re) => re.test(text))) return 'auth';
  return null;
}

/**
 * @typedef {object} CreateExecOptions
 * @property {ResolveNpmOptions} [resolve] Overrides for npm resolution (tests, entry points).
 * @property {NodeJS.ProcessEnv} [env] Extra child environment for every run.
 */

/**
 * Bundles the exec functions into the object that is injected everywhere.
 * Only the two production entry points call this.
 *
 * @param {CreateExecOptions} [options]
 * @returns {ExecObject}
 */
export function createExec(options = {}) {
  /** @param {RunOptions} [runOptions] */
  const withEnv = (runOptions = {}) => ({
    ...runOptions,
    env: { ...options.env, ...runOptions.env },
  });
  return {
    run: (command, args, runOptions) => run(command, args, withEnv(runOptions)),
    runNpm: (args, runOptions) => runNpm(args, { ...withEnv(runOptions), resolve: options.resolve }),
    resolveNpm: (resolveOptions) => resolveNpm({ ...options.resolve, ...resolveOptions }),
  };
}
