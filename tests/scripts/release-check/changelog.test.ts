import { describe, expect, it, afterEach } from 'vitest';
import { mkdtempSync, mkdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import {
  bumpKind,
  classifyPreMergeHeading,
  compareSemver,
  parseSemver,
  parseTopEntry,
  readTopEntry,
} from '../../../scripts/lib/release-check/changelog.js';

const root = path.join(__dirname, '../../..');
const read = (rel: string) => readFileSync(path.join(root, rel), 'utf8');

describe('parseSemver', () => {
  it('parses with and without a leading v', () => {
    expect(parseSemver('1.2.3')).toEqual({ major: 1, minor: 2, patch: 3, prerelease: null });
    expect(parseSemver('v1.2.3')).toEqual({ major: 1, minor: 2, patch: 3, prerelease: null });
    expect(parseSemver('1.2.3-rc.1')?.prerelease).toEqual(['rc', '1']);
    expect(parseSemver('1.2.3+build.5')?.prerelease).toBeNull();
  });

  it.each(['', '1.2', 'a.b.c', '1.2.3.4', 'v', '1.2.x'])('returns null for %j', (text) => {
    expect(parseSemver(text)).toBeNull();
  });
});

describe('compareSemver', () => {
  it.each([
    ['1.10.0', '1.9.0', 1],
    ['1.9.0', '1.10.0', -1],
    ['1.2.3', 'v1.2.3', 0],
    ['2.0.0', '1.99.99', 1],
    ['1.2.3-rc.1', '1.2.3', -1],
    ['1.2.3', '1.2.3-rc.1', 1],
    ['1.2.3-rc.2', '1.2.3-rc.10', -1],
    ['1.2.3-alpha', '1.2.3-alpha.1', -1],
    ['1.2.3-1', '1.2.3-alpha', -1],
  ])('compares %s with %s as %i', (a, b, expected) => {
    expect(compareSemver(a, b)).toBe(expected);
  });

  it('returns null when either side is invalid', () => {
    expect(compareSemver('x', '1.0.0')).toBeNull();
    expect(compareSemver('1.0.0', '')).toBeNull();
  });
});

describe('bumpKind', () => {
  it.each([
    ['1.2.3', '2.0.0', 'major'],
    ['1.2.3', '1.3.0', 'minor'],
    ['1.2.3', '1.2.4', 'patch'],
    ['1.2.3', '1.2.3', 'none'],
    ['1.2.3', '1.2.2', 'none'],
    ['1.2.3-rc.1', '1.2.3', 'patch'],
  ])('%s -> %s is %s', (from, to, expected) => {
    expect(bumpKind(from, to)).toBe(expected);
  });

  it('returns null for unparsable input', () => {
    expect(bumpKind('x', '1.0.0')).toBeNull();
  });
});

describe('parseTopEntry', () => {
  it('parses the existing basic, bracket and crlf fixtures', () => {
    expect(parseTopEntry(read('fixtures/changelogs/basic.md'))).toMatchObject({ wip: false, summary: false });
    const bracket = parseTopEntry(read('fixtures/changelogs/bracket-format.md'));
    expect(bracket).toMatchObject({ version: '1.5.2', title: 'Bracket Format Entry', wip: false });
    expect(bracket?.changeLines).toEqual(['- Feature A added', '- Bug B fixed']);
    const crlf = parseTopEntry(read('fixtures/changelogs/crlf.md'));
    expect(crlf).toMatchObject({ version: '2.1.0', title: 'CRLF Test Entry' });
    expect(crlf?.changeLines).toHaveLength(2);
  });

  it('detects the WIP marker and no summary', () => {
    const entry = parseTopEntry(read('fixtures/release-check/changelog-wip.md'));
    expect(entry).toMatchObject({ version: '1.3.0', title: '', wip: true, summary: false });
    expect(entry?.changeLines).toEqual(['- Menu: Added a thing.', '- Docs: Fixed a typo.']);
  });

  it('detects a finalized entry with a summary', () => {
    const entry = parseTopEntry(read('fixtures/release-check/changelog-finalized.md'));
    expect(entry).toMatchObject({ version: '1.3.0', title: 'Finalized Title', wip: false, summary: true });
    expect(entry?.changeLines).toEqual(['- Menu: Added a thing.']);
  });

  it('detects an unfinalized entry (no marker, no summary)', () => {
    expect(parseTopEntry(read('fixtures/release-check/changelog-unfinalized.md'))).toMatchObject({
      wip: false,
      summary: false,
    });
  });

  it('returns null without a version heading', () => {
    expect(parseTopEntry(read('fixtures/release-check/changelog-no-heading.md'))).toBeNull();
  });

  it('handles CRLF line endings for marker and summary', () => {
    const crlf = (s: string) => s.replace(/\n/g, '\r\n');
    expect(parseTopEntry(crlf(read('fixtures/release-check/changelog-wip.md')))).toMatchObject({ wip: true, summary: false });
    expect(parseTopEntry(crlf(read('fixtures/release-check/changelog-finalized.md')))).toMatchObject({ wip: false, summary: true });
  });

  it('accepts heading variants', () => {
    expect(parseTopEntry('## v1.0.0\n\n- a\n')).toMatchObject({ version: '1.0.0', title: '' });
    expect(parseTopEntry('## [1.0.0]\n- a\n')?.version).toBe('1.0.0');
    expect(parseTopEntry('## v1.0.0 - A - B\n- a\n')?.title).toBe('A - B');
    expect(parseTopEntry('## v1.0.0 – En Dash\n- a\n')?.title).toBe('En Dash');
  });

  it('ignores blockquotes and subheadings when looking for a summary, and stops at the next entry', () => {
    const text = '# Changelog\n\n## v2.0.0 - T\n\n> note\n\n### Added\n\n- a\n\n## v1.0.0 - Old\n\nPlain summary of the old entry.\n';
    expect(parseTopEntry(text)).toMatchObject({ version: '2.0.0', summary: false, changeLines: ['- a'] });
  });
});

describe('readTopEntry', () => {
  const dirs: string[] = [];
  afterEach(() => {
    for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
  });

  it('reads a real file', () => {
    const result = readTopEntry(path.join(root, 'fixtures/release-check/changelog-wip.md'));
    expect(result.status).toBe('ok');
  });

  it('reports no-heading', () => {
    expect(readTopEntry(path.join(root, 'fixtures/release-check/changelog-no-heading.md'))).toEqual({ status: 'no-heading' });
  });

  it('reports unreadable for a directory in place of the file and for a missing file', () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'changelog-test-'));
    dirs.push(dir);
    mkdirSync(path.join(dir, 'CHANGELOG.md'));
    expect(readTopEntry(path.join(dir, 'CHANGELOG.md')).status).toBe('unreadable');
    expect(readTopEntry(path.join(dir, 'missing.md')).status).toBe('unreadable');
  });
});

describe('classifyPreMergeHeading', () => {
  it.each([
    [{ wip: true, summary: false, ahead: true }, 'wip-ahead'],
    [{ wip: true, summary: true, ahead: true }, 'wip-ahead'],
    [{ wip: false, summary: true, ahead: true }, 'finalized-ahead'],
    [{ wip: false, summary: false, ahead: true }, 'unfinalized'],
    [{ wip: true, summary: true, ahead: false }, 'not-ahead'],
    [{ wip: false, summary: false, ahead: false }, 'not-ahead'],
  ])('%j -> %s', (facts, row) => {
    expect(classifyPreMergeHeading(facts)).toBe(row);
  });
});
