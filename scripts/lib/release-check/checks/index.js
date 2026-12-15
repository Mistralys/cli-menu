/**
 * The ordered registry of every release-check check.
 *
 * The order is the execution order and the order of the check inventory in the
 * plan: a check's `requires` prerequisite always precedes it, so the runner
 * needs no graph resolution. `assertRegistry()` enforces that on startup.
 */

import { preMergeChecks } from './pre-merge.js';
import { releaseChecks } from './release.js';
import { sharedChecks } from './shared.js';

/** @typedef {import('../runner.js').CheckDescriptor} CheckDescriptor */

/** @type {readonly CheckDescriptor[]} */
export const CHECKS = Object.freeze([...sharedChecks, ...releaseChecks, ...preMergeChecks]);
