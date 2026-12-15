/**
 * Shared checks S0 to S5 of the release-check tool: the mode-independent
 * steps that run the same way before a release and before a merge.
 *
 * Every check receives the run context (`ctx`) and spawns npm only through
 * `ctx.exec.runNpm`, so a test injects a fake exec and never starts a real
 * npm. Output is captured to log files in `ctx.scratch`; each result carries
 * the rerunnable `command` and the absolute path of its `log`.
 *
 * Checks only report. The suggested `fix` of a FAIL is text for the agent or
 * the user and is never applied here.
 */

import { readFileSync } from 'node:fs';
import path from 'node:path';

import { classifyFailure } from '../../exec.js';
import { TIMEOUTS, FORBIDDEN_PACK_PREFIXES } from '../context.js';
import { comparePack, findMissingDistEntries } from '../pack.js';
import { fail, notRun, pass } from '../runner.js';

/** @typedef {import('../context.js').RunContext} RunContext */
/** @typedef {import('../runner.js').CheckDescriptor} CheckDescriptor */
/** @typedef {import('../runner.js').CheckOutcome} CheckOutcome */

/** Longest list of warning lines kept as individual notes. */
const MAX_WARN_NOTES = 10;

// eslint-disable-next-line no-control-regex
const ANSI = /\u001b\[[0-9;]*[A-Za-z]/g;

/**
 * @typedef {object} NpmStep
 * @property {string} command Rerunnable command line.
 * @property {number|null} exitCode
 * @property {boolean} timedOut
 * @property {string|null} spawnError
 * @property {string} stdout
 * @property {string} stderr
 * @property {string} combined Stdout and stderr in arrival order.
 * @property {string|null} log Absolute log path, or `null` when nothing was captured.
 * @property {number} timeoutMs
 */

/**
 * @param {string|undefined} file
 * @returns {string} File content without ANSI escapes, `''` when unreadable.
 */
function readLog(file) {
  if (file === undefined || file === '') return '';
  try {
    return readFileSync(file, 'utf8').replace(ANSI, '');
  } catch {
    return '';
  }
}

/**
 * Runs one npm command with log capture in the scratch directory.
 *
 * @param {RunContext} ctx
 * @param {string[]} args
 * @param {number} timeoutMs
 * @returns {Promise<NpmStep>}
 */
export async function runNpmStep(ctx, args, timeoutMs) {
  const result = await ctx.exec.runNpm(args, {
    capture: 'log',
    logDir: ctx.scratch,
    cwd: ctx.repo,
    timeoutMs,
  });
  const logs = 'logPath' in result ? result : null;
  return {
    command: `npm ${args.join(' ')}`,
    exitCode: result.exitCode,
    timedOut: result.timedOut,
    spawnError: result.spawnError,
    stdout: readLog(logs?.stdoutPath),
    stderr: readLog(logs?.stderrPath),
    combined: readLog(logs?.logPath),
    log: logs !== null && logs.logPath !== '' ? logs.logPath : null,
    timeoutMs,
  };
}

/**
 * @param {string} text
 * @returns {string} The last non-empty line, trimmed.
 */
function lastLine(text) {
  const lines = text.split(/\r?\n/).map((l) => l.trim()).filter((l) => l !== '');
  return lines.length > 0 ? lines[lines.length - 1] : '';
}

/**
 * @param {NpmStep} step
 * @returns {{command: string, log: string|null}}
 */
export function refs(step) {
  return { command: step.command, log: step.log };
}

/**
 * The outcome for a command that did not run to a normal exit (spawn failure
 * or timeout), or `null` when it did.
 *
 * @param {NpmStep} step
 * @returns {CheckOutcome|null}
 */
export function abnormal(step) {
  if (step.spawnError !== null) {
    return notRun('tool-missing', `${step.command} could not be started (${step.spawnError})`, refs(step));
  }
  if (step.timedOut) {
    return fail(`${step.command} timed out after ${step.timeoutMs} ms`, {
      ...refs(step),
      evidence: { timedOut: true },
    });
  }
  return null;
}

/**
 * @param {NpmStep} step
 * @returns {string} `"<command> exited <code>: <last output line>"`.
 */
export function failureDetail(step) {
  const tail = lastLine(step.combined);
  return `${step.command} exited ${step.exitCode}${tail === '' ? '' : `: ${tail}`}`;
}

/**
 * Plain pass-on-exit-0 outcome shared by S1.
 *
 * @param {NpmStep} step
 * @param {Record<string, unknown>} [evidence]
 * @returns {CheckOutcome}
 */
function exitZeroOutcome(step, evidence = {}) {
  const odd = abnormal(step);
  if (odd !== null) return odd;
  if (step.exitCode === 0) {
    return pass(`${step.command} exited 0`, { ...refs(step), evidence });
  }
  return fail(failureDetail(step), { ...refs(step), evidence: { exitCode: step.exitCode, ...evidence } });
}

/**
 * Collects the notes of an `npm ci` log: `npm warn` lines and a non-zero
 * vulnerability summary.
 *
 * @param {string} text
 * @returns {string[]}
 */
export function npmCiNotes(text) {
  /** @type {string[]} */
  const notes = [];
  const warns = [...new Set(text.split(/\r?\n/).map((l) => l.trim()).filter((l) => /^npm warn\b/i.test(l)))];
  notes.push(...warns.slice(0, MAX_WARN_NOTES));
  if (warns.length > MAX_WARN_NOTES) notes.push(`${warns.length - MAX_WARN_NOTES} more npm warn lines in the log`);
  const found = /found\s+(\d+)\s+vulnerabilit(?:y|ies)([^\n]*)/i.exec(text);
  if (found !== null && Number(found[1]) > 0) {
    notes.push(`npm ci: found ${found[1]} vulnerabilities${found[2].trim() === '' ? '' : ` ${found[2].trim()}`} (informational, includes dev dependencies)`);
  }
  return notes;
}

/**
 * @typedef {{passed: number, failed: number, skipped: number, todo: number, total: number|null}} Counts
 */

/**
 * Parses a Vitest summary line such as `Tests  1 failed | 20 passed | 1 skipped (22)`.
 *
 * @param {string} text
 * @param {'Test Files'|'Tests'} label
 * @returns {Counts|null}
 */
function parseVitestLine(text, label) {
  const match = new RegExp(`^\\s*${label}\\s+(.+)$`, 'm').exec(text);
  if (match === null) return null;
  /** @type {Counts} */
  const counts = { passed: 0, failed: 0, skipped: 0, todo: 0, total: null };
  let any = false;
  for (const m of match[1].matchAll(/(\d+)\s+(passed|failed|skipped|todo)\b/g)) {
    counts[/** @type {'passed'|'failed'|'skipped'|'todo'} */ (m[2])] = Number(m[1]);
    any = true;
  }
  const total = /\((\d+)\)\s*$/.exec(match[1].trim());
  if (total !== null) counts.total = Number(total[1]);
  return any ? counts : null;
}

/**
 * Parses the Vitest summary of a log.
 *
 * @param {string} text
 * @returns {{testFiles: Counts|null, tests: Counts|null}|null} `null` when the log has no summary.
 */
export function parseVitestSummary(text) {
  const testFiles = parseVitestLine(text, 'Test Files');
  const tests = parseVitestLine(text, 'Tests');
  return testFiles === null && tests === null ? null : { testFiles, tests };
}

/**
 * @param {Counts|null} c
 * @returns {string}
 */
function formatCounts(c) {
  if (c === null) return 'n/a';
  const parts = [`${c.passed} passed`];
  if (c.failed > 0) parts.unshift(`${c.failed} failed`);
  if (c.skipped > 0) parts.push(`${c.skipped} skipped`);
  return parts.join(', ');
}

/**
 * @param {string} text
 * @returns {unknown} Parsed JSON, or `undefined` when none could be parsed.
 */
function parseJsonOutput(text) {
  const trimmed = text.trim();
  if (trimmed === '') return undefined;
  try {
    return JSON.parse(trimmed);
  } catch {
    // Fall through: tolerate lifecycle noise before the JSON document.
  }
  const start = trimmed.search(/^[[{]/m);
  if (start > 0) {
    try {
      return JSON.parse(trimmed.slice(start));
    } catch {
      return undefined;
    }
  }
  return undefined;
}

/** @type {CheckDescriptor} */
const S0 = {
  id: 'S0',
  step: 'S0',
  title: 'Clean install',
  kind: 'mechanical',
  modes: ['release', 'pre-merge'],
  needs: ['npm'],
  async run(ctx) {
    const step = await runNpmStep(ctx, ['ci'], TIMEOUTS.npmCi);
    const odd = abnormal(step);
    if (odd !== null) return odd;
    const notes = npmCiNotes(step.combined);
    if (step.exitCode === 0) {
      return pass('npm ci exited 0', { ...refs(step), notes });
    }
    if (classifyFailure(step.stdout, step.stderr) === 'network') {
      return notRun('network', `npm ci failed on a network error: ${lastLine(step.combined)}`, { ...refs(step), notes });
    }
    return fail(failureDetail(step), {
      ...refs(step),
      notes,
      fix: 'Run `npm install` and commit the updated lock file, then rerun `npm ci`.',
      evidence: { exitCode: step.exitCode },
    });
  },
};

/** @type {CheckDescriptor} */
const S1 = {
  id: 'S1',
  step: 'S1',
  title: 'TypeScript type check',
  kind: 'mechanical',
  modes: ['release', 'pre-merge'],
  requires: 'S0',
  needs: ['npm'],
  async run(ctx) {
    return exitZeroOutcome(await runNpmStep(ctx, ['run', 'typecheck'], TIMEOUTS.npmBuild));
  },
};

/** @type {CheckDescriptor} */
const S2 = {
  id: 'S2',
  step: 'S2',
  title: 'Test suite',
  kind: 'mechanical',
  modes: ['release', 'pre-merge'],
  requires: 'S0',
  needs: ['npm'],
  async run(ctx) {
    const step = await runNpmStep(ctx, ['test'], TIMEOUTS.npmTest);
    const summary = parseVitestSummary(step.combined);
    const evidence = summary === null ? {} : { vitest: summary };
    const odd = abnormal(step);
    if (odd !== null) return odd;
    const suffix =
      summary === null
        ? ''
        : ` (files: ${formatCounts(summary.testFiles)}; tests: ${formatCounts(summary.tests)})`;
    if (step.exitCode === 0) {
      return pass(`npm test exited 0${suffix}`, { ...refs(step), evidence });
    }
    return fail(`${failureDetail(step)}${suffix}`, {
      ...refs(step),
      evidence: { exitCode: step.exitCode, ...evidence },
    });
  },
};

/** @type {CheckDescriptor} */
const S3 = {
  id: 'S3',
  step: 'S3',
  title: 'Build and dist output',
  kind: 'mechanical',
  modes: ['release', 'pre-merge'],
  requires: 'S0',
  needs: ['npm'],
  async run(ctx) {
    const step = await runNpmStep(ctx, ['run', 'build'], TIMEOUTS.npmBuild);
    const odd = abnormal(step);
    if (odd !== null) return odd;
    if (step.exitCode !== 0) {
      return fail(failureDetail(step), { ...refs(step), evidence: { exitCode: step.exitCode } });
    }
    /** @type {string[]} */
    let missing;
    try {
      missing = findMissingDistEntries(ctx.repo);
    } catch (err) {
      return fail(`npm run build exited 0 but package.json could not be read: ${err instanceof Error ? err.message : String(err)}`, refs(step));
    }
    if (missing.length > 0) {
      return fail(`build output is missing: ${missing.join(', ')}`, {
        ...refs(step),
        evidence: { missing },
        fix: 'Check the tsup configuration and the `main`, `module`, `types` and `exports` fields of package.json.',
      });
    }
    return pass('npm run build exited 0 and every package.json entry file exists', {
      ...refs(step),
      evidence: { missing },
    });
  },
};

/**
 * @param {unknown} parsed Parsed `npm pack --json` output.
 * @returns {string[]|null} Packed paths, or `null` when the shape is unexpected.
 */
function packedPaths(parsed) {
  const first = Array.isArray(parsed) ? parsed[0] : undefined;
  if (first === null || typeof first !== 'object' || !Array.isArray(first.files)) return null;
  /** @type {string[]} */
  const paths = [];
  for (const file of first.files) {
    if (file === null || typeof file !== 'object' || typeof file.path !== 'string') return null;
    paths.push(file.path);
  }
  return paths;
}

/** @type {CheckDescriptor} */
const S4 = {
  id: 'S4',
  step: 'S4',
  title: 'Packed contents',
  kind: 'mechanical',
  modes: ['release', 'pre-merge'],
  requires: 'S3',
  needs: ['npm'],
  async run(ctx) {
    const step = await runNpmStep(ctx, ['pack', '--dry-run', '--json', '--ignore-scripts'], TIMEOUTS.pack);
    const odd = abnormal(step);
    if (odd !== null) return odd;
    if (step.exitCode !== 0) {
      return fail(failureDetail(step), { ...refs(step), evidence: { exitCode: step.exitCode } });
    }
    const paths = packedPaths(parseJsonOutput(step.stdout));
    if (paths === null) {
      return fail(`could not parse the npm pack JSON output; see ${step.log ?? 'the log'}`, refs(step));
    }
    /** @type {import('../pack.js').PackageJsonLike} */
    let pkg;
    try {
      pkg = JSON.parse(readFileSync(path.join(ctx.repo, 'package.json'), 'utf8'));
    } catch (err) {
      return fail(`package.json could not be read: ${err instanceof Error ? err.message : String(err)}`, refs(step));
    }
    const cmp = comparePack(paths, pkg, FORBIDDEN_PACK_PREFIXES);
    const notes = cmp.unexpectedTopLevel.map((entry) => `unexpected top-level entry in the pack: ${entry}`);
    const problems = [];
    if (cmp.missing.length > 0) problems.push(`missing from the pack: ${cmp.missing.join(', ')}`);
    if (cmp.forbidden.length > 0) problems.push(`forbidden paths in the pack: ${cmp.forbidden.join(', ')}`);
    if (cmp.emptyFilesEntries.length > 0) {
      problems.push(`\`files\` entries with no packed path: ${cmp.emptyFilesEntries.join(', ')}`);
    }
    const evidence = { ...cmp, packedCount: paths.length };
    if (problems.length > 0) {
      return fail(problems.join('; '), {
        ...refs(step),
        notes,
        evidence,
        fix: 'Correct the `files` field of package.json or the build output, then rerun `npm pack --dry-run`.',
      });
    }
    return pass(`pack contains every required entry and no forbidden path (${paths.length} files)`, {
      ...refs(step),
      notes,
      evidence,
    });
  },
};

/** Advisory severities below the audit level, reported as notes. */
const LOWER_SEVERITIES = /** @type {const} */ (['info', 'low', 'moderate']);

/** @type {CheckDescriptor} */
const S5 = {
  id: 'S5',
  step: 'S5',
  title: 'Dependency advisories',
  kind: 'mechanical',
  modes: ['release', 'pre-merge'],
  requires: 'S0',
  needs: ['npm'],
  async run(ctx) {
    const step = await runNpmStep(ctx, ['audit', '--omit=dev', '--audit-level=high', '--json'], TIMEOUTS.audit);
    const odd = abnormal(step);
    if (odd !== null) return odd;

    const parsed = /** @type {any} */ (parseJsonOutput(step.stdout));
    const error = parsed !== null && typeof parsed === 'object' ? parsed.error : undefined;
    if (error !== undefined && error !== null) {
      const code = typeof error.code === 'string' ? error.code : '';
      const summary = typeof error.summary === 'string' ? error.summary : typeof parsed.message === 'string' ? parsed.message : '';
      const network = classifyFailure(code, `${summary}\n${step.stderr}`) === 'network';
      if (network) return notRun('network', `npm audit could not reach the registry (${code || 'network error'})`, refs(step));
      return fail(`npm audit failed with ${code === '' ? 'an error' : `error code ${code}`}${summary === '' ? '' : `: ${summary}`}`, {
        ...refs(step),
        evidence: { errorCode: code, exitCode: step.exitCode },
      });
    }

    const counts = parsed?.metadata?.vulnerabilities;
    if (counts === null || typeof counts !== 'object') {
      if (classifyFailure(step.stdout, step.stderr) === 'network') {
        return notRun('network', 'npm audit could not reach the registry', refs(step));
      }
      return fail(`could not parse the npm audit JSON output; see ${step.log ?? 'the log'}`, refs(step));
    }

    const high = Number(counts.high ?? 0) + Number(counts.critical ?? 0);
    const notes = LOWER_SEVERITIES.filter((s) => Number(counts[s] ?? 0) > 0).map(
      (s) => `${counts[s]} ${s} severity advisories (below the high audit level)`,
    );
    const evidence = { vulnerabilities: counts };
    if (high > 0 || step.exitCode !== 0) {
      return fail(
        high > 0
          ? `npm audit found ${high} high or critical advisories in production dependencies`
          : failureDetail(step),
        {
          ...refs(step),
          notes,
          evidence: { ...evidence, exitCode: step.exitCode },
          fix: 'Update or replace the affected production dependencies (see `npm audit --omit=dev`).',
        },
      );
    }
    return pass('npm audit found no high or critical advisories in production dependencies', {
      ...refs(step),
      notes,
      evidence,
    });
  },
};

/** The shared checks in table order. */
export const sharedChecks = Object.freeze([S0, S1, S2, S3, S4, S5]);
