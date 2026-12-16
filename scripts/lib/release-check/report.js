/**
 * Report assembly and rendering of the release-check tool.
 *
 * The report is plain data (`buildReport`), rendered either as a human table
 * (`formatReport`) or as JSON (`toJson`). The tool reports facts only: no
 * rendering here ever states a readiness verdict.
 */

import { exitCodeFor, summarize } from './runner.js';

/** @typedef {import('./runner.js').CheckResult} CheckResult */
/** @typedef {import('./runner.js').CheckDescriptor} CheckDescriptor */

export const SCHEMA_VERSION = 1;
export const TOOL_NAME = 'cli-menu release-check';

/**
 * @typedef {object} Report
 * @property {number} schemaVersion
 * @property {string} tool
 * @property {string} startedAt ISO timestamp.
 * @property {string} repo
 * @property {Record<string, unknown>} context
 * @property {CheckResult[]} results
 * @property {ReturnType<typeof summarize>} summary
 * @property {0|1|3} exitCode
 */

/**
 * @param {import('./context.js').RunContext} ctx
 * @returns {Record<string, unknown>}
 */
function contextToJson(ctx) {
  return {
    mode: ctx.mode,
    modeSource: ctx.modeSource,
    branch: ctx.branch,
    head: ctx.head,
    base: ctx.baseRef,
    fetch: ctx.fetch,
    platform: ctx.platform,
    node: ctx.node,
    npm: ctx.npm,
    git: { version: ctx.gitVersion.replace(/^git version\s+/i, '') },
    scratch: ctx.scratch,
  };
}

/**
 * @param {{ctx: import('./context.js').RunContext, results: CheckResult[], startedAt: Date}} input
 * @returns {Report}
 */
export function buildReport({ ctx, results, startedAt }) {
  return {
    schemaVersion: SCHEMA_VERSION,
    tool: TOOL_NAME,
    startedAt: startedAt.toISOString(),
    repo: ctx.repo,
    context: contextToJson(ctx),
    results,
    summary: summarize(results),
    exitCode: exitCodeFor(results),
  };
}

/**
 * @param {Report} report
 * @returns {string} Pretty-printed JSON with a trailing newline.
 */
export function toJson(report) {
  return `${JSON.stringify(report, null, 2)}\n`;
}

/**
 * @param {CheckResult} r
 * @returns {string}
 */
function label(r) {
  switch (r.status) {
    case 'PASS':
      return r.notes.length > 0 ? 'PASS (noted)' : 'PASS';
    case 'NOT_RUN':
      return `NOT RUN (${r.notRunReason ?? 'unknown'})`;
    default:
      return r.status;
  }
}

/** @param {string} text */
const firstLine = (text) => text.split(/\r?\n/, 1)[0] ?? '';

/**
 * @param {unknown} value
 * @param {number} max
 * @returns {string}
 */
function condensed(value, max) {
  const text = JSON.stringify(value) ?? '';
  return text.length > max ? `${text.slice(0, max - 3)}...` : text;
}

const COLORS = { PASS: '32', FAIL: '31', NOT_RUN: '33', REVIEW: '36' };

/**
 * Renders the human report.
 *
 * @param {Report} report
 * @param {{color?: boolean, verbose?: boolean}} [options]
 * @returns {string}
 */
export function formatReport(report, options = {}) {
  const color = options.color === true;
  const verbose = options.verbose === true;
  /** @type {(status: string, text: string) => string} */
  const paint = (status, text) =>
    color && status in COLORS ? `\u001b[${COLORS[/** @type {keyof typeof COLORS} */ (status)]}m${text}\u001b[0m` : text;

  const rows = report.results.map((r) => ({ r, id: r.id, result: label(r), detail: firstLine(r.detail) }));
  const idW = Math.max(5, ...rows.map((x) => x.id.length));
  const resW = Math.max(6, ...rows.map((x) => x.result.length));

  /** @type {string[]} */
  const out = [];
  const ctx = report.context;
  out.push(`${report.tool} - mode: ${ctx.mode ?? 'none'}${ctx.branch ? `, branch: ${ctx.branch}` : ''}`);
  out.push('');
  out.push(`${'Check'.padEnd(idW)}  ${'Result'.padEnd(resW)}  Detail`);
  out.push(`${'-'.repeat(idW)}  ${'-'.repeat(resW)}  ${'-'.repeat(6)}`);
  for (const { r, id, result, detail } of rows) {
    out.push(`${id.padEnd(idW)}  ${paint(r.status, result.padEnd(resW))}  ${detail}`);
    for (const note of r.notes) out.push(`${' '.repeat(idW + 2)}note: ${note}`);
    if (r.fix !== null) out.push(`${' '.repeat(idW + 2)}fix: ${r.fix}`);
    if (r.status !== 'PASS' && r.command !== null) out.push(`${' '.repeat(idW + 2)}command: ${r.command}`);
    if (r.log !== null && (verbose || r.status === 'FAIL')) out.push(`${' '.repeat(idW + 2)}log: ${r.log}`);
    if (verbose) out.push(`${' '.repeat(idW + 2)}evidence: ${condensed(r.evidence, 2000)}`);
  }

  const reviews = report.results.filter((r) => r.status === 'REVIEW');
  if (reviews.length > 0) {
    out.push('');
    out.push('Needs review');
    out.push('------------');
    for (const r of reviews) {
      out.push(`${r.id}  ${r.title}`);
      if (r.detail !== '') out.push(`  ${firstLine(r.detail)}`);
      for (const q of r.review) out.push(`  ? ${q}`);
      out.push(`  evidence: ${condensed(r.evidence, 300)}`);
    }
  }

  const s = report.summary;
  out.push('');
  out.push(`Checks: ${s.pass} PASS, ${s.fail} FAIL, ${s.notRun} NOT RUN, ${s.review} REVIEW. Logs: ${String(ctx.scratch)}`);
  out.push('This tool reports facts only. The readiness verdict belongs to the release-check skill or to you.');
  return `${out.join('\n')}\n`;
}

/**
 * @param {readonly CheckDescriptor[]} checks
 * @returns {{id: string, step: string, title: string, kind: string, modes: string[], requires: string|null, needs: string[]}[]}
 */
export function describeChecks(checks) {
  return checks.map((c) => ({
    id: c.id,
    step: c.step,
    title: c.title,
    kind: c.kind,
    modes: [...c.modes],
    requires: c.requires ?? null,
    needs: [...(c.needs ?? [])],
  }));
}

/**
 * @param {ReturnType<typeof describeChecks>} list
 * @returns {string}
 */
export function formatList(list) {
  const idW = Math.max(2, ...list.map((c) => c.id.length));
  const kindW = Math.max(4, ...list.map((c) => c.kind.length));
  const modesW = Math.max(5, ...list.map((c) => c.modes.join(',').length));
  const lines = [`${'Id'.padEnd(idW)}  ${'Kind'.padEnd(kindW)}  ${'Modes'.padEnd(modesW)}  Title`];
  for (const c of list) {
    const extra = [c.requires ? `requires ${c.requires}` : '', c.needs.length ? `needs ${c.needs.join(',')}` : '']
      .filter(Boolean)
      .join('; ');
    lines.push(
      `${c.id.padEnd(idW)}  ${c.kind.padEnd(kindW)}  ${c.modes.join(',').padEnd(modesW)}  ${c.title}${extra ? ` (${extra})` : ''}`,
    );
  }
  return `${lines.join('\n')}\n`;
}
