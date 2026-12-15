/**
 * Release-mode checks R1 to R5 of the release-check tool: the steps that run
 * on `main` before a version is published.
 *
 * R2 is split into sub-checks so every result is either purely mechanical
 * (R2.version, R2.finalized) or purely evidence (R2.bump). Whether the bump
 * matches the change is a judgement that stays with the skill.
 *
 * Checks only report. A suggested `fix` is text and is never applied here.
 */

import { readFileSync } from 'node:fs';
import path from 'node:path';

import { classifyFailure } from '../../exec.js';
import { assertRef, parseStatusZ } from '../../git.js';
import { bumpKind, compareSemver, parseSemver, readTopEntry } from '../changelog.js';
import { collectChanges } from '../changes.js';
import { TIMEOUTS } from '../context.js';
import { fail, notRun, pass, review } from '../runner.js';
import { abnormal, failureDetail, refs, runNpmStep } from './shared.js';

/** @typedef {import('../context.js').RunContext} RunContext */
/** @typedef {import('../runner.js').CheckDescriptor} CheckDescriptor */
/** @typedef {import('../runner.js').CheckOutcome} CheckOutcome */

/** Changelog file name, relative to the repository root. */
const CHANGELOG_FILE = 'CHANGELOG.md';

/** Entries of a dirty working tree listed in the result detail. */
const MAX_LISTED_ENTRIES = 10;

/**
 * Reads the `version` field of the working-tree `package.json`.
 *
 * @param {string} repo
 * @returns {{version: string}|{error: string}}
 */
function readPackageVersion(repo) {
  let parsed;
  try {
    parsed = JSON.parse(readFileSync(path.join(repo, 'package.json'), 'utf8'));
  } catch (err) {
    return { error: `package.json could not be read: ${err instanceof Error ? err.message : String(err)}` };
  }
  const version = parsed !== null && typeof parsed === 'object' ? parsed.version : undefined;
  if (typeof version !== 'string' || version === '') return { error: 'package.json has no `version` field' };
  return { version };
}

/**
 * Reads the top entry of the working-tree changelog.
 *
 * @param {string} repo
 * @returns {{entry: import('../changelog.js').TopEntry}|{error: string}}
 */
export function readChangelogTop(repo) {
  const read = readTopEntry(path.join(repo, CHANGELOG_FILE));
  if (read.status === 'ok') return { entry: read.entry };
  if (read.status === 'no-heading') return { error: `${CHANGELOG_FILE} has no version heading` };
  return { error: `${CHANGELOG_FILE} could not be read: ${read.error}` };
}

/**
 * The latest release tag: the highest semantic-version tag merged into HEAD,
 * or `null` when none parses. Not `git describe`, which picks the nearest tag
 * by topology and can be misled by a hand-made or non-semver tag.
 *
 * @param {Pick<RunContext, 'git'>} ctx
 * @returns {Promise<string|null>}
 */
export async function latestTag(ctx) {
  const tags = await ctx.git.tags({ merged: 'HEAD' });
  /** @type {string|null} */
  let best = null;
  for (const tag of tags) {
    if (parseSemver(tag) === null) continue;
    if (best === null || (compareSemver(tag, best) ?? 0) > 0) best = tag;
  }
  return best;
}

/** @type {CheckDescriptor} */
const R1 = {
  id: 'R1',
  step: 'R1',
  title: 'Branch state',
  kind: 'mechanical',
  modes: ['release'],
  needs: ['git', 'fresh-base'],
  async run(ctx) {
    const { behind, ahead } = await ctx.git.aheadBehind(ctx.baseRef);
    const evidence = { behind, ahead, baseline: ctx.baseRef };
    const command = `git rev-list --left-right --count ${ctx.baseRef}...HEAD`;
    if (behind === 0 && ahead === 0) {
      return pass(`HEAD is level with ${ctx.baseRef}`, { evidence, command });
    }
    const parts = [];
    if (behind > 0) parts.push(`${behind} behind`);
    if (ahead > 0) parts.push(`${ahead} ahead of`);
    return fail(`HEAD is ${parts.join(' and ')} ${ctx.baseRef}`, {
      evidence,
      command,
      fix:
        behind > 0
          ? `Update the branch from ${ctx.baseRef} (git pull) and rerun.`
          : `Push or discard the local commits so HEAD matches ${ctx.baseRef}, then rerun.`,
    });
  },
};

/** @type {CheckDescriptor} */
const R2_VERSION = {
  id: 'R2.version',
  step: 'R2',
  title: 'Changelog version ahead',
  kind: 'mechanical',
  modes: ['release'],
  async run(ctx) {
    const changelog = readChangelogTop(ctx.repo);
    if ('error' in changelog) return fail(changelog.error);
    const pkg = readPackageVersion(ctx.repo);
    if ('error' in pkg) return fail(pkg.error);

    const changelogVersion = changelog.entry.version;
    const evidence = { changelogVersion, packageVersion: pkg.version };
    const cmp = compareSemver(changelogVersion, pkg.version);
    if (cmp === null) {
      const bad = parseSemver(changelogVersion) === null ? `changelog version "${changelogVersion}"` : `package.json version "${pkg.version}"`;
      return fail(`${bad} is not a valid semantic version`, { evidence });
    }
    if (cmp > 0) {
      return pass(`changelog ${changelogVersion} is ahead of package.json ${pkg.version}`, { evidence });
    }
    return fail(`changelog ${changelogVersion} is not ahead of package.json ${pkg.version}`, {
      evidence,
      fix: `Raise the top changelog heading above ${pkg.version}, or correct the package.json version if it is the one that is wrong.`,
    });
  },
};

/** @type {CheckDescriptor} */
const R2_FINALIZED = {
  id: 'R2.finalized',
  step: 'R2',
  title: 'Changelog entry finalized',
  kind: 'mechanical',
  modes: ['release'],
  async run(ctx) {
    const changelog = readChangelogTop(ctx.repo);
    if ('error' in changelog) return fail(changelog.error);
    const { entry } = changelog;
    const evidence = { version: entry.version, wip: entry.wip, summary: entry.summary };
    if (entry.wip) {
      return fail(`the top changelog entry ${entry.version} still carries the WIP marker`, {
        evidence,
        fix: 'Have the entry finalized (remove the `**WIP; UNRELEASED**` marker) before releasing.',
      });
    }
    const notes = entry.summary ? [] : [`the top changelog entry ${entry.version} has no summary paragraph`];
    return pass(`the top changelog entry ${entry.version} carries no WIP marker`, { evidence, notes });
  },
};

/** @type {CheckDescriptor} */
const R2_BUMP = {
  id: 'R2.bump',
  step: 'R2',
  title: 'Bump matches change',
  kind: 'evidence',
  modes: ['release'],
  needs: ['git'],
  async run(ctx) {
    const tag = await latestTag(ctx);
    if (tag === null) return notRun('unavailable', 'no release tag is reachable from HEAD, so there is no change set to compare');

    const changelog = readChangelogTop(ctx.repo);
    const pkg = readPackageVersion(ctx.repo);
    const changelogVersion = 'entry' in changelog ? changelog.entry.version : null;
    const packageVersion = 'version' in pkg ? pkg.version : null;
    const bump = changelogVersion !== null && packageVersion !== null ? bumpKind(packageVersion, changelogVersion) : null;

    const logOutput = await ctx.git.git(['log', '--oneline', `${assertRef(tag)}..HEAD`, '--']);
    /** @type {string[]} */
    const commits = String(logOutput.stdout)
      .split('\n')
      .filter((line) => line !== '');
    const changes = await collectChanges(ctx, tag);

    const notes = [];
    if ('error' in changelog) notes.push(changelog.error);
    if ('error' in pkg) notes.push(pkg.error);
    return review(
      `${bump ?? 'unknown'} bump (${packageVersion ?? '?'} to ${changelogVersion ?? '?'}); ${commits.length} commits and ${changes.files.length} changed files since ${tag}`,
      ['Does the bump kind match the changes, in particular any change to the public surface?'],
      {
        notes,
        command: `git log --oneline ${tag}..HEAD`,
        evidence: {
          latestTag: tag,
          bump,
          changelogVersion,
          packageVersion,
          commits,
          groups: changes.groups,
          packageJsonChanges: changes.packageJsonChanges,
        },
      },
    );
  },
};

/**
 * The tag-gap rule shared by R3 and M2.tag: neither `X.Y.Z` nor `vX.Y.Z` may
 * exist for the version of the top changelog entry.
 *
 * @param {RunContext} ctx
 * @returns {Promise<CheckOutcome>}
 */
export async function tagGapOutcome(ctx) {
  const changelog = readChangelogTop(ctx.repo);
  if ('error' in changelog) return notRun('unavailable', `no changelog version to look up: ${changelog.error}`);
  const version = changelog.entry.version.replace(/^v/, '');
  const tags = await ctx.git.tags();
  const existing = [version, `v${version}`].filter((t) => tags.includes(t));
  const command = 'git tag --list';
  if (existing.length > 0) {
    return fail(`tag ${existing.join(' and ')} already exists for the changelog version ${version}`, {
      command,
      evidence: { version, existing },
      fix: 'Raise the changelog and package.json version above the existing tag, or confirm the version was never published and remove the stale tag yourself.',
    });
  }
  return pass(`no tag exists for ${version} (checked ${version} and v${version})`, { command, evidence: { version, existing } });
}

/** @type {CheckDescriptor} */
const R3 = {
  id: 'R3',
  step: 'R3',
  title: 'Git tag gap',
  kind: 'mechanical',
  modes: ['release'],
  needs: ['git'],
  run: tagGapOutcome,
};

/** @type {CheckDescriptor} */
const R4 = {
  id: 'R4',
  step: 'R4',
  title: 'Publish access',
  kind: 'mechanical',
  modes: ['release'],
  needs: ['npm'],
  async run(ctx) {
    const step = await runNpmStep(ctx, ['whoami'], TIMEOUTS.git);
    const odd = abnormal(step);
    if (odd !== null) return odd;
    const account = step.stdout.trim();
    if (step.exitCode === 0 && account !== '') {
      return pass(`logged in to npm as ${account}`, { ...refs(step), evidence: { account } });
    }
    const kind = step.exitCode === 0 ? null : classifyFailure(step.stdout, step.stderr);
    if (kind === 'network') {
      return notRun('network', 'npm whoami could not reach the registry', refs(step));
    }
    if (kind === 'auth') {
      return fail('action needed: npm is not logged in (E401/ENEEDAUTH)', { ...refs(step), fix: 'npm login' });
    }
    return fail(step.exitCode === 0 ? 'npm whoami printed no account name' : failureDetail(step), refs(step));
  },
};

/** @type {CheckDescriptor} */
const R5 = {
  id: 'R5',
  step: 'R5',
  title: 'Git working tree',
  kind: 'mechanical',
  modes: ['release'],
  requires: 'S3',
  needs: ['git'],
  async run(ctx) {
    const { stdout } = await ctx.git.git(['status', '--porcelain=v1', '-z', '--untracked-files=normal']);
    const entries = parseStatusZ(stdout);
    const command = 'git status --porcelain=v1 -z --untracked-files=normal';
    if (entries.length === 0) return pass('the working tree is clean', { command, evidence: { entries: [] } });
    const listed = entries.slice(0, MAX_LISTED_ENTRIES).map((e) => `${e.status.trim() === '' ? e.status : e.status.trim()} ${e.path}`);
    const more = entries.length > MAX_LISTED_ENTRIES ? `, and ${entries.length - MAX_LISTED_ENTRIES} more` : '';
    return fail(`the working tree has uncommitted changes: ${listed.join('; ')}${more}`, {
      command,
      evidence: { entries },
      fix: 'Commit, stash or remove the changes (the build must not leave tracked or untracked files behind), then rerun.',
    });
  },
};

/** The release checks in table order. */
export const releaseChecks = Object.freeze([R1, R2_VERSION, R2_FINALIZED, R2_BUMP, R3, R4, R5]);
