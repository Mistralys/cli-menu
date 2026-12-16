/**
 * Pack-content helpers for the release-check tool.
 *
 * Pure functions over a parsed `package.json` and a list of packed paths,
 * plus `findMissingDistEntries()` which only touches the filesystem.
 */

import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';

/** Top-level entries npm packs regardless of the `files` field. */
const ALWAYS_PACKED = /^(package\.json|readme(\..*)?|licen[cs]e(\..*)?)$/i;

/**
 * @typedef {object} PackageJsonLike
 * @property {string} [main]
 * @property {string} [module]
 * @property {string} [types]
 * @property {unknown} [exports]
 * @property {string[]} [files]
 */

/** @param {string} p */
function normalize(p) {
  return p.replace(/\\/g, '/').replace(/^\.\//, '').replace(/\/+$/, '');
}

/**
 * @param {unknown} node
 * @param {Set<string>} out
 */
function collectTargets(node, out) {
  if (typeof node === 'string') {
    if (node.startsWith('./') && !node.includes('*')) out.add(normalize(node));
  } else if (Array.isArray(node)) {
    for (const item of node) collectTargets(item, out);
  } else if (node !== null && typeof node === 'object') {
    for (const value of Object.values(node)) collectTargets(value, out);
  }
}

/**
 * The entry files every pack must contain: `main`, `module`, `types` and
 * every string target in `exports` (nested conditions included). Wildcard
 * targets are skipped.
 *
 * @param {PackageJsonLike} pkg
 * @returns {string[]} Normalised, forward-slash, deduplicated, in discovery order.
 */
export function requiredPackEntries(pkg) {
  /** @type {Set<string>} */
  const out = new Set();
  for (const field of /** @type {const} */ (['main', 'module', 'types'])) {
    const value = pkg[field];
    if (typeof value === 'string' && value !== '') out.add(normalize(value));
  }
  collectTargets(pkg.exports, out);
  return [...out];
}

/**
 * @param {string} pattern A `files` entry.
 * @returns {RegExp}
 */
function filesEntryMatcher(pattern) {
  const p = normalize(pattern);
  const escaped = p
    .split('**/')
    .map((chunk) =>
      chunk
        .split('**')
        .map((part) => part.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '[^/]*').replace(/\?/g, '[^/]'))
        .join('.*'),
    )
    .join('(?:.*/)?');
  return new RegExp(`^${escaped}(/.*)?$`);
}

/**
 * @typedef {object} PackPolicy
 * @property {readonly string[]} forbidden Path prefixes such as `src/` that must not be packed.
 * @property {readonly string[]} allowed Path prefixes exempt from `forbidden`.
 * @property {readonly string[]} required Paths that must be packed, besides the package.json entry files.
 */

/**
 * @typedef {object} PackComparison
 * @property {string[]} missing Required entries absent from the pack: the package.json entry files, then `policy.required`.
 * @property {string[]} forbidden Packed paths under a forbidden prefix and no allowed prefix.
 * @property {string[]} emptyFilesEntries `files` entries that matched no packed path.
 * @property {string[]} unexpectedTopLevel Top-level entries neither named by `files` nor always packed.
 */

/**
 * Compares a pack listing with what `package.json` promises.
 *
 * @param {string[]} paths Packed paths as reported by `npm pack --dry-run --json`.
 * @param {PackageJsonLike} pkg
 * @param {PackPolicy} policy
 * @returns {PackComparison}
 */
export function comparePack(paths, pkg, policy) {
  const packed = paths.map(normalize);
  const set = new Set(packed);
  const files = Array.isArray(pkg.files) ? pkg.files : [];
  const matchers = files.map((entry) => ({ entry, re: filesEntryMatcher(entry) }));

  const missing = [...new Set([...requiredPackEntries(pkg), ...policy.required.map(normalize)])].filter(
    (entry) => !set.has(entry),
  );
  const forbidden = packed.filter(
    (p) => policy.forbidden.some((prefix) => p.startsWith(prefix)) && !policy.allowed.some((prefix) => p.startsWith(prefix)),
  );
  const emptyFilesEntries = matchers
    .filter(({ re }) => !packed.some((p) => re.test(p)))
    .map(({ entry }) => entry);

  /** @type {Set<string>} */
  const unexpected = new Set();
  for (const p of packed) {
    const top = p.split('/')[0];
    if (ALWAYS_PACKED.test(top)) continue;
    if (matchers.some(({ re }) => re.test(p))) continue;
    unexpected.add(top);
  }
  return { missing, forbidden, emptyFilesEntries, unexpectedTopLevel: [...unexpected] };
}

/**
 * Lists the entry files named by `package.json` that are absent on disk.
 * Filesystem only; spawns nothing.
 *
 * Throws when `package.json` is missing or is not valid JSON, so callers must
 * handle the exception.
 *
 * @param {string} repo Repository root.
 * @returns {string[]}
 */
export function findMissingDistEntries(repo) {
  const pkg = /** @type {PackageJsonLike} */ (
    JSON.parse(readFileSync(path.join(repo, 'package.json'), 'utf8'))
  );
  return requiredPackEntries(pkg).filter((entry) => !existsSync(path.join(repo, entry)));
}
