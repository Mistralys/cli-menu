import { describe, it, expect } from 'vitest';
import { parseArgs, parseFlags } from '../src/parser.js';
import type { ParsedArgs } from '../src/parser.js';

describe('parseArgs', () => {
  it('returns { command: null, flags: [] } for empty argv', () => {
    expect(parseArgs([])).toEqual({ command: null, flags: [] });
  });

  it('returns { command: null, flags } for flags-only input', () => {
    expect(parseArgs(['--verbose'])).toEqual({ command: null, flags: ['--verbose'] });
  });

  it('returns { command: null, flags } for multiple flags-only input', () => {
    expect(parseArgs(['--verbose', '--dry-run'])).toEqual({
      command: null,
      flags: ['--verbose', '--dry-run'],
    });
  });

  it('returns command and empty flags when no flags given', () => {
    expect(parseArgs(['build'])).toEqual({ command: 'build', flags: [] });
  });

  it('returns correct command and all flags for command + flags input', () => {
    expect(parseArgs(['build', '--watch', '--verbose'])).toEqual({
      command: 'build',
      flags: ['--watch', '--verbose'],
    });
  });

  it('parses a command with dashes as a command, not a flag', () => {
    expect(parseArgs(['build-docs'])).toEqual({ command: 'build-docs', flags: [] });
    expect(parseArgs(['build-docs', '--check'])).toEqual({
      command: 'build-docs',
      flags: ['--check'],
    });
  });

  it('collects multiple flags in order', () => {
    expect(parseArgs(['run', '-v', '--force', '--env', 'prod'])).toEqual({
      command: 'run',
      flags: ['-v', '--force', '--env', 'prod'],
    });
  });

  it('treats a leading flag as no-command and everything as flags', () => {
    expect(parseArgs(['--help'])).toEqual({ command: null, flags: ['--help'] });
  });
});

describe('ParsedArgs (re-export from parser.ts)', () => {
  it('is importable from parser.ts and matches the shape of parseArgs output', () => {
    const result: ParsedArgs = parseArgs(['build', '--watch']);
    expect(result.command).toBe('build');
    expect(result.flags).toEqual(['--watch']);
  });
});

describe('parseFlags', () => {
  it('returns empty values and positionals for empty input', () => {
    expect(parseFlags([])).toEqual({ values: {}, positionals: [] });
  });

  it('parses --key=value into a string value', () => {
    expect(parseFlags(['--out=dist']).values['out']).toBe('dist');
  });

  it('keeps everything after the first = in the value', () => {
    expect(parseFlags(['--filter=a=b']).values['filter']).toBe('a=b');
  });

  it('allows an empty value after =', () => {
    expect(parseFlags(['--out=']).values['out']).toBe('');
  });

  it('parses a bare --key as true without consuming the next word', () => {
    const { values, positionals } = parseFlags(['--verbose', 'build']);
    expect(values['verbose']).toBe(true);
    expect(positionals).toEqual(['build']);
  });

  it('expands short flag clusters into individual true values', () => {
    expect(parseFlags(['-ab']).values).toEqual({ a: true, b: true });
  });

  it('treats a lone dash as positional', () => {
    expect(parseFlags(['-']).positionals).toEqual(['-']);
  });

  it('treats everything after -- as positional, verbatim', () => {
    const { values, positionals } = parseFlags(['--a', '--', '--b', '-c', 'd']);
    expect(values).toEqual({ a: true });
    expect(positionals).toEqual(['--b', '-c', 'd']);
  });

  it('lets the last occurrence of a repeated flag win', () => {
    expect(parseFlags(['--mode=a', '--mode=b']).values['mode']).toBe('b');
  });

  it('preserves positional order', () => {
    expect(parseFlags(['x', '--f', 'y']).positionals).toEqual(['x', 'y']);
  });

  it('treats __proto__ as an ordinary key without polluting prototypes', () => {
    const { values } = parseFlags(['--__proto__=polluted']);
    expect(Object.keys(values)).toEqual(['__proto__']);
    expect(values['__proto__']).toBe('polluted');
    expect(({} as Record<string, unknown>)['polluted']).toBeUndefined();
    expect(Object.getPrototypeOf(values)).toBeNull();
  });
});
