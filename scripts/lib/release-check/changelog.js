/**
 * Changelog and semver helpers for the release-check tool.
 *
 * Pure functions over strings, plus `readTopEntry()` for the one file read.
 * Semver comparison lives here because it exists only to compare changelog
 * versions with `package.json` and git tags.
 */

import { readFileSync } from 'node:fs';

/** Marker that flags an unreleased, work-in-progress changelog entry. */
export const WIP_MARKER_TEXT = '**WIP; UNRELEASED**';

/**
 * @typedef {object} Semver
 * @property {number} major
 * @property {number} minor
 * @property {number} patch
 * @property {string[]|null} prerelease Dot-separated pre-release identifiers, or `null` for a release.
 */

const SEMVER_RE = /^v?(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*))?(?:\+[0-9A-Za-z.-]+)?$/;

/**
 * Parses `X.Y.Z` with an optional leading `v`, optional pre-release and build
 * metadata (ignored).
 *
 * @param {string} text
 * @returns {Semver|null}
 */
export function parseSemver(text) {
  const m = SEMVER_RE.exec(String(text).trim());
  if (m === null) return null;
  return {
    major: Number(m[1]),
    minor: Number(m[2]),
    patch: Number(m[3]),
    prerelease: m[4] === undefined ? null : m[4].split('.'),
  };
}

/**
 * @param {string[]} a
 * @param {string[]} b
 * @returns {-1|0|1}
 */
function comparePrerelease(a, b) {
  const len = Math.max(a.length, b.length);
  for (let i = 0; i < len; i += 1) {
    const x = a[i];
    const y = b[i];
    if (x === undefined) return -1;
    if (y === undefined) return 1;
    const xNum = /^\d+$/.test(x);
    const yNum = /^\d+$/.test(y);
    if (xNum && yNum) {
      const d = Number(x) - Number(y);
      if (d !== 0) return d < 0 ? -1 : 1;
    } else if (xNum !== yNum) {
      return xNum ? -1 : 1;
    } else if (x !== y) {
      return x < y ? -1 : 1;
    }
  }
  return 0;
}

/**
 * Compares two versions. A pre-release compares lower than its release.
 * Returns `null` when either side does not parse.
 *
 * @param {string|Semver} a
 * @param {string|Semver} b
 * @returns {-1|0|1|null}
 */
export function compareSemver(a, b) {
  const x = typeof a === 'string' ? parseSemver(a) : a;
  const y = typeof b === 'string' ? parseSemver(b) : b;
  if (x === null || y === null) return null;
  for (const key of /** @type {const} */ (['major', 'minor', 'patch'])) {
    if (x[key] !== y[key]) return x[key] < y[key] ? -1 : 1;
  }
  if (x.prerelease === null && y.prerelease === null) return 0;
  if (x.prerelease === null) return 1;
  if (y.prerelease === null) return -1;
  return comparePrerelease(x.prerelease, y.prerelease);
}

/**
 * The size of the step from one version to the next. `'none'` when `to` is
 * not ahead of `from`; `null` when either side does not parse. A release that
 * only drops a pre-release suffix counts as `'patch'`.
 *
 * @param {string} from
 * @param {string} to
 * @returns {'major'|'minor'|'patch'|'none'|null}
 */
export function bumpKind(from, to) {
  const a = parseSemver(from);
  const b = parseSemver(to);
  if (a === null || b === null) return null;
  if ((compareSemver(a, b) ?? 0) >= 0) return 'none';
  if (b.major !== a.major) return 'major';
  if (b.minor !== a.minor) return 'minor';
  return 'patch';
}

/**
 * @typedef {object} TopEntry
 * @property {string} version Version text as written, without `v` or brackets.
 * @property {string} title Heading title with the WIP marker removed; may be empty.
 * @property {boolean} wip The heading carries the WIP marker.
 * @property {boolean} summary A summary paragraph sits between heading and change list.
 * @property {string[]} changeLines The list items of the entry, in order.
 */

const HEADING_RE = /^##\s+(?:\[(\d[^\]\s]*)\]|v?(\d[^\s]*))\s*(?:[-–—:]\s*)?(.*)$/;

/**
 * Parses the first `## ` version heading of a changelog and the entry below it.
 * Recognises `## vX.Y.Z`, `## [X.Y.Z]`, `## vX.Y.Z - Title` (hyphen, en or
 * em dash) and the `**WIP; UNRELEASED**` marker in the title. CRLF is normalised.
 *
 * Only headings that start with a version number count: a leading
 * `## [Unreleased]` heading is skipped, so the next versioned heading becomes
 * the top entry.
 *
 * @param {string} text
 * @returns {TopEntry|null} `null` when no version heading exists.
 */
export function parseTopEntry(text) {
  const lines = String(text).replace(/\r\n?/g, '\n').split('\n');
  const start = lines.findIndex((l) => HEADING_RE.test(l));
  if (start === -1) return null;
  const m = /** @type {RegExpExecArray} */ (HEADING_RE.exec(lines[start]));
  const version = m[1] ?? m[2];
  const rawTitle = m[3].trim();
  const wip = rawTitle.includes(WIP_MARKER_TEXT);
  const title = rawTitle.replace(WIP_MARKER_TEXT, '').replace(/^[-–—:\s]+|\s+$/g, '');

  let end = lines.length;
  for (let i = start + 1; i < lines.length; i += 1) {
    if (/^##\s/.test(lines[i])) {
      end = i;
      break;
    }
  }
  const body = lines.slice(start + 1, end);

  let summary = false;
  for (const line of body) {
    const t = line.trim();
    if (t === '') continue;
    if (/^[-*]\s/.test(t)) break;
    if (t.startsWith('#') || t.startsWith('>')) continue;
    summary = true;
    break;
  }
  const changeLines = body.map((l) => l.trim()).filter((l) => /^[-*]\s/.test(l));
  return { version, title, wip, summary, changeLines };
}

/**
 * @typedef {{status: 'ok', entry: TopEntry}
 *   | {status: 'no-heading'}
 *   | {status: 'unreadable', error: string}} TopEntryRead
 */

/**
 * Reads a changelog file and parses its top entry.
 *
 * @param {string} filePath
 * @returns {TopEntryRead}
 */
export function readTopEntry(filePath) {
  let text;
  try {
    text = readFileSync(filePath, 'utf8');
  } catch (err) {
    return { status: 'unreadable', error: err instanceof Error ? err.message : String(err) };
  }
  const entry = parseTopEntry(text);
  return entry === null ? { status: 'no-heading' } : { status: 'ok', entry };
}

/**
 * Classifies the top entry for the pre-merge heading check (the M2 table).
 *
 * - `not-ahead`: the entry version is not ahead of the latest tag.
 * - `wip-ahead`: WIP marker present and ahead.
 * - `finalized-ahead`: no marker, summary present, ahead.
 * - `unfinalized`: no marker and no summary, ahead.
 *
 * @param {{wip: boolean, summary: boolean, ahead: boolean}} facts
 * @returns {'wip-ahead'|'finalized-ahead'|'unfinalized'|'not-ahead'}
 */
export function classifyPreMergeHeading({ wip, summary, ahead }) {
  if (!ahead) return 'not-ahead';
  if (wip) return 'wip-ahead';
  return summary ? 'finalized-ahead' : 'unfinalized';
}
