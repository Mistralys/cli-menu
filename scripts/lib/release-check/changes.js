/**
 * The shared change fact set of the release-check tool.
 *
 * `collectChanges(ctx, base)` derives, once per base ref, everything the
 * evidence checks need to know about what the branch changed: the changed
 * files, their path groups, `package.json` field changes, line hits of the
 * SIGINT pattern in changed `src/` files and the state of each mirror test.
 *
 * This module only reports facts. Which `src/` files are interactive, what the
 * public surface is and which manifest document covers what is policy, and
 * stays in the `release-check` skill.
 */

/** Names of the path groups `classifyPath` can return. */
export const PATH_GROUPS = Object.freeze([
  'src',
  'tests',
  'manifestDocs',
  'docs',
  'changelog',
  'packageJson',
  'tooling',
  'other',
]);

/** The skill's SIGINT grep pattern (M3), as a JavaScript regular expression. */
export const SIGINT_PATTERN = /SIGINT|setRawMode|restoreTerminal|exitRawMode|process\.off|removeListener/;

/** The `package.json` fields whose change is reported. */
export const PACKAGE_JSON_FIELDS = Object.freeze([
  'name',
  'version',
  'type',
  'main',
  'module',
  'types',
  'bin',
  'exports',
  'files',
  'engines',
  'scripts',
  'dependencies',
  'devDependencies',
  'peerDependencies',
  'optionalDependencies',
]);

const TOOLING_PREFIXES = ['scripts/', '.github/', '.claude/'];
const TOOLING_FILES = /^(?:tsconfig[^/]*\.json|tsup\.config\.[cm]?[jt]s|vitest\.config\.[cm]?[jt]s|\.gitignore|package-lock\.json)$/;

/**
 * Normalises a repository-relative path to forward slashes.
 *
 * @param {string} filePath
 * @returns {string}
 */
function normalise(filePath) {
  return filePath.replace(/\\/g, '/').replace(/^\.\//, '');
}

/**
 * Puts a repository-relative path into exactly one group.
 *
 * @param {string} filePath
 * @returns {'src'|'tests'|'manifestDocs'|'docs'|'changelog'|'packageJson'|'tooling'|'other'}
 */
export function classifyPath(filePath) {
  const p = normalise(filePath);
  if (p === 'CHANGELOG.md') return 'changelog';
  if (p === 'package.json') return 'packageJson';
  if (p.startsWith('src/')) return 'src';
  if (p.startsWith('tests/')) return 'tests';
  if (p.startsWith('docs/agents/project-manifest/')) return 'manifestDocs';
  if (p.startsWith('docs/')) return 'docs';
  if (TOOLING_PREFIXES.some((prefix) => p.startsWith(prefix)) || TOOLING_FILES.test(p)) return 'tooling';
  return 'other';
}

/**
 * @typedef {object} LineHit
 * @property {number} line 1-based line number.
 * @property {string} text The line, without its line terminator.
 */

/**
 * Returns the lines of `text` that match `pattern`.
 *
 * @param {string} text
 * @param {RegExp} pattern
 * @returns {LineHit[]}
 */
export function lineHits(text, pattern) {
  // A global or sticky regular expression keeps state between `test()` calls.
  const matcher = new RegExp(pattern.source, pattern.flags.replace(/[gy]/g, ''));
  /** @type {LineHit[]} */
  const hits = [];
  text.split(/\r?\n/).forEach((line, index) => {
    if (matcher.test(line)) hits.push({ line: index + 1, text: line });
  });
  return hits;
}

/**
 * The conventional test file of a source file: `src/` becomes `tests/` and
 * the extension becomes `.test.ts`, so `src/menu/interactive.ts` maps to
 * `tests/menu/interactive.test.ts`. Whether that file exists is for the caller
 * to find out.
 *
 * @param {string} srcPath
 * @returns {string}
 */
export function mirrorTestPath(srcPath) {
  const p = normalise(srcPath);
  if (!p.startsWith('src/')) throw new TypeError(`mirrorTestPath(): ${JSON.stringify(srcPath)} is not under src/.`);
  return `tests/${p.slice('src/'.length).replace(/\.[^./]+$/, '')}.test.ts`;
}

/**
 * @typedef {object} FieldChange
 * @property {string} field
 * @property {'added'|'removed'|'changed'} change
 */

/**
 * Compares two `package.json` texts field by field. `null` means the file is
 * absent on that side. Text that is not valid JSON counts as an empty object.
 *
 * @param {string|null} base
 * @param {string|null} head
 * @returns {FieldChange[]}
 */
export function diffPackageJsonFields(base, head) {
  /** @param {string|null} text @returns {Record<string, unknown>} */
  const parse = (text) => {
    if (text === null) return {};
    try {
      const value = JSON.parse(text);
      return value !== null && typeof value === 'object' && !Array.isArray(value) ? value : {};
    } catch {
      return {};
    }
  };
  const before = parse(base);
  const after = parse(head);
  /** @type {FieldChange[]} */
  const changes = [];
  for (const field of PACKAGE_JSON_FIELDS) {
    const had = Object.hasOwn(before, field);
    const has = Object.hasOwn(after, field);
    if (!had && !has) continue;
    if (!had) changes.push({ field, change: 'added' });
    else if (!has) changes.push({ field, change: 'removed' });
    else if (JSON.stringify(before[field]) !== JSON.stringify(after[field])) changes.push({ field, change: 'changed' });
  }
  return changes;
}

/** Matches a code line that calls `process.exit(`; comment lines (`*`, `//`) never match. */
const PROCESS_EXIT_CALL = /^\s*([^\s*/].*)?process\.exit\s*\(/;

/**
 * @typedef {object} ProcessExitHit
 * @property {string} file
 * @property {number} line 1-based line number.
 * @property {string} text
 */

/**
 * Finds `process.exit(` calls on code lines, ignoring lines that start with
 * `*` or `/` (doc and line comments).
 *
 * @param {string} text
 * @param {string} file
 * @returns {ProcessExitHit[]}
 */
export function findProcessExitCalls(text, file) {
  return lineHits(text, PROCESS_EXIT_CALL).map((hit) => ({ file, ...hit }));
}

/**
 * @typedef {object} MirrorTest
 * @property {string} path
 * @property {boolean} exists The test file exists at HEAD.
 * @property {boolean} changed The test file is added or modified in the diff.
 */

/**
 * @typedef {object} ChangeSet
 * @property {string} base
 * @property {import('../git.js').ChangedFile[]} files
 * @property {Record<'src'|'tests'|'manifestDocs'|'docs'|'changelog'|'packageJson'|'tooling'|'other', string[]>} groups
 * @property {FieldChange[]} packageJsonChanges
 * @property {Record<string, LineHit[]>} lineHits SIGINT-pattern hits per added or modified `src/` file.
 * @property {Record<string, MirrorTest>} mirrorTests Per added or modified `src/` file.
 */

/** @type {WeakMap<object, Map<string, Promise<ChangeSet>>>} */
const memo = new WeakMap();

/**
 * @param {Pick<import('./context.js').RunContext, 'git'>} ctx
 * @param {string} base
 * @returns {Promise<ChangeSet>}
 */
async function derive(ctx, base) {
  const files = await ctx.git.changedFiles(base);
  const live = files.filter((f) => f.status !== 'D');

  /** @type {ChangeSet['groups']} */
  const groups = { src: [], tests: [], manifestDocs: [], docs: [], changelog: [], packageJson: [], tooling: [], other: [] };
  for (const file of files) groups[classifyPath(file.path)].push(file.path);

  /** @type {FieldChange[]} */
  let packageJsonChanges = [];
  if (live.some((f) => f.path === 'package.json')) {
    packageJsonChanges = diffPackageJsonFields(
      await ctx.git.showFile(base, 'package.json'),
      await ctx.git.showFile('HEAD', 'package.json'),
    );
  }

  const changedTests = new Set(live.filter((f) => classifyPath(f.path) === 'tests').map((f) => f.path));
  const sources = live.filter((f) => (f.status === 'A' || f.status === 'M') && classifyPath(f.path) === 'src');

  /** @type {ChangeSet['lineHits']} */
  const hits = {};
  /** @type {ChangeSet['mirrorTests']} */
  const mirrorTests = {};
  for (const { path: srcPath } of sources) {
    const content = await ctx.git.showFile('HEAD', srcPath);
    hits[srcPath] = content === null ? [] : lineHits(content, SIGINT_PATTERN);
    const testPath = mirrorTestPath(srcPath);
    mirrorTests[srcPath] = {
      path: testPath,
      exists: (await ctx.git.showFile('HEAD', testPath)) !== null,
      changed: changedTests.has(testPath),
    };
  }

  return { base, files, groups, packageJsonChanges, lineHits: hits, mirrorTests };
}

/**
 * Collects the change fact set for `base...HEAD`. The result is memoised on
 * `ctx` per base, so any number of checks share one `git diff`.
 *
 * @param {Pick<import('./context.js').RunContext, 'git'>} ctx
 * @param {string} base
 * @returns {Promise<ChangeSet>}
 */
export function collectChanges(ctx, base) {
  let perBase = memo.get(ctx);
  if (perBase === undefined) {
    perBase = new Map();
    memo.set(ctx, perBase);
  }
  let pending = perBase.get(base);
  if (pending === undefined) {
    pending = derive(ctx, base);
    perBase.set(base, pending);
    // A failed derivation must not be served forever.
    pending.catch(() => perBase.delete(base));
  }
  return pending;
}
