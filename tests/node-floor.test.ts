import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { MIN_NODE_MAJOR } from '../src/preflight.js';

const ROOT = join(__dirname, '..');
const read = (rel: string): string => readFileSync(join(ROOT, rel), 'utf8');

/**
 * Guards against the Node.js floor drifting between the runtime check, the
 * package engines, the build target and CI.
 */
describe('Node.js floor consistency', () => {
  it('package.json engines.node floor equals MIN_NODE_MAJOR', () => {
    const engines = JSON.parse(read('package.json')).engines.node as string;
    const match = /^>=\s*(\d+)/.exec(engines);
    expect(match, `unexpected engines.node format: ${engines}`).not.toBeNull();
    expect(Number(match![1])).toBe(MIN_NODE_MAJOR);
  });

  it('tsup target equals MIN_NODE_MAJOR', () => {
    const match = /target:\s*'node(\d+)'/.exec(read('tsup.config.ts'));
    expect(match, 'tsup target not found').not.toBeNull();
    expect(Number(match![1])).toBe(MIN_NODE_MAJOR);
  });

  it('lowest CI matrix Node version equals MIN_NODE_MAJOR', () => {
    const match = /node:\s*\[([^\]]+)\]/.exec(read('.github/workflows/ci.yml'));
    expect(match, 'CI node matrix not found').not.toBeNull();
    const versions = match![1].split(',').map((v) => Number(v.trim()));
    expect(Math.min(...versions)).toBe(MIN_NODE_MAJOR);
  });
});
