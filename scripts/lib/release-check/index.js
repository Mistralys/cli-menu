/**
 * Module API of the release-check tool: the one entry that the CLI, the
 * developer menu and tests call. Production callers build `exec` with
 * `createExec()`; there is deliberately no default.
 */

import { CHECKS } from './checks/index.js';
import { HarnessError, createContext } from './context.js';
import { buildReport, describeChecks, formatList, formatReport, toJson, SCHEMA_VERSION } from './report.js';
import { SelectionError, expandSelection, runChecks } from './runner.js';

export { HarnessError } from './context.js';
export { SelectionError, RegistryError } from './runner.js';
export { UsageError, parseCliArgs, usageText } from './args.js';
export { formatReport, toJson, formatList, SCHEMA_VERSION };

/**
 * @typedef {object} RunReleaseCheckOptions
 * @property {import('../exec.js').ExecObject} exec Required; throws a `TypeError` without it.
 * @property {string} repo Repository root.
 * @property {'release'|'pre-merge'} [mode]
 * @property {boolean} [noFetch]
 * @property {string} [scratch]
 * @property {string[]} [only]
 * @property {string[]} [skip]
 * @property {readonly import('./runner.js').CheckDescriptor[]} [checks] Registry override (tests).
 */

/**
 * The check inventory without the `run` functions.
 *
 * @returns {ReturnType<typeof describeChecks>}
 */
export function listChecks() {
  return describeChecks(CHECKS);
}

/**
 * Runs the selected checks and returns the report.
 *
 * @param {RunReleaseCheckOptions} options
 * @returns {Promise<import('./report.js').Report>}
 * @throws {TypeError} Without `options.exec`.
 * @throws {HarnessError|SelectionError} Usage or harness problems (exit code 2 at the CLI).
 */
export async function runReleaseCheck(options) {
  if (options === undefined || options === null || options.exec === undefined || options.exec === null) {
    throw new TypeError('runReleaseCheck(): an `exec` object is required.');
  }
  const checks = /** @type {import('./runner.js').CheckDescriptor[]} */ (options.checks ?? CHECKS);
  const only = options.only ?? [];
  const skip = options.skip ?? [];
  // Validate tokens before any git or network work.
  const onlyIds = expandSelection(checks, only);
  expandSelection(checks, skip);

  const startedAt = new Date();
  const ctx = await createContext({
    exec: options.exec,
    repo: options.repo,
    mode: options.mode,
    noFetch: options.noFetch,
    scratch: options.scratch,
  });

  const selected = checks.filter((c) => onlyIds.size === 0 || onlyIds.has(c.id));
  if (ctx.mode === null) {
    if (selected.some((c) => c.modes.length < 2)) {
      throw new HarnessError('detached HEAD: pass --mode <release|pre-merge> (or select shared checks only with --only S).');
    }
  } else {
    const mode = ctx.mode;
    const outside = selected.filter((c) => onlyIds.size > 0 && !c.modes.includes(mode));
    if (outside.length > 0) {
      throw new SelectionError(
        `Check ${outside.map((c) => c.id).join(', ')} does not run in ${mode} mode.`,
      );
    }
  }

  const results = await runChecks({ checks, exec: options.exec, ctx, only, skip });
  return buildReport({ ctx, results, startedAt });
}
