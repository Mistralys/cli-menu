/**
 * Pre-merge checks of the release-check tool: M1, M2.*, M3.* and M4. They run on a feature branch and judge whether it is ready to merge
 * into `main`.
 *
 * The evidence checks M2.entry, M3.sigint, M3.tests and M3.docs only project
 * the shared change fact set from `collectChanges()`; they run no `git diff` of
 * their own. Which changes need a changelog entry, which modules are
 * interactive, and which manifest document a change requires stays with the
 * skill.
 *
 * Checks only report. A suggested `fix` is text and is never applied here.
 */

import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';

import { GitError } from '../../git.js';
import { classifyPreMergeHeading, compareSemver } from '../changelog.js';
import { collectChanges, findProcessExitCalls } from '../changes.js';
import { fail, notRun, pass, review } from '../runner.js';
import { latestTag, readChangelogTop, tagGapOutcome } from './release.js';

/** @typedef {import('../context.js').RunContext} RunContext */
/** @typedef {import('../runner.js').CheckDescriptor} CheckDescriptor */
/** @typedef {import('../runner.js').CheckOutcome} CheckOutcome */

/** First git version with `git merge-tree --write-tree`. */
const MERGE_TREE_MIN = { major: 2, minor: 38 };

/** The skill file whose uncommitted state M4 reports. */
const SKILL_FILE = '.claude/skills/release-check/SKILL.md';

/** Entries of a list shown inline in a note. */
const MAX_LISTED = 10;

const IMAGE_OR_LOG = /\.(?:log|png|jpe?g|gif|bmp|webp|svg|ico)$/i;

/**
 * @param {string[]} items
 * @returns {string} The first items joined, with a count of the rest.
 */
function listInline(items) {
  const shown = items.slice(0, MAX_LISTED).join(', ');
  return items.length > MAX_LISTED ? `${shown}, and ${items.length - MAX_LISTED} more` : shown;
}

/** @type {CheckDescriptor} */
const M1 = {
  id: 'M1',
  step: 'M1',
  title: 'Merge-readiness',
  kind: 'mechanical',
  modes: ['pre-merge'],
  needs: ['git', 'fresh-base'],
  async run(ctx) {
    const baseline = ctx.baseRef;
    const countCommand = `git rev-list --left-right --count ${baseline}...HEAD`;
    const mergeCommand = `git merge-tree --write-tree --name-only ${baseline} HEAD`;

    const version = await ctx.git.version();
    if (version.major < MERGE_TREE_MIN.major || (version.major === MERGE_TREE_MIN.major && version.minor < MERGE_TREE_MIN.minor)) {
      return notRun('unavailable', `git ${version.major}.${version.minor} is older than 2.38, which \`git merge-tree --write-tree\` needs`, {
        command: mergeCommand,
        evidence: { baseline, gitVersion: version.raw },
      });
    }

    const { behind, ahead } = await ctx.git.aheadBehind(baseline);
    const notes = [];
    if (behind > 0) notes.push(`${baseline} is ${behind} commits ahead of this branch; integrate upstream before the merge`);
    if (ahead === 0) notes.push(`the branch is 0 commits ahead of ${baseline}: there is nothing to merge`);

    /** @type {{clean: boolean, files: string[]}} */
    let merge;
    try {
      merge = await ctx.git.mergeTreeConflicts(baseline);
    } catch (err) {
      const exitCode = err instanceof GitError ? err.exitCode : null;
      const why = err instanceof Error ? err.message : String(err);
      return notRun('unavailable', `git merge-tree failed${exitCode === null ? '' : ` with exit code ${exitCode}`} (not a conflict report): ${why}`, {
        notes,
        command: mergeCommand,
        evidence: { baseline, behind, ahead },
      });
    }

    const evidence = { baseline, behind, ahead, conflicts: merge.files };
    if (!merge.clean) {
      return fail(`merging into ${baseline} conflicts in ${merge.files.length} files: ${listInline(merge.files)}`, {
        notes,
        command: mergeCommand,
        evidence,
        fix: `Merge or rebase ${baseline} into the branch and resolve the conflicts.`,
      });
    }
    return pass(`the branch merges cleanly into ${baseline} (${behind} behind, ${ahead} ahead)`, {
      notes,
      command: `${countCommand}; ${mergeCommand}`,
      evidence,
    });
  },
};

/** @type {CheckDescriptor} */
const M2_HEADING = {
  id: 'M2.heading',
  step: 'M2',
  title: 'Changelog heading',
  kind: 'mechanical',
  modes: ['pre-merge'],
  needs: ['git', 'base'],
  async run(ctx) {
    const changelog = readChangelogTop(ctx.repo);
    if ('error' in changelog) return fail(changelog.error);
    const { entry } = changelog;

    const tag = await latestTag(ctx);
    // With no release tag at all, every version is ahead.
    const cmp = tag === null ? 1 : compareSemver(entry.version, tag);
    const ahead = cmp !== null && cmp > 0;
    const row = classifyPreMergeHeading({ wip: entry.wip, summary: entry.summary, ahead });
    const evidence = { version: entry.version, latestTag: tag, wip: entry.wip, summary: entry.summary, row };

    switch (row) {
      case 'wip-ahead':
        return pass(`${entry.version} is marked work in progress and is ahead of ${tag ?? 'the first release'}`, { evidence });
      case 'finalized-ahead':
        return pass(`${entry.version} is finalized and ahead of ${tag ?? 'the first release'}`, {
          evidence,
          notes: ['finalized ahead of release: the changelog curator finalized the entry before the release'],
        });
      case 'unfinalized':
        return fail(`${entry.version} is neither marked as work in progress nor finalized (no summary paragraph)`, {
          evidence,
          fix: 'Re-add the `**WIP; UNRELEASED**` marker, or run the changelog curator to finalize the entry.',
        });
      default:
        return fail(
          cmp === null
            ? `changelog version "${entry.version}" or tag "${tag}" is not a valid semantic version`
            : `${entry.version} is not strictly ahead of the latest tag ${tag}`,
          { evidence, fix: `Raise the top changelog heading above ${tag ?? 'the latest tag'}.` },
        );
    }
  },
};

/**
 * @typedef {object} VersionFields
 * @property {string|null} packageVersion `package.json` `version`.
 * @property {string|null} lockVersion `package-lock.json` `version`.
 * @property {string|null} lockRootVersion `package-lock.json` `packages[""].version`.
 */

/** Display names of the version fields, in the order of `VersionFields`. */
const VERSION_FIELD_LABELS = /** @type {const} */ ({
  packageVersion: 'package.json version',
  lockVersion: 'package-lock.json version',
  lockRootVersion: 'package-lock.json packages[""].version',
});

/**
 * Extracts the version fields from the texts of both manifests. A missing
 * file gives `null` fields; text that is not valid JSON is an error.
 *
 * @param {string|null} packageText
 * @param {string|null} lockText
 * @param {string} where Label of the source, for error messages.
 * @returns {{fields: VersionFields}|{error: string}}
 */
function versionFields(packageText, lockText, where) {
  /**
   * @param {string|null} text
   * @param {string} file
   * @returns {{value: any}|{error: string}}
   */
  const parse = (text, file) => {
    if (text === null) return { value: null };
    try {
      return { value: JSON.parse(text) };
    } catch {
      return { error: `${file} ${where} is not valid JSON` };
    }
  };
  const pkg = parse(packageText, 'package.json');
  if ('error' in pkg) return pkg;
  const lock = parse(lockText, 'package-lock.json');
  if ('error' in lock) return lock;
  /** @param {unknown} v */
  const str = (v) => (typeof v === 'string' ? v : null);
  return {
    fields: {
      packageVersion: str(pkg.value?.version),
      lockVersion: str(lock.value?.version),
      lockRootVersion: str(lock.value?.packages?.['']?.version),
    },
  };
}

/**
 * @param {string} repo
 * @param {string} file
 * @returns {string|null} File content, `null` when it does not exist.
 */
function readIfPresent(repo, file) {
  try {
    return readFileSync(path.join(repo, file), 'utf8');
  } catch (err) {
    if (/** @type {NodeJS.ErrnoException} */ (err).code === 'ENOENT') return null;
    throw err;
  }
}

/** @type {CheckDescriptor} */
const M2_VERSION = {
  id: 'M2.version',
  step: 'M2',
  title: 'Version fields untouched',
  kind: 'mechanical',
  modes: ['pre-merge'],
  needs: ['git', 'base'],
  async run(ctx) {
    const base = ctx.baseRef;
    const [basePackage, baseLock, headPackage, headLock] = await Promise.all([
      ctx.git.showFile(base, 'package.json'),
      ctx.git.showFile(base, 'package-lock.json'),
      ctx.git.showFile('HEAD', 'package.json'),
      ctx.git.showFile('HEAD', 'package-lock.json'),
    ]);
    const atBase = versionFields(basePackage, baseLock, `at ${base}`);
    const atHead = versionFields(headPackage, headLock, 'at HEAD');
    const inTree = versionFields(readIfPresent(ctx.repo, 'package.json'), readIfPresent(ctx.repo, 'package-lock.json'), 'in the working tree');
    for (const read of [atBase, atHead, inTree]) {
      if ('error' in read) return fail(read.error);
    }
    const [b, h, w] = [atBase, atHead, inTree].map((r) => /** @type {{fields: VersionFields}} */ (r).fields);

    const keys = /** @type {(keyof VersionFields)[]} */ (Object.keys(VERSION_FIELD_LABELS));
    const committed = keys.filter((k) => h[k] !== b[k]);
    const workingOnly = keys.filter((k) => h[k] === b[k] && w[k] !== b[k]);
    const evidence = { baseline: base, base: b, head: h, workingTree: w, committed, workingTreeOnly: workingOnly };
    const describe = (/** @type {(keyof VersionFields)[]} */ list) =>
      list.map((k) => `${VERSION_FIELD_LABELS[k]} (${b[k] ?? 'absent'} to ${h[k] === b[k] ? w[k] : h[k] ?? 'absent'})`).join(', ');
    const fix = `Restore the released version in both package.json and package-lock.json (the top-level \`version\` and \`packages[""].version\`); \`npm version\` bumps them at release time, not the branch.`;

    if (committed.length > 0) {
      const fixedInTree = keys.every((k) => w[k] === b[k]);
      return fail(
        fixedInTree
          ? `committed version bump (${describe(committed)}) is fixed in the working tree, needs a commit`
          : `the branch commits a version bump: ${describe(committed)}`,
        { evidence, fix },
      );
    }
    if (workingOnly.length > 0) {
      return fail(`the working tree bumps the version (uncommitted): ${describe(workingOnly)}`, { evidence, fix });
    }
    return pass(`the version fields match ${base}`, { evidence });
  },
};

/** @type {CheckDescriptor} */
const M2_TAG = {
  id: 'M2.tag',
  step: 'M2',
  title: 'No tag for entry version',
  kind: 'mechanical',
  modes: ['pre-merge'],
  needs: ['git'],
  run: tagGapOutcome,
};

/** `package.json` fields whose change makes a changelog entry necessary. */
const ENTRY_FIELDS = new Set(['exports', 'dependencies']);

/** @type {CheckDescriptor} */
const M2_ENTRY = {
  id: 'M2.entry',
  step: 'M2',
  title: 'Entry covers the change',
  kind: 'evidence',
  modes: ['pre-merge'],
  needs: ['git', 'base'],
  async run(ctx) {
    const changes = await collectChanges(ctx, ctx.baseRef);
    const changelog = readChangelogTop(ctx.repo);
    const fieldChanges = changes.packageJsonChanges.filter((c) => ENTRY_FIELDS.has(c.field));
    const evidence = {
      baseline: ctx.baseRef,
      srcFiles: changes.groups.src,
      packageJsonChanges: changes.packageJsonChanges,
      changelogInDiff: changes.groups.changelog.length > 0,
      entryVersion: 'entry' in changelog ? changelog.entry.version : null,
      entryChangeLines: 'entry' in changelog ? changelog.entry.changeLines : [],
    };
    const notes = 'error' in changelog ? [changelog.error] : [];
    if (changes.groups.src.length === 0 && fieldChanges.length === 0) {
      return pass('no `src/` file and no `exports` or `dependencies` field changed, so no entry is required', { evidence, notes });
    }
    return review(
      `${changes.groups.src.length} \`src/\` files and ${fieldChanges.length} \`exports\`/\`dependencies\` fields changed; CHANGELOG.md ${evidence.changelogInDiff ? 'is' : 'is not'} in the diff`,
      ['Does the top changelog entry describe every shipped-behaviour change of the branch?', 'Is any change breaking (public API, types, exports or CLI-facing behaviour)? If so, flag it for review.'],
      { evidence, notes },
    );
  },
};

/** @type {CheckDescriptor} */
const M3_DEPS = {
  id: 'M3.deps',
  step: 'M3',
  title: 'Zero production dependencies',
  kind: 'mechanical',
  modes: ['pre-merge'],
  async run(ctx) {
    const text = readIfPresent(ctx.repo, 'package.json');
    if (text === null) return fail('package.json does not exist');
    /** @type {any} */
    let manifest;
    try {
      manifest = JSON.parse(text);
    } catch {
      return fail('package.json is not valid JSON');
    }
    const deps = manifest?.dependencies;
    const names = deps !== null && typeof deps === 'object' ? Object.keys(deps) : [];
    if (names.length > 0) {
      return fail(`package.json lists ${names.length} production dependencies: ${listInline(names)}`, {
        evidence: { dependencies: names },
        fix: 'Remove the production dependencies, or move build-time packages to `devDependencies` (zero-dependency invariant, constraints.md section 1).',
      });
    }
    return pass('package.json has no production dependencies', { evidence: { dependencies: [] } });
  },
};

/**
 * @param {string} dir Absolute directory.
 * @param {string} prefix Repository-relative prefix of `dir`, with a trailing slash.
 * @returns {string[]} Repository-relative `.ts` file paths below `dir`, sorted.
 */
function listTypeScriptFiles(dir, prefix) {
  /** @type {string[]} */
  const found = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.isDirectory()) found.push(...listTypeScriptFiles(path.join(dir, entry.name), `${prefix}${entry.name}/`));
    else if (entry.isFile() && entry.name.endsWith('.ts')) found.push(`${prefix}${entry.name}`);
  }
  return found.sort();
}

/** @type {CheckDescriptor} */
const M3_EXIT = {
  id: 'M3.exit',
  step: 'M3',
  title: 'No process.exit() in src',
  kind: 'mechanical',
  modes: ['pre-merge'],
  async run(ctx) {
    /** @type {string[]} */
    let files;
    try {
      files = listTypeScriptFiles(path.join(ctx.repo, 'src'), 'src/');
    } catch (err) {
      if (/** @type {NodeJS.ErrnoException} */ (err).code === 'ENOENT') return fail('the `src/` directory does not exist');
      throw err;
    }
    const hits = files.flatMap((file) => findProcessExitCalls(readFileSync(path.join(ctx.repo, file), 'utf8'), file));
    const evidence = { scanned: files.length, hits };
    if (hits.length > 0) {
      const where = hits.map((h) => `${h.file}:${h.line}`);
      return fail(`\`process.exit(\` is called in library code at ${listInline(where)}`, {
        evidence,
        fix: 'Return an exit code instead of calling `process.exit()` inside library code.',
      });
    }
    return pass('no `src/` file calls `process.exit(`', { evidence });
  },
};

/** @type {CheckDescriptor} */
const M3_SIGINT = {
  id: 'M3.sigint',
  step: 'M3',
  title: 'SIGINT cleanup evidence',
  kind: 'evidence',
  modes: ['pre-merge'],
  needs: ['git', 'base'],
  async run(ctx) {
    const changes = await collectChanges(ctx, ctx.baseRef);
    if (changes.groups.src.length === 0) return pass('no `src/` file changed', { evidence: { baseline: ctx.baseRef, lineHits: {} } });
    const files = Object.keys(changes.lineHits);
    const matched = files.filter((f) => changes.lineHits[f].length > 0);
    return review(
      `${files.length} added or modified \`src/\` files; ${matched.length} contain SIGINT-pattern lines`,
      [
        'Which of the changed `src/` files are interactive modules?',
        'Does each interactive module register the SIGINT handler, remove it and restore the terminal on every exit path, including errors?',
      ],
      { evidence: { baseline: ctx.baseRef, lineHits: changes.lineHits } },
    );
  },
};

/** @type {CheckDescriptor} */
const M3_TESTS = {
  id: 'M3.tests',
  step: 'M3',
  title: 'Source-to-test map',
  kind: 'evidence',
  modes: ['pre-merge'],
  needs: ['git', 'base'],
  async run(ctx) {
    const changes = await collectChanges(ctx, ctx.baseRef);
    const sources = Object.keys(changes.mirrorTests);
    const mirrors = new Set(sources.map((s) => changes.mirrorTests[s].path));
    const unchanged = sources.filter((s) => changes.mirrorTests[s].exists && !changes.mirrorTests[s].changed);
    const missing = sources.filter((s) => !changes.mirrorTests[s].exists);
    const otherTests = changes.groups.tests.filter((t) => !mirrors.has(t));
    const evidence = { baseline: ctx.baseRef, mirrorTests: changes.mirrorTests, unchangedMirrors: unchanged, missingMirrors: missing, otherChangedTests: otherTests };
    if (unchanged.length === 0 && missing.length === 0) {
      return pass(
        sources.length === 0 ? 'no `src/` file was added or modified' : 'every changed `src/` file has a changed mirror test',
        { evidence },
      );
    }
    return review(
      `${unchanged.length} changed \`src/\` files have an unchanged mirror test and ${missing.length} have none`,
      ['Does each source change without a changed mirror test have its behaviour covered by another test?'],
      {
        evidence,
        notes: [
          ...(unchanged.length > 0 ? [`mirror test unchanged: ${listInline(unchanged)}`] : []),
          ...(missing.length > 0 ? [`no mirror test: ${listInline(missing)}`] : []),
          ...(otherTests.length > 0 ? [`other changed test files: ${listInline(otherTests)}`] : []),
        ],
      },
    );
  },
};

/** `package.json` fields that declare dependencies. */
const DEPENDENCY_FIELDS = new Set(['dependencies', 'devDependencies', 'peerDependencies', 'optionalDependencies']);

/** @type {CheckDescriptor} */
const M3_DOCS = {
  id: 'M3.docs',
  step: 'M3',
  title: 'Manifest documents',
  kind: 'evidence',
  modes: ['pre-merge'],
  needs: ['git', 'base'],
  async run(ctx) {
    const changes = await collectChanges(ctx, ctx.baseRef);
    const statusOf = (/** @type {string} */ p) => changes.files.find((f) => f.path === p)?.status;
    const dependencyChanges = changes.packageJsonChanges.filter((c) => DEPENDENCY_FIELDS.has(c.field));
    const evidence = {
      baseline: ctx.baseRef,
      srcAdded: changes.groups.src.filter((p) => statusOf(p) === 'A'),
      srcChanged: changes.groups.src.filter((p) => statusOf(p) !== 'A'),
      dependencyChanges,
      manifestDocsChanged: changes.groups.manifestDocs,
      readmeChanged: changes.files.some((f) => f.path === 'README.md'),
    };
    if (changes.groups.src.length === 0 && dependencyChanges.length === 0) {
      return pass('no `src/` file and no dependency field changed', { evidence });
    }
    return review(
      `${changes.groups.src.length} \`src/\` files and ${dependencyChanges.length} dependency fields changed; ${changes.groups.manifestDocs.length} manifest documents changed`,
      ['Does each change require an update to a manifest document or the README per the `AGENTS.md` maintenance table, and was it made?'],
      { evidence },
    );
  },
};

/** @type {CheckDescriptor} */
const M4 = {
  id: 'M4',
  step: 'M4',
  title: 'Branch hygiene',
  kind: 'mechanical',
  modes: ['pre-merge'],
  requires: 'S3',
  needs: ['git'],
  async run(ctx) {
    /** @type {{entries: import('../../git.js').StatusEntry[]}} */
    const { entries } = await ctx.git.readWorkingTreeStatus();
    const dist = await ctx.git.trackedFiles('dist');

    /** @type {string[]} */
    const notes = [];
    if (entries.length > 0) {
      notes.push(`${entries.length} uncommitted changes, not part of the merge: ${listInline(entries.map((e) => `${e.status.trim()} ${e.path}`))}`);
    }
    if (entries.some((e) => e.path === SKILL_FILE && e.status.trim() !== '??')) {
      notes.push('the skill file itself is uncommitted: the check ran against the working-tree version of the skill, not the committed one');
    }

    /** @type {string[]} */
    let tarballs = [];
    /** @type {string[]} */
    let scratch = [];
    if (ctx.baseResolved) {
      const changes = await collectChanges(ctx, ctx.baseRef);
      const live = changes.files.filter((f) => f.status !== 'D').map((f) => f.path);
      tarballs = live.filter((p) => /\.tgz$/i.test(p));
      scratch = live.filter((p) => IMAGE_OR_LOG.test(p));
    } else {
      notes.push(`${ctx.baseRef} does not resolve, so the diff was not scanned for tarballs, logs and images`);
    }
    if (scratch.length > 0) notes.push(`log or image files in the diff: ${listInline(scratch)}`);

    const evidence = { trackedDist: dist, trackedTarballs: tarballs, uncommitted: entries, scratchFiles: scratch };
    const problems = [];
    if (dist.length > 0) problems.push(`tracked \`dist/\` files: ${listInline(dist)}`);
    if (tarballs.length > 0) problems.push(`tracked .tgz files in the diff: ${listInline(tarballs)}`);
    if (problems.length > 0) {
      return fail(problems.join('; '), {
        notes,
        evidence,
        command: 'git ls-files -z -- dist',
        fix: 'Remove the files from the index with `git rm --cached` and keep build output and tarballs out of the repository (.gitignore).',
      });
    }
    return pass('no `dist/` file or tarball is tracked', { notes, evidence, command: 'git status --porcelain=v1 -z' });
  },
};

/** The pre-merge git checks in table order. */
export const preMergeChecks = Object.freeze([M1, M2_HEADING, M2_VERSION, M2_TAG, M2_ENTRY, M3_DEPS, M3_EXIT, M3_SIGINT, M3_TESTS, M3_DOCS, M4]);
