import { describe, it, expect } from 'vitest';
import {
  NOT_RUN_REASON,
  STATUS,
  RegistryError,
  SelectionError,
  exitCodeFor,
  expandSelection,
  fail,
  notRun,
  pass,
  review,
  runChecks,
  summarize,
} from '../../../scripts/lib/release-check/runner.js';

type Outcome = ReturnType<typeof pass>;

function descriptor(
  id: string,
  run: () => Promise<Outcome> | Outcome,
  extra: Record<string, unknown> = {},
) {
  return {
    id,
    step: id.split('.')[0],
    title: `Check ${id}`,
    kind: 'mechanical' as const,
    modes: ['release', 'pre-merge'] as ('release' | 'pre-merge')[],
    run: async () => run(),
    ...extra,
  };
}

const exec = { resolveNpm: () => ({ via: 'fake' }) };
const noNpmExec = { resolveNpm: () => null };

async function run(checks: any[], options: Record<string, unknown> = {}) {
  return runChecks({ checks, exec, ctx: {}, ...options } as any);
}

function result(id: string, status: string, reason: string | null = null) {
  return { id, status, notRunReason: reason } as any;
}

describe('result model', () => {
  it('NOT_RUN_REASON has exactly the six documented values', () => {
    expect(Object.values(NOT_RUN_REASON).sort()).toEqual(
      ['blocked', 'internal-error', 'network', 'skipped', 'tool-missing', 'unavailable'],
    );
  });

  it('factories carry every outcome field', () => {
    for (const out of [pass('ok'), fail('bad'), notRun('network', 'down'), review('look', ['q?'])]) {
      expect(Object.keys(out).sort()).toEqual(
        ['command', 'detail', 'evidence', 'fix', 'log', 'notRunReason', 'notes', 'review', 'status'],
      );
    }
    expect(review('look', ['q?']).review).toEqual(['q?']);
    expect(notRun('network', 'down').notRunReason).toBe('network');
    expect(pass('ok').notRunReason).toBeNull();
  });

  it('exitCodeFor returns 0, 1 and 3 and ignores REVIEW', () => {
    expect(exitCodeFor([])).toBe(0);
    expect(exitCodeFor([result('a', 'PASS'), result('b', 'REVIEW')])).toBe(0);
    expect(exitCodeFor([result('a', 'PASS'), result('b', 'FAIL')])).toBe(1);
    expect(exitCodeFor([result('a', 'NOT_RUN', 'network'), result('b', 'PASS')])).toBe(3);
    expect(exitCodeFor([result('a', 'NOT_RUN', 'network'), result('b', 'FAIL')])).toBe(1);
  });

  it('summarize counts and lists ids', () => {
    const summary = summarize([
      result('S0', 'PASS'),
      result('S1', 'FAIL'),
      result('S2', 'NOT_RUN', 'blocked'),
      result('M3.sigint', 'REVIEW'),
      result('S3', 'PASS'),
    ]);
    expect(summary).toEqual({
      pass: 2,
      fail: 1,
      notRun: 1,
      review: 1,
      failed: ['S1'],
      notRunIds: ['S2'],
      reviewIds: ['M3.sigint'],
    });
  });
});

describe('selection', () => {
  const checks = [descriptor('S0', () => pass('')), descriptor('M2.version', () => pass('')),
    descriptor('M2.tag', () => pass('')), descriptor('M3', () => pass(''))];

  it('expands groups, steps and full ids', () => {
    expect([...expandSelection(checks as any, ['S'])]).toEqual(['S0']);
    expect([...expandSelection(checks as any, ['M2'])]).toEqual(['M2.version', 'M2.tag']);
    expect([...expandSelection(checks as any, ['M2.tag', 'M3'])]).toEqual(['M2.tag', 'M3']);
    expect([...expandSelection(checks as any, ['M'])]).toEqual(['M2.version', 'M2.tag', 'M3']);
  });

  it('rejects unknown tokens', () => {
    expect(() => expandSelection(checks as any, ['X9'])).toThrow(SelectionError);
  });

  it('--only omits unselected checks; --skip reports skipped', async () => {
    const onlyResults = await run(checks, { only: ['M2'] });
    expect(onlyResults.map((r) => r.id)).toEqual(['M2.version', 'M2.tag']);

    const skipResults = await run(checks, { skip: ['S0'] });
    expect(skipResults).toHaveLength(4);
    expect(skipResults[0].status).toBe(STATUS.NOT_RUN);
    expect(skipResults[0].notRunReason).toBe('skipped');
  });

  it('filters by mode', async () => {
    const mixed = [descriptor('R3', () => pass(''), { modes: ['release'] }), descriptor('M3', () => pass(''), { modes: ['pre-merge'] })];
    const results = await run(mixed, { ctx: { mode: 'pre-merge' } });
    expect(results.map((r) => r.id)).toEqual(['M3']);
  });
});

describe('runner', () => {
  it('executes in table order and fills every CheckResult field', async () => {
    const order: string[] = [];
    const checks = ['S0', 'S1', 'S2'].map((id) =>
      descriptor(id, () => { order.push(id); return pass(id); }));
    const results = await run(checks);
    expect(order).toEqual(['S0', 'S1', 'S2']);
    for (const r of results) {
      expect(Object.keys(r).sort()).toEqual([
        'command', 'detail', 'durationMs', 'evidence', 'fix', 'id', 'kind', 'log',
        'notRunReason', 'notes', 'review', 'status', 'step', 'title',
      ]);
      expect(typeof r.durationMs).toBe('number');
    }
  });

  it('measures duration with the injected clock', async () => {
    let t = 0;
    const results = await run([descriptor('S0', () => pass(''))], { clock: () => (t += 40) });
    expect(results[0].durationMs).toBe(40);
  });

  it('blocks on a FAIL prerequisite', async () => {
    let ran = false;
    const results = await run([
      descriptor('S0', () => fail('bad')),
      descriptor('S1', () => { ran = true; return pass(''); }, { requires: 'S0' }),
    ]);
    expect(ran).toBe(false);
    expect(results[1]).toMatchObject({ status: 'NOT_RUN', notRunReason: 'blocked' });
    expect(results[1].detail).toContain('S0');
  });

  it('blocks on a NOT_RUN prerequisite', async () => {
    const results = await run([
      descriptor('S0', () => notRun('network', 'down')),
      descriptor('S1', () => pass(''), { requires: 'S0' }),
    ]);
    expect(results[1]).toMatchObject({ status: 'NOT_RUN', notRunReason: 'blocked' });
  });

  it('does not block on a skipped prerequisite and adds a note', async () => {
    const results = await run(
      [descriptor('S0', () => pass('')), descriptor('S1', () => pass('ok'), { requires: 'S0' })],
      { skip: ['S0'] },
    );
    expect(results[1].status).toBe('PASS');
    expect(results[1].notes.join(' ')).toMatch(/S0 skipped/);
  });

  it('does not block on an unselected prerequisite and adds a note', async () => {
    const results = await run(
      [descriptor('S0', () => pass('')), descriptor('S1', () => pass('ok'), { requires: 'S0' })],
      { only: ['S1'] },
    );
    expect(results).toHaveLength(1);
    expect(results[0].status).toBe('PASS');
    expect(results[0].notes.join(' ')).toMatch(/S0 not run/);
  });

  it('treats a requires id naming a later or unknown check as a registry error', async () => {
    const later = [descriptor('S1', () => pass(''), { requires: 'S0' }), descriptor('S0', () => pass(''))];
    await expect(run(later)).rejects.toThrow(RegistryError);
    const unknown = [descriptor('S1', () => pass(''), { requires: 'S9' })];
    await expect(run(unknown)).rejects.toThrow(RegistryError);
    await expect(run([descriptor('S0', () => pass('')), descriptor('S0', () => pass(''))])).rejects.toThrow(RegistryError);
  });

  describe('needs', () => {
    const needing = (needs: string[]) => [descriptor('S0', () => pass('ran'), { needs })];

    it('npm unresolved -> tool-missing', async () => {
      const results = await runChecks({ checks: needing(['npm']) as any, exec: noNpmExec, ctx: {} });
      expect(results[0]).toMatchObject({ status: 'NOT_RUN', notRunReason: 'tool-missing' });
    });

    it('git unavailable -> tool-missing', async () => {
      const results = await run(needing(['git']), { ctx: { gitAvailable: false } });
      expect(results[0]).toMatchObject({ status: 'NOT_RUN', notRunReason: 'tool-missing' });
    });

    it('fresh-base with failed fetch -> network', async () => {
      const results = await run(needing(['fresh-base']), { ctx: { fetch: { status: 'failed', detail: 'x' } } });
      expect(results[0]).toMatchObject({ status: 'NOT_RUN', notRunReason: 'network' });
    });

    it('fresh-base with --no-fetch runs with a note', async () => {
      const results = await run(needing(['fresh-base']), { ctx: { noFetch: true, fetch: { status: 'skipped' } } });
      expect(results[0].status).toBe('PASS');
      expect(results[0].notes.join(' ')).toContain('--no-fetch');
    });

    it('base unresolved -> unavailable', async () => {
      const results = await run(needing(['base']), { ctx: { baseResolved: false } });
      expect(results[0]).toMatchObject({ status: 'NOT_RUN', notRunReason: 'unavailable' });
    });

    it('base with failed fetch runs with a stale note', async () => {
      const results = await run(needing(['base']), { ctx: { baseResolved: true, fetch: { status: 'failed' } } });
      expect(results[0].status).toBe('PASS');
      expect(results[0].notes.join(' ')).toContain('may be stale');
    });
  });

  describe('invariants', () => {
    it('a thrown error becomes internal-error with the stack in evidence.error', async () => {
      const results = await run([descriptor('S0', () => { throw new Error('boom'); })]);
      expect(results[0]).toMatchObject({ status: 'NOT_RUN', notRunReason: 'internal-error' });
      expect(String(results[0].evidence.error)).toContain('boom');
      expect(String(results[0].evidence.error)).toContain('at ');
    });

    it('a mechanical check returning REVIEW becomes internal-error', async () => {
      const results = await run([descriptor('S0', () => review('x', ['q']))]);
      expect(results[0]).toMatchObject({ status: 'NOT_RUN', notRunReason: 'internal-error' });
    });

    it('an evidence check returning FAIL becomes internal-error', async () => {
      const results = await run([descriptor('M3.sigint', () => fail('x'), { kind: 'evidence' })]);
      expect(results[0]).toMatchObject({ status: 'NOT_RUN', notRunReason: 'internal-error' });
    });

    it('an evidence check may return REVIEW or PASS', async () => {
      const results = await run([
        descriptor('M3.sigint', () => review('x', ['q']), { kind: 'evidence' }),
        descriptor('M3.tests', () => pass('none'), { kind: 'evidence' }),
      ]);
      expect(results.map((r) => r.status)).toEqual(['REVIEW', 'PASS']);
    });

    it('NOT_RUN with an unknown reason and a non-object outcome become internal-error', async () => {
      const results = await run([
        descriptor('S0', () => ({ ...notRun('network', 'x'), notRunReason: 'weird' }) as any),
        descriptor('S1', () => undefined as any),
      ]);
      expect(results.map((r) => r.notRunReason)).toEqual(['internal-error', 'internal-error']);
    });
  });
});

describe('runReleaseCheck', () => {
  it('throws a TypeError without exec', async () => {
    const { runReleaseCheck } = await import('../../../scripts/lib/release-check/index.js');
    await expect(runReleaseCheck({ repo: '.' } as any)).rejects.toThrow(TypeError);
    await expect(runReleaseCheck(undefined as any)).rejects.toThrow(TypeError);
  });
});
