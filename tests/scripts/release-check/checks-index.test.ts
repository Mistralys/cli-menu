import { describe, expect, it } from 'vitest';

import { CHECKS } from '../../../scripts/lib/release-check/checks/index.js';
import { assertRegistry } from '../../../scripts/lib/release-check/runner.js';

const BOTH = ['release', 'pre-merge'];
const R = ['release'];
const M = ['pre-merge'];

/** The check inventory of the release-check tooling plan, transcribed in table order. */
const INVENTORY: [id: string, step: string, kind: string, modes: string[], requires: string | undefined, needs: string[] | undefined][] = [
  ['S0', 'S0', 'mechanical', BOTH, undefined, ['npm']],
  ['S1', 'S1', 'mechanical', BOTH, 'S0', ['npm']],
  ['S2', 'S2', 'mechanical', BOTH, 'S0', ['npm']],
  ['S3', 'S3', 'mechanical', BOTH, 'S0', ['npm']],
  ['S4', 'S4', 'mechanical', BOTH, 'S3', ['npm']],
  ['S5', 'S5', 'mechanical', BOTH, 'S0', ['npm']],
  ['R1', 'R1', 'mechanical', R, undefined, ['git', 'fresh-base']],
  ['R2.version', 'R2', 'mechanical', R, undefined, undefined],
  ['R2.finalized', 'R2', 'mechanical', R, undefined, undefined],
  ['R2.bump', 'R2', 'evidence', R, undefined, ['git']],
  ['R3', 'R3', 'mechanical', R, undefined, ['git']],
  ['R4', 'R4', 'mechanical', R, undefined, ['npm']],
  ['R5', 'R5', 'mechanical', R, 'S3', ['git']],
  ['M1', 'M1', 'mechanical', M, undefined, ['git', 'fresh-base']],
  ['M2.heading', 'M2', 'mechanical', M, undefined, ['git', 'base']],
  ['M2.version', 'M2', 'mechanical', M, undefined, ['git', 'base']],
  ['M2.tag', 'M2', 'mechanical', M, undefined, ['git']],
  ['M2.entry', 'M2', 'evidence', M, undefined, ['git', 'base']],
  ['M3.deps', 'M3', 'mechanical', M, undefined, undefined],
  ['M3.exit', 'M3', 'mechanical', M, undefined, undefined],
  ['M3.sigint', 'M3', 'evidence', M, undefined, ['git', 'base']],
  ['M3.tests', 'M3', 'evidence', M, undefined, ['git', 'base']],
  ['M3.docs', 'M3', 'evidence', M, undefined, ['git', 'base']],
  ['M4', 'M4', 'mechanical', M, 'S3', ['git']],
];

describe('CHECKS registry', () => {
  it('lists the inventory ids in table order, unique', () => {
    expect(CHECKS.map((c) => c.id)).toEqual(INVENTORY.map((row) => row[0]));
    expect(new Set(CHECKS.map((c) => c.id)).size).toBe(CHECKS.length);
  });

  it('is well-formed: every requires names an earlier check', () => {
    expect(() => assertRegistry([...CHECKS])).not.toThrow();
  });

  it('matches each inventory row', () => {
    expect(CHECKS.map((c) => [c.id, c.step, c.kind, c.modes, c.requires, c.needs])).toEqual(INVENTORY);
  });

  it('has exactly the expected evidence checks', () => {
    expect(CHECKS.filter((c) => c.kind === 'evidence').map((c) => c.id)).toEqual(['R2.bump', 'M2.entry', 'M3.sigint', 'M3.tests', 'M3.docs']);
  });

  it('has a title on every check', () => {
    for (const c of CHECKS) expect(c.title.length).toBeGreaterThan(0);
  });
});
