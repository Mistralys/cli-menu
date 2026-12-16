/**
 * Command-line parsing of the release-check tool.
 *
 * Wraps `node:util` `parseArgs` in strict mode, so an unknown flag is a usage
 * error, and validates `--only` / `--skip` tokens and `--mode` against the
 * registry. Nothing here touches the file system or git.
 */

import { parseArgs } from 'node:util';

import { MODES } from './context.js';
import { SelectionError, expandSelection } from './runner.js';

/** @typedef {import('./runner.js').CheckDescriptor} CheckDescriptor */

/**
 * @typedef {object} CliOptions
 * @property {boolean} help
 * @property {boolean} list
 * @property {boolean} json
 * @property {string|undefined} output
 * @property {string[]} only Raw tokens, comma-split and trimmed.
 * @property {string[]} skip Raw tokens, comma-split and trimmed.
 * @property {'release'|'pre-merge'|undefined} mode
 * @property {boolean} noFetch
 * @property {string|undefined} scratch
 * @property {string|undefined} repo
 * @property {boolean} verbose
 */

/** A bad command line (exit code 2 at the CLI). */
export class UsageError extends Error {
  /** @param {string} message */
  constructor(message) {
    super(message);
    this.name = 'UsageError';
  }
}

/** Option definitions; also the source of the flag list in the usage text. */
const OPTIONS = /** @type {const} */ ({
  json: { type: 'boolean' },
  output: { type: 'string' },
  only: { type: 'string', multiple: true },
  skip: { type: 'string', multiple: true },
  mode: { type: 'string' },
  'no-fetch': { type: 'boolean' },
  scratch: { type: 'string' },
  repo: { type: 'string' },
  verbose: { type: 'boolean' },
  list: { type: 'boolean' },
  help: { type: 'boolean' },
});

/**
 * @param {string[]|undefined} values
 * @returns {string[]}
 */
function tokens(values) {
  return (values ?? [])
    .flatMap((v) => v.split(','))
    .map((t) => t.trim())
    .filter((t) => t !== '');
}

/**
 * Parses and validates the command line.
 *
 * @param {string[]} argv Arguments after the script name.
 * @param {readonly CheckDescriptor[]} checks The registry, for id validation.
 * @returns {CliOptions}
 * @throws {UsageError}
 */
export function parseCliArgs(argv, checks) {
  /** @type {ReturnType<typeof parseArgs>} */
  let parsed;
  try {
    parsed = parseArgs({ args: argv, options: OPTIONS, strict: true, allowPositionals: false });
  } catch (err) {
    throw new UsageError(err instanceof Error ? err.message : String(err));
  }
  const v = /** @type {Record<string, any>} */ (parsed.values);

  for (const name of ['output', 'scratch', 'repo']) {
    if (v[name] !== undefined && v[name] === '') {
      throw new UsageError(`--${name} needs a non-empty value.`);
    }
  }
  if (v.mode !== undefined && !MODES.includes(v.mode)) {
    throw new UsageError(`Invalid --mode ${JSON.stringify(v.mode)}: expected "release" or "pre-merge".`);
  }

  const only = tokens(v.only);
  const skip = tokens(v.skip);
  if (v.only !== undefined && only.length === 0) throw new UsageError('--only needs at least one id or group.');
  if (v.skip !== undefined && skip.length === 0) throw new UsageError('--skip needs at least one id or group.');
  try {
    expandSelection(/** @type {CheckDescriptor[]} */ (checks), only);
    expandSelection(/** @type {CheckDescriptor[]} */ (checks), skip);
  } catch (err) {
    if (err instanceof SelectionError) throw new UsageError(err.message);
    throw err;
  }

  return {
    help: v.help === true,
    list: v.list === true,
    json: v.json === true,
    output: v.output,
    only,
    skip,
    mode: v.mode,
    noFetch: v['no-fetch'] === true,
    scratch: v.scratch,
    repo: v.repo,
    verbose: v.verbose === true,
  };
}

/** @returns {string} The usage text; names every flag. */
export function usageText() {
  return [
    'Usage: node scripts/release-check.js [options]',
    '',
    'Runs the mechanical release and pre-merge checks and reports facts.',
    'The readiness verdict belongs to the release-check skill or to you.',
    '',
    'Options:',
    '  --json                 Write the JSON report to stdout.',
    '  --output <file>        Also write the JSON report (UTF-8) to <file>; must be outside the repository.',
    '  --only <ids>           Comma-separated ids, steps or groups to run (e.g. S, M3, M2.version).',
    '  --skip <ids>           Same syntax; the selected checks are reported as NOT RUN (skipped).',
    '  --mode <mode>          Override mode detection: release or pre-merge.',
    '  --no-fetch             Do not run `git fetch origin`.',
    '  --scratch <dir>        Log directory; must be outside the repository.',
    '  --repo <dir>           Repository root (default: the directory above scripts/).',
    '  --verbose              Print each result\'s evidence in the human report.',
    '  --list                 Print the check inventory (add --json for JSON); needs no repository.',
    '  --help                 Show this text.',
    '',
    'Exit codes:',
    '  0  no FAIL and no NOT RUN',
    '  1  at least one FAIL',
    '  2  usage or harness error (no results produced)',
    '  3  no FAIL, but at least one NOT RUN',
    '',
  ].join('\n');
}
