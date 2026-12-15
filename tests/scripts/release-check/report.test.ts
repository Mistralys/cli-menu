import { describe, it, expect } from 'vitest';
import { buildReport, describeChecks, formatList, formatReport, toJson } from '../../../scripts/lib/release-check/report.js';
import { CHECKS } from '../../../scripts/lib/release-check/checks/index.js';

function result(id: string, extra: Record<string, unknown> = {}) {
  return {
    id, step: id.split('.')[0], title: `Title ${id}`, kind: 'mechanical', status: 'PASS',
    notRunReason: null, detail: `detail ${id}`, notes: [], review: [], fix: null,
    evidence: {}, command: null, log: null, durationMs: 1, ...extra,
  } as any;
}

const ctx = {
  repo: '/repo', mode: 'pre-merge', modeSource: 'branch', branch: 'feature-x', head: 'abc', baseRef: 'origin/main',
  fetch: { status: 'ok', detail: '' }, platform: 'linux', node: 'v22.0.0', npm: { via: 'path', version: '10.0.0' },
  gitVersion: 'git version 2.47.1', scratch: '/tmp/scratch',
} as any;

const results = [
  result('S0', { evidence: { probe: 1 } }),
  result('S1', { notes: ['careful'] }),
  result('S2', { status: 'FAIL', detail: 'tests failed', fix: 'fix the tests', command: 'npm test', log: '/tmp/scratch/test.log' }),
  result('R4', { status: 'NOT_RUN', notRunReason: 'network', detail: 'registry unreachable' }),
  result('M3.sigint', { kind: 'evidence', status: 'REVIEW', detail: 'files changed', review: ['Is the cleanup complete?'], evidence: { files: ['a.ts'] } }),
];

const report = buildReport({ ctx, results, startedAt: new Date('2026-12-11T12:00:00Z') });

describe('formatReport', () => {
  const text = formatReport(report);

  it('renders every result label', () => {
    expect(text).toContain('PASS (noted)');
    expect(text).toContain('NOT RUN (network)');
    expect(text).toMatch(/S2\s+FAIL/);
    expect(text).toMatch(/M3\.sigint\s+REVIEW/);
    expect(text).toContain('note: careful');
    expect(text).toContain('fix: fix the tests');
  });

  it('lists review questions and the summary', () => {
    expect(text).toContain('Needs review');
    expect(text).toContain('? Is the cleanup complete?');
    expect(text).toContain('Checks: 2 PASS, 1 FAIL, 1 NOT RUN, 1 REVIEW. Logs: /tmp/scratch');
  });

  it('adds evidence only when verbose', () => {
    expect(text).not.toContain('evidence: {"probe"');
    expect(formatReport(report, { verbose: true })).toContain('evidence: {"probe":1}');
  });

  it('uses colour only when asked', () => {
    expect(text).not.toContain('\u001b[');
    expect(formatReport(report, { color: true })).toContain('\u001b[31mFAIL');
  });

  it('never states a verdict', () => {
    for (const out of [text, toJson(report), formatReport(report, { verbose: true })]) {
      expect(out).not.toMatch(/NOT READY|READY|ACCEPTED/);
    }
  });
});

describe('toJson', () => {
  const parsed = JSON.parse(toJson(report));

  it('has every documented key', () => {
    expect(Object.keys(parsed)).toEqual(['schemaVersion', 'tool', 'startedAt', 'repo', 'context', 'results', 'summary', 'exitCode']);
    expect(parsed.schemaVersion).toBe(1);
    expect(Object.keys(parsed.context)).toEqual([
      'mode', 'modeSource', 'branch', 'head', 'base', 'fetch', 'platform', 'node', 'npm', 'git', 'scratch',
    ]);
    expect(parsed.context.git).toEqual({ version: '2.47.1' });
    expect(Object.keys(parsed.results[0])).toEqual([
      'id', 'step', 'title', 'kind', 'status', 'notRunReason', 'detail', 'notes', 'review', 'fix',
      'evidence', 'command', 'log', 'durationMs',
    ]);
    expect(parsed.summary).toEqual({
      pass: 2, fail: 1, notRun: 1, review: 1, failed: ['S2'], notRunIds: ['R4'], reviewIds: ['M3.sigint'],
    });
    expect(parsed.exitCode).toBe(1);
  });
});

describe('check inventory', () => {
  it('describes every registry check without run functions', () => {
    const list = describeChecks(CHECKS as any);
    expect(list.map((c) => c.id)).toEqual(CHECKS.map((c) => c.id));
    for (const c of list) {
      expect(Object.keys(c)).toEqual(['id', 'step', 'title', 'kind', 'modes', 'requires', 'needs']);
    }
    expect(formatList(list)).toContain('M2.version');
  });
});
