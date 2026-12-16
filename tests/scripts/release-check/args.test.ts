import { describe, it, expect } from 'vitest';
import { UsageError, parseCliArgs, usageText } from '../../../scripts/lib/release-check/args.js';
import { CHECKS } from '../../../scripts/lib/release-check/checks/index.js';

const parse = (...argv: string[]) => parseCliArgs(argv, CHECKS as any);

describe('parseCliArgs', () => {
  it('returns defaults for an empty command line', () => {
    expect(parse()).toEqual({
      help: false,
      list: false,
      json: false,
      output: undefined,
      only: [],
      skip: [],
      mode: undefined,
      noFetch: false,
      scratch: undefined,
      repo: undefined,
      verbose: false,
    });
  });

  it('parses every flag', () => {
    const o = parse(
      '--json', '--output', 'out.json', '--only', 'S,M3', '--skip', 'S5', '--mode', 'release',
      '--no-fetch', '--scratch', 's', '--repo', 'r', '--verbose', '--list', '--help',
    );
    expect(o).toMatchObject({
      json: true, output: 'out.json', only: ['S', 'M3'], skip: ['S5'], mode: 'release',
      noFetch: true, scratch: 's', repo: 'r', verbose: true, list: true, help: true,
    });
  });

  it('accepts repeated and comma-separated selections of ids, steps and groups', () => {
    expect(parse('--only', 'S0, M2.version', '--only', 'R2').only).toEqual(['S0', 'M2.version', 'R2']);
  });

  it('rejects an unknown flag, an unknown id and a stray positional', () => {
    expect(() => parse('--bogus')).toThrow(UsageError);
    expect(() => parse('--only', 'Z9')).toThrow(/Unknown check id/);
    expect(() => parse('--skip', 'M2.nope')).toThrow(UsageError);
    expect(() => parse('positional')).toThrow(UsageError);
  });

  it('rejects an invalid mode and empty values', () => {
    expect(() => parse('--mode', 'both')).toThrow(/Invalid --mode/);
    expect(() => parse('--only', ',')).toThrow(UsageError);
    expect(() => parse('--output', '')).toThrow(UsageError);
  });

  it('names every flag in the usage text', () => {
    const text = usageText();
    for (const flag of ['--json', '--output', '--only', '--skip', '--mode', '--no-fetch', '--scratch', '--repo', '--verbose', '--list', '--help']) {
      expect(text).toContain(flag);
    }
  });
});
