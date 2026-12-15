import { afterEach, describe, expect, it, vi } from 'vitest';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { comparePack, findMissingDistEntries, requiredPackEntries } from '../../../scripts/lib/release-check/pack.js';

const FORBIDDEN = ['src/', 'tests/', 'fixtures/', 'scripts/'] as const;

const pkg = {
  main: './dist/index.cjs',
  module: './dist/index.js',
  types: './dist/index.d.ts',
  exports: {
    '.': {
      import: { types: './dist/index.d.ts', default: './dist/index.js' },
      require: { types: './dist/index.d.cts', default: './dist/index.cjs' },
    },
    './changelog': {
      import: { types: './dist/changelog/index.d.ts', default: './dist/changelog/index.js' },
    },
    './package.json': './package.json',
    './wild/*': './dist/wild/*.js',
  },
  files: ['dist', 'docs'],
};

const COMPLETE = [
  'package.json',
  'README.md',
  'LICENSE',
  'dist/index.cjs',
  'dist/index.js',
  'dist/index.d.ts',
  'dist/index.d.cts',
  'dist/changelog/index.d.ts',
  'dist/changelog/index.js',
  'docs/configuration.md',
];

describe('requiredPackEntries', () => {
  it('derives entries from main, module, types and nested exports', () => {
    expect(requiredPackEntries(pkg)).toEqual([
      'dist/index.cjs',
      'dist/index.js',
      'dist/index.d.ts',
      'dist/index.d.cts',
      'dist/changelog/index.d.ts',
      'dist/changelog/index.js',
      'package.json',
    ]);
  });

  it('handles a package without exports and with array targets', () => {
    expect(requiredPackEntries({ main: 'lib/a.js' })).toEqual(['lib/a.js']);
    expect(requiredPackEntries({ exports: { '.': ['./a.js', { default: './b.js' }] } })).toEqual(['a.js', 'b.js']);
    expect(requiredPackEntries({})).toEqual([]);
  });
});

describe('comparePack', () => {
  it('is clean for a complete pack', () => {
    expect(comparePack(COMPLETE, pkg, FORBIDDEN)).toEqual({
      missing: [],
      forbidden: [],
      emptyFilesEntries: [],
      unexpectedTopLevel: [],
    });
  });

  it('flags a missing entry', () => {
    const paths = COMPLETE.filter((p) => p !== 'dist/index.d.cts');
    expect(comparePack(paths, pkg, FORBIDDEN).missing).toEqual(['dist/index.d.cts']);
  });

  it.each(FORBIDDEN)('flags a path under %s', (prefix) => {
    const result = comparePack([...COMPLETE, `${prefix}x.ts`], pkg, FORBIDDEN);
    expect(result.forbidden).toEqual([`${prefix}x.ts`]);
  });

  it('flags an empty files entry', () => {
    const paths = COMPLETE.filter((p) => !p.startsWith('docs/'));
    expect(comparePack(paths, pkg, FORBIDDEN).emptyFilesEntries).toEqual(['docs']);
  });

  it('flags unexpected top-level entries once, and tolerates always-packed files', () => {
    const result = comparePack([...COMPLETE, 'notes.txt', 'notes/a.txt', 'notes/b.txt', 'LICENSE.md'], pkg, FORBIDDEN);
    expect(result.unexpectedTopLevel).toEqual(['notes.txt', 'notes']);
  });

  it('normalises backslashes and matches glob files entries', () => {
    const globPkg = { files: ['dist/**/*.js'], main: 'dist/a.js' };
    expect(comparePack(['package.json', 'dist\\a.js'], globPkg, FORBIDDEN)).toEqual({
      missing: [],
      forbidden: [],
      emptyFilesEntries: [],
      unexpectedTopLevel: [],
    });
    expect(comparePack(['package.json', 'dist/a.map'], globPkg, FORBIDDEN).emptyFilesEntries).toEqual(['dist/**/*.js']);
  });
});

describe('findMissingDistEntries', () => {
  const dirs: string[] = [];
  afterEach(() => {
    for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
    vi.restoreAllMocks();
  });

  it('lists exactly the entry files absent on disk', () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'pack-test-'));
    dirs.push(dir);
    writeFileSync(path.join(dir, 'package.json'), JSON.stringify(pkg));
    mkdirSync(path.join(dir, 'dist/changelog'), { recursive: true });
    for (const file of ['dist/index.cjs', 'dist/index.js', 'dist/index.d.ts', 'dist/changelog/index.js']) {
      writeFileSync(path.join(dir, file), '');
    }
    expect(findMissingDistEntries(dir)).toEqual(['dist/index.d.cts', 'dist/changelog/index.d.ts']);
  });

  it('returns an empty list when everything exists', () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'pack-test-'));
    dirs.push(dir);
    writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ main: 'a.js' }));
    writeFileSync(path.join(dir, 'a.js'), '');
    expect(findMissingDistEntries(dir)).toEqual([]);
  });

  it('spawns nothing: neither module imports child_process or exec.js', async () => {
    const { readFileSync } = await import('node:fs');
    for (const file of ['changelog.js', 'pack.js']) {
      const source = readFileSync(path.join(__dirname, '../../../scripts/lib/release-check', file), 'utf8');
      const specifiers = [...source.matchAll(/from\s+'([^']+)'/g)].map((m) => m[1]);
      for (const spec of specifiers) expect(spec).toMatch(/^node:(fs|path)$/);
    }
  });
});
