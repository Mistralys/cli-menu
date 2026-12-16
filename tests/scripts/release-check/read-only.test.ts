import { describe, expect, it } from 'vitest';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { listChecks, runReleaseCheck } from '../../../scripts/lib/release-check/index.js';
import { createTempGitRepo, gitOnlyExec } from '../helpers/temp-git-repo.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const SCRIPTS = path.join(ROOT, 'scripts');
const TESTS = path.join(ROOT, 'tests', 'scripts');

function walk(dir: string, ext: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...walk(full, ext));
    else if (entry.name.endsWith(ext)) out.push(full);
  }
  return out;
}

const rel = (base: string, file: string) => path.relative(base, file).split(path.sep).join('/');
const read = (file: string) => readFileSync(file, 'utf8');

/** Every module specifier of a static `import`/`export ... from` or a dynamic `import()`. */
function specifiers(source: string): string[] {
  const found: string[] = [];
  const re = /(?:\bfrom\s*|\bimport\s*\(\s*|^\s*import\s+)(['"])([^'"]+)\1/gm;
  for (const m of source.matchAll(re)) found.push(m[2]);
  return found;
}

describe('scripts static scan', () => {
  const files = walk(SCRIPTS, '.js');

  it('finds the script files', () => {
    expect(files.length).toBeGreaterThan(5);
  });

  it('imports node:child_process only in lib/exec.js', () => {
    const offenders = files.filter((f) => /['"](?:node:)?child_process['"]/.test(read(f))).map((f) => rel(SCRIPTS, f));
    expect(offenders).toEqual(['lib/exec.js']);
  });

  it('passes the git command to run only inside lib/git.js', () => {
    const offenders = files
      .filter((f) => /\brun\w*\(\s*['"`]git['"`]/.test(read(f)))
      .map((f) => rel(SCRIPTS, f))
      .filter((f) => f !== 'lib/git.js');
    expect(offenders).toEqual([]);
  });

  it('keeps git.js independent of exec.js', () => {
    expect(specifiers(read(path.join(SCRIPTS, 'lib', 'git.js'))).filter((s) => /exec(\.js)?$/.test(s))).toEqual([]);
  });

  it('never uses shell: true or a test-runner sniff', () => {
    for (const f of files) {
      const source = read(f);
      expect(/shell\s*:\s*true/.test(source), `${rel(SCRIPTS, f)} uses shell: true`).toBe(false);
      expect(/VITEST/.test(source), `${rel(SCRIPTS, f)} references VITEST`).toBe(false);
    }
  });

  it('calls createExec( only in release-check.js and cli.js', () => {
    const callers = files.filter((f) => /(?<!function\s)\bcreateExec\s*\(/.test(read(f).replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, ''))).map((f) => rel(SCRIPTS, f));
    expect(callers.sort()).toEqual(['cli.js', 'release-check.js']);
  });

  it('limits the tool imports to node: built-ins and modules inside scripts/lib', () => {
    const tool = files.filter((f) => rel(SCRIPTS, f) === 'release-check.js' || rel(SCRIPTS, f).startsWith('lib/'));
    expect(tool.length).toBeGreaterThan(5);
    const lib = path.join(SCRIPTS, 'lib');
    for (const f of tool) {
      for (const spec of specifiers(read(f))) {
        if (spec.startsWith('node:')) continue;
        expect(spec.startsWith('.'), `${rel(SCRIPTS, f)} imports bare package "${spec}"`).toBe(true);
        const target = path.resolve(path.dirname(f), spec);
        expect(
          target === lib || target.startsWith(lib + path.sep),
          `${rel(SCRIPTS, f)} imports "${spec}" outside scripts/lib`,
        ).toBe(true);
      }
    }
  });
});

describe('tests/scripts static scan', () => {
  const files = walk(TESTS, '.ts');
  const self = rel(TESTS, fileURLToPath(import.meta.url));

  it('imports lib/exec.js only from its own test and the temp-repo helper', () => {
    const offenders = files
      .filter((f) => specifiers(read(f)).some((s) => /lib\/exec\.js$/.test(s)))
      .map((f) => rel(TESTS, f))
      .sort();
    expect(offenders).toEqual(['helpers/temp-git-repo.ts', 'lib/exec.test.ts']);
  });

  it('spawns release-check.js only through runCli()', () => {
    const offenders = files
      .filter((f) => /release-check\.js/.test(read(f)) && /\b(?:spawn|spawnSync|execFile|execFileSync|fork)\s*\(/.test(read(f)))
      .map((f) => rel(TESTS, f))
      .filter((f) => f !== 'helpers/temp-git-repo.ts' && f !== self);
    // cli.test.ts spawns only for `--list`/outside-repo cases that runCli() refuses by design.
    expect(offenders).toEqual(['release-check/cli.test.ts']);
  });
});

describe('read-only guarantee', () => {
  /** Read-only git: `GIT_OPTIONAL_LOCKS=0` stops `git status` from refreshing (rewriting) the index itself. */
  function readGit(dir: string, ...args: string[]): string {
    return execFileSync('git', args, {
      cwd: dir,
      encoding: 'utf8',
      env: { ...process.env, GIT_OPTIONAL_LOCKS: '0' },
    }).trim();
  }

  function snapshot(repo: { dir: string; git: (...a: string[]) => string }) {
    const refs = readGit(repo.dir, 'for-each-ref', '--format=%(refname) %(objectname)')
      .split('\n')
      .filter((line) => !line.startsWith('refs/remotes/'))
      .join('\n');
    return {
      refs,
      head: readGit(repo.dir, 'rev-parse', 'HEAD'),
      status: readGit(repo.dir, 'status', '--porcelain=v1'),
      indexMtime: statSync(path.join(repo.dir, '.git', 'index')).mtimeMs,
    };
  }

  it('leaves refs, working tree status and the index untouched after all git-only checks', async () => {
    const repo = createTempGitRepo();
    repo.commit('Release 1.1.0', {
      'package.json': JSON.stringify({ name: 'p', version: '1.1.0' }),
      'CHANGELOG.md': '# Changelog\n\n## v1.1.0\n\n- Old\n',
    });
    repo.git('tag', 'v1.1.0');
    repo.push('main');
    repo.git('checkout', '-b', 'feature');
    repo.commit('Feature work', { 'src/a.ts': 'export const a = 1;\n' });
    repo.write({ 'untracked.txt': 'x\n' });

    const gitOnly = listChecks().filter((c) => c.needs.includes('git') && !c.needs.includes('npm') && c.requires === null);
    expect(gitOnly.length).toBeGreaterThan(5);

    const before = snapshot(repo);
    for (const mode of ['pre-merge', 'release'] as const) {
      const only = gitOnly.filter((c) => c.modes.includes(mode)).map((c) => c.id);
      const scratch = mkdtempSync(path.join(realpathSync(tmpdir()), 'readonly-scratch-'));
      const report = await runReleaseCheck({ exec: gitOnlyExec() as never, repo: repo.dir, mode, scratch, only });
      expect(report.results.map((r) => r.id).sort()).toEqual([...only].sort());
    }
    expect(snapshot(repo)).toEqual(before);
  });
});
