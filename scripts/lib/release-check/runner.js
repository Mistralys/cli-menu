/**
 * Result model and runner of the release-check tool.
 *
 * The runner is the only producer and the only judge of check results: it
 * selects checks, executes them in registry order, resolves `requires` and
 * `needs`, and enforces the status invariants. A bug in a check can therefore
 * never look like a defect in the code under check; it becomes NOT_RUN with
 * the reason `internal-error`.
 *
 * Nothing in this module spawns a process. The check list and the `exec`
 * object are parameters, so tests pass synthetic descriptors and a fake exec.
 */

/** @typedef {'PASS'|'FAIL'|'NOT_RUN'|'REVIEW'} Status */
/** @typedef {'skipped'|'blocked'|'tool-missing'|'network'|'unavailable'|'internal-error'} NotRunReason */
/** @typedef {'mechanical'|'evidence'} CheckKind */
/** @typedef {'npm'|'git'|'fresh-base'|'base'} Need */

/**
 * @typedef {object} CheckOutcome What a check's `run()` returns (built with the factories).
 * @property {Status} status
 * @property {NotRunReason|null} notRunReason
 * @property {string} detail One line: the evidence or the failing output.
 * @property {string[]} notes Warnings and observations; PASS with notes renders as "PASS (noted)".
 * @property {string[]} review Open questions for the agent (evidence checks only).
 * @property {string|null} fix Suggested fix on FAIL (never applied by the tool).
 * @property {Record<string, unknown>} evidence Check-specific facts.
 * @property {string|null} command The underlying command, for a manual rerun.
 * @property {string|null} log Absolute path of the captured output in the scratch directory.
 */

/**
 * @typedef {object} CheckResult
 * @property {string} id
 * @property {string} step
 * @property {string} title
 * @property {CheckKind} kind
 * @property {Status} status
 * @property {NotRunReason|null} notRunReason
 * @property {string} detail
 * @property {string[]} notes
 * @property {string[]} review
 * @property {string|null} fix
 * @property {Record<string, unknown>} evidence
 * @property {string|null} command
 * @property {string|null} log
 * @property {number} durationMs
 */

/**
 * @typedef {object} RunContext Run context as far as the runner reads it.
 *   Further properties are owned by `context.js` and read by the checks.
 * @property {'release'|'pre-merge'|null} [mode] Detected or forced mode.
 * @property {{status: 'ok'|'failed'|'skipped', detail?: string}} [fetch] Outcome of `git fetch origin`.
 * @property {boolean} [noFetch] `--no-fetch` was given.
 * @property {boolean} [baseResolved] `origin/main` resolves to a commit.
 * @property {boolean} [gitAvailable] False when git cannot be resolved or spawned.
 * @property {string} [baseRef] Display name of the baseline, default `origin/main`.
 */

/**
 * @typedef {object} CheckDescriptor
 * @property {string} id 'S0', 'R2.version', 'M3.sigint'
 * @property {string} step Skill row the check rolls up into: 'S0', 'R2', 'M3'.
 * @property {string} title
 * @property {CheckKind} kind
 * @property {('release'|'pre-merge')[]} modes
 * @property {string} [requires] One prerequisite check id: ordering and blocking within one run.
 * @property {Need[]} [needs] Prerequisites the runner resolves before calling `run`.
 * @property {(ctx: any) => Promise<CheckOutcome>} run
 */

/**
 * @typedef {object} ExecLike The part of the exec object the runner touches.
 * @property {(...args: any[]) => any} [resolveNpm] Returns the npm invocation or null.
 */

/** @type {Readonly<{PASS: 'PASS', FAIL: 'FAIL', NOT_RUN: 'NOT_RUN', REVIEW: 'REVIEW'}>} */
export const STATUS = Object.freeze({
  PASS: 'PASS',
  FAIL: 'FAIL',
  NOT_RUN: 'NOT_RUN',
  REVIEW: 'REVIEW',
});

/** @type {Readonly<Record<'SKIPPED'|'BLOCKED'|'TOOL_MISSING'|'NETWORK'|'UNAVAILABLE'|'INTERNAL_ERROR', NotRunReason>>} */
export const NOT_RUN_REASON = Object.freeze({
  SKIPPED: 'skipped',
  BLOCKED: 'blocked',
  TOOL_MISSING: 'tool-missing',
  NETWORK: 'network',
  UNAVAILABLE: 'unavailable',
  INTERNAL_ERROR: 'internal-error',
});

const NOT_RUN_REASONS = new Set(Object.values(NOT_RUN_REASON));
const STATUSES = new Set(Object.values(STATUS));
const GROUP_LETTERS = new Set(['S', 'R', 'M']);

/** Thrown for a malformed registry (a harness error, exit code 2 at the CLI). */
export class RegistryError extends Error {
  /** @param {string} message */
  constructor(message) {
    super(message);
    this.name = 'RegistryError';
  }
}

/** Thrown for an unknown id or group in `--only` / `--skip` (a usage error, exit code 2). */
export class SelectionError extends Error {
  /** @param {string} message */
  constructor(message) {
    super(message);
    this.name = 'SelectionError';
  }
}

/**
 * @typedef {object} OutcomeExtras
 * @property {string[]} [notes]
 * @property {string[]} [review]
 * @property {string|null} [fix]
 * @property {Record<string, unknown>} [evidence]
 * @property {string|null} [command]
 * @property {string|null} [log]
 */

/**
 * @param {Status} status
 * @param {NotRunReason|null} notRunReason
 * @param {string} detail
 * @param {OutcomeExtras} [extras]
 * @returns {CheckOutcome}
 */
function outcome(status, notRunReason, detail, extras = {}) {
  return {
    status,
    notRunReason,
    detail,
    notes: extras.notes ?? [],
    review: extras.review ?? [],
    fix: extras.fix ?? null,
    evidence: extras.evidence ?? {},
    command: extras.command ?? null,
    log: extras.log ?? null,
  };
}

/**
 * @param {string} detail
 * @param {OutcomeExtras} [extras]
 * @returns {CheckOutcome}
 */
export function pass(detail, extras) {
  return outcome(STATUS.PASS, null, detail, extras);
}

/**
 * @param {string} detail
 * @param {OutcomeExtras} [extras]
 * @returns {CheckOutcome}
 */
export function fail(detail, extras) {
  return outcome(STATUS.FAIL, null, detail, extras);
}

/**
 * @param {NotRunReason} reason
 * @param {string} detail
 * @param {OutcomeExtras} [extras]
 * @returns {CheckOutcome}
 */
export function notRun(reason, detail, extras) {
  return outcome(STATUS.NOT_RUN, reason, detail, extras);
}

/**
 * Facts gathered, the agent decides. Evidence checks only.
 *
 * @param {string} detail
 * @param {string[]} questions Open questions for the agent.
 * @param {OutcomeExtras} [extras]
 * @returns {CheckOutcome}
 */
export function review(detail, questions, extras) {
  return outcome(STATUS.REVIEW, null, detail, { ...extras, review: questions });
}

/**
 * @param {CheckResult[]} results
 * @returns {{pass: number, fail: number, notRun: number, review: number,
 *   failed: string[], notRunIds: string[], reviewIds: string[]}}
 */
export function summarize(results) {
  const ids = (/** @type {Status} */ status) =>
    results.filter((r) => r.status === status).map((r) => r.id);
  const failed = ids(STATUS.FAIL);
  const notRunIds = ids(STATUS.NOT_RUN);
  const reviewIds = ids(STATUS.REVIEW);
  return {
    pass: results.filter((r) => r.status === STATUS.PASS).length,
    fail: failed.length,
    notRun: notRunIds.length,
    review: reviewIds.length,
    failed,
    notRunIds,
    reviewIds,
  };
}

/**
 * 0: no FAIL and no NOT_RUN (REVIEW never matters). 1: at least one FAIL.
 * 3: no FAIL but at least one NOT_RUN. Code 2 (usage or harness error) is
 * produced by the entry point, never by results.
 *
 * @param {CheckResult[]} results
 * @returns {0|1|3}
 */
export function exitCodeFor(results) {
  if (results.some((r) => r.status === STATUS.FAIL)) return 1;
  if (results.some((r) => r.status === STATUS.NOT_RUN)) return 3;
  return 0;
}

/**
 * Asserts the registry is well-formed: unique ids and every `requires` names
 * a check earlier in the list.
 *
 * @param {CheckDescriptor[]} checks
 */
export function assertRegistry(checks) {
  /** @type {Set<string>} */
  const seen = new Set();
  for (const check of checks) {
    if (seen.has(check.id)) {
      throw new RegistryError(`Duplicate check id "${check.id}".`);
    }
    if (check.requires !== undefined && !seen.has(check.requires)) {
      const known = checks.some((c) => c.id === check.requires);
      throw new RegistryError(
        known
          ? `Check "${check.id}" requires "${check.requires}", which is listed after it.`
          : `Check "${check.id}" requires unknown check "${check.requires}".`,
      );
    }
    seen.add(check.id);
  }
}

/**
 * Expands `--only` / `--skip` tokens to check ids. A token is a group letter
 * (`S`, `R`, `M`), a step (`R2`, `M3`) or a full id (`M2.version`).
 *
 * @param {CheckDescriptor[]} checks
 * @param {string[]} tokens
 * @returns {Set<string>}
 */
export function expandSelection(checks, tokens) {
  /** @type {Set<string>} */
  const ids = new Set();
  for (const raw of tokens) {
    const token = raw.trim();
    if (token === '') continue;
    const matched = checks.filter((c) =>
      GROUP_LETTERS.has(token)
        ? c.id.startsWith(token) && /^\d/.test(c.id.slice(1))
        : c.id === token || c.step === token,
    );
    if (matched.length === 0) {
      throw new SelectionError(`Unknown check id or group "${token}".`);
    }
    for (const c of matched) ids.add(c.id);
  }
  return ids;
}

/**
 * Builds the full result record from a descriptor and a finished outcome.
 *
 * @param {CheckDescriptor} check
 * @param {CheckOutcome} out
 * @param {number} durationMs
 * @returns {CheckResult}
 */
function toResult(check, out, durationMs) {
  return {
    id: check.id,
    step: check.step,
    title: check.title,
    kind: check.kind,
    status: out.status,
    notRunReason: out.notRunReason,
    detail: out.detail,
    notes: [...out.notes],
    review: [...out.review],
    fix: out.fix,
    evidence: out.evidence,
    command: out.command,
    log: out.log,
    durationMs,
  };
}

/**
 * Returns a description of the invariant a check outcome breaks, or null.
 *
 * @param {CheckDescriptor} check
 * @param {unknown} out
 * @returns {string|null}
 */
function invariantViolation(check, out) {
  if (typeof out !== 'object' || out === null) {
    return 'check returned no outcome object';
  }
  const o = /** @type {Partial<CheckOutcome>} */ (out);
  if (typeof o.status !== 'string' || !STATUSES.has(o.status)) {
    return `check returned unknown status ${JSON.stringify(o.status)}`;
  }
  if (check.kind === 'mechanical' && o.status === STATUS.REVIEW) {
    return 'mechanical check returned REVIEW';
  }
  if (check.kind === 'evidence' && o.status === STATUS.FAIL) {
    return 'evidence check returned FAIL';
  }
  if (o.status === STATUS.NOT_RUN) {
    if (typeof o.notRunReason !== 'string' || !NOT_RUN_REASONS.has(o.notRunReason)) {
      return `NOT_RUN without a valid reason (${JSON.stringify(o.notRunReason)})`;
    }
  } else if (o.notRunReason !== null && o.notRunReason !== undefined) {
    return 'notRunReason set on a result that is not NOT_RUN';
  }
  return null;
}

/**
 * Fills defaults on an outcome that passed the invariant check, so every
 * result carries all documented fields even if a check omitted some.
 *
 * @param {CheckOutcome} out
 * @returns {CheckOutcome}
 */
function normalize(out) {
  return outcome(out.status, out.notRunReason ?? null, String(out.detail ?? ''), {
    notes: out.notes,
    review: out.review,
    fix: out.fix,
    evidence: out.evidence,
    command: out.command,
    log: out.log,
  });
}

/**
 * Resolves the `needs` of one check. Returns a NOT_RUN outcome when a need is
 * unmet, otherwise the notes to attach to the result.
 *
 * @param {CheckDescriptor} check
 * @param {RunContext} ctx
 * @param {() => Promise<boolean>} npmAvailable
 * @returns {Promise<{blocked: CheckOutcome|null, notes: string[]}>}
 */
async function resolveNeeds(check, ctx, npmAvailable) {
  const needs = check.needs ?? [];
  /** @type {string[]} */
  const notes = [];
  const baseRef = ctx.baseRef ?? 'origin/main';
  const fetchFailed = ctx.fetch?.status === 'failed';

  if (needs.includes('npm') && !(await npmAvailable())) {
    return {
      blocked: notRun(NOT_RUN_REASON.TOOL_MISSING, 'npm could not be resolved or spawned'),
      notes,
    };
  }
  if (needs.includes('git') && ctx.gitAvailable === false) {
    return {
      blocked: notRun(NOT_RUN_REASON.TOOL_MISSING, 'git could not be resolved or spawned'),
      notes,
    };
  }
  if (needs.includes('fresh-base')) {
    if (fetchFailed) {
      const why = ctx.fetch?.detail ? `: ${ctx.fetch.detail}` : '';
      return {
        blocked: notRun(
          NOT_RUN_REASON.NETWORK,
          `git fetch origin failed, ${baseRef} cannot be refreshed${why}`,
        ),
        notes,
      };
    }
    if (ctx.noFetch) notes.push(`${baseRef} not refreshed (--no-fetch)`);
  }
  if ((needs.includes('fresh-base') || needs.includes('base')) && ctx.baseResolved === false) {
    return {
      blocked: notRun(NOT_RUN_REASON.UNAVAILABLE, `${baseRef} does not resolve to a commit`),
      notes,
    };
  }
  if (needs.includes('base') && !needs.includes('fresh-base') && fetchFailed) {
    notes.push(`fetch failed; ${baseRef} may be stale`);
  }
  return { blocked: null, notes };
}

/**
 * @typedef {object} RunChecksOptions
 * @property {CheckDescriptor[]} checks The registry, in table order.
 * @property {ExecLike} exec Injected exec object; the runner only calls `resolveNpm`.
 * @property {RunContext} ctx Run context passed to every check.
 * @property {string[]} [only] Ids or groups to run; default is every check of the mode.
 * @property {string[]} [skip] Ids or groups to report as NOT_RUN `skipped`.
 * @property {() => number} [clock] Millisecond clock, injectable for tests.
 */

/**
 * Runs the selected checks in registry order and returns one result per
 * selected check. Unselected checks are omitted from the output.
 *
 * @param {RunChecksOptions} options
 * @returns {Promise<CheckResult[]>}
 */
export async function runChecks(options) {
  const { checks, exec, ctx } = options;
  const clock = options.clock ?? (() => performance.now());
  assertRegistry(checks);

  const only = expandSelection(checks, options.only ?? []);
  const skip = expandSelection(checks, options.skip ?? []);
  const mode = ctx.mode ?? null;

  const selected = checks.filter(
    (c) =>
      (mode === null || c.modes.includes(mode)) &&
      (only.size === 0 || only.has(c.id)),
  );
  const selectedIds = new Set(selected.map((c) => c.id));

  /** @type {boolean|null} */
  let npmOk = null;
  const npmAvailable = async () => {
    if (npmOk === null) {
      try {
        npmOk = (await exec.resolveNpm?.()) != null;
      } catch {
        npmOk = false;
      }
    }
    return npmOk;
  };

  /** @type {Map<string, CheckResult>} */
  const byId = new Map();
  /** @type {CheckResult[]} */
  const results = [];

  for (const check of selected) {
    const started = clock();
    /** @type {string[]} */
    const notes = [];
    /** @type {CheckOutcome|null} */
    let finished = null;

    if (skip.has(check.id)) {
      finished = notRun(NOT_RUN_REASON.SKIPPED, 'skipped on request (--skip)');
    }

    if (finished === null && check.requires !== undefined) {
      const req = check.requires;
      const prereq = byId.get(req);
      if (!selectedIds.has(req)) {
        notes.push(`${req} not run in this invocation; its output may be stale`);
      } else if (prereq !== undefined) {
        if (prereq.status === STATUS.NOT_RUN && prereq.notRunReason === NOT_RUN_REASON.SKIPPED) {
          notes.push(`${req} skipped on request; its prerequisite state is assumed`);
        } else if (prereq.status === STATUS.FAIL || prereq.status === STATUS.NOT_RUN) {
          finished = notRun(
            NOT_RUN_REASON.BLOCKED,
            `blocked by ${req} (${prereq.status === STATUS.FAIL ? 'FAIL' : 'NOT RUN'})`,
          );
        }
      }
    }

    if (finished === null) {
      const needs = await resolveNeeds(check, ctx, npmAvailable);
      notes.push(...needs.notes);
      finished = needs.blocked;
    }

    if (finished === null) {
      try {
        const raw = await check.run(ctx);
        const violation = invariantViolation(check, raw);
        finished =
          violation === null
            ? normalize(raw)
            : notRun(NOT_RUN_REASON.INTERNAL_ERROR, `internal error: ${violation}`, {
                evidence: { error: violation, returned: raw },
              });
      } catch (err) {
        const error = err instanceof Error ? err : new Error(String(err));
        finished = notRun(NOT_RUN_REASON.INTERNAL_ERROR, `internal error: ${error.message}`, {
          evidence: { error: error.stack ?? error.message },
        });
      }
    }

    finished.notes = [...notes, ...finished.notes];
    const result = toResult(check, finished, Math.max(0, Math.round(clock() - started)));
    byId.set(check.id, result);
    results.push(result);
  }

  return results;
}
