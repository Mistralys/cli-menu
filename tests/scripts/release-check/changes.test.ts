import { describe, expect, it } from 'vitest';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  SIGINT_PATTERN,
  classifyPath,
  collectChanges,
  diffPackageJsonFields,
  findProcessExitCalls,
  lineHits,
  mirrorTestPath,
} from '../../../scripts/lib/release-check/changes.js';
import { createGit } from '../../../scripts/lib/git.js';
import { createTempGitRepo, gitOnlyExec } from '../helpers/temp-git-repo.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');

describe('findProcessExitCalls', () => {
  it('hits code lines', () => {
    const text = ['const a = 1;', 'process.exit(1);', '  if (x) process.exit (2);'].join('\n');
    expect(findProcessExitCalls(text, 'src/a.ts')).toEqual([
      { file: 'src/a.ts', line: 2, text: 'process.exit(1);' },
      { file: 'src/a.ts', line: 3, text: '  if (x) process.exit (2);' },
    ]);
  });

  it('ignores comment lines', () => {
    const text = [' * never calls process.exit()', '// process.exit(1)', '   /* process.exit( */'].join('\n');
    expect(findProcessExitCalls(text, 'x.ts')).toEqual([]);
  });

  it.each(['src/runners.ts', 'src/create-menu.ts'])('finds no call in %s', (file) => {
    expect(findProcessExitCalls(readFileSync(path.join(ROOT, file), 'utf8'), file)).toEqual([]);
  });
});

describe('classifyPath', () => {
  it.each([
    ['src/menu/interactive.ts', 'src'],
    ['tests/menu/interactive.test.ts', 'tests'],
    ['docs/agents/project-manifest/api-surface.md', 'manifestDocs'],
    ['docs/configuration.md', 'docs'],
    ['docs/agents/plans/x/plan.md', 'docs'],
    ['CHANGELOG.md', 'changelog'],
    ['package.json', 'packageJson'],
    ['scripts/lib/git.js', 'tooling'],
    ['.github/workflows/ci.yml', 'tooling'],
    ['.claude/skills/release-check/SKILL.md', 'tooling'],
    ['tsup.config.ts', 'tooling'],
    ['README.md', 'other'],
  ])('%s is %s', (file, group) => {
    expect(classifyPath(file)).toBe(group);
  });
});

describe('lineHits, mirrorTestPath, diffPackageJsonFields', () => {
  it('returns line numbers and lines for the SIGINT pattern', () => {
    const text = ['a', "process.on('SIGINT', h);", 'b', 'process.off("x")', 'restoreTerminal();'].join('\n');
    expect(lineHits(text, SIGINT_PATTERN)).toEqual([
      { line: 2, text: "process.on('SIGINT', h);" },
      { line: 4, text: 'process.off("x")' },
      { line: 5, text: 'restoreTerminal();' },
    ]);
  });

  it('is stable with a global regular expression', () => {
    expect(lineHits('a\na', /a/g)).toHaveLength(2);
  });

  it('maps nested src paths to tests paths', () => {
    expect(mirrorTestPath('src/menu/interactive.ts')).toBe('tests/menu/interactive.test.ts');
    expect(mirrorTestPath('src/parser.ts')).toBe('tests/parser.test.ts');
    expect(() => mirrorTestPath('lib/a.ts')).toThrow(TypeError);
  });

  it('flags exports and dependencies changes', () => {
    const base = JSON.stringify({ name: 'a', exports: { '.': './a.js' }, version: '1.0.0' });
    const head = JSON.stringify({
      name: 'a',
      exports: { '.': './b.js' },
      version: '1.0.0',
      dependencies: { x: '1' },
    });
    expect(diffPackageJsonFields(base, head)).toEqual([
      { field: 'exports', change: 'changed' },
      { field: 'dependencies', change: 'added' },
    ]);
    expect(diffPackageJsonFields(head, base)).toContainEqual({ field: 'dependencies', change: 'removed' });
    expect(diffPackageJsonFields(base, base)).toEqual([]);
  });
});

describe('collectChanges', () => {
  function setup() {
    const repo = createTempGitRepo();
    repo.commit('base', {
      'package.json': JSON.stringify({ name: 'p', version: '1.0.0' }),
      'src/a.ts': 'export const a = 1;\n',
      'src/gone.ts': "process.on('SIGINT', () => {});\n",
      'src/menu/m.ts': 'export const m = 1;\n',
      'tests/a.test.ts': 'a\n',
    });
    repo.push('main');
    repo.git('checkout', '-b', 'feature');
    repo.git('rm', '-q', 'src/gone.ts');
    repo.commit('feature', {
      'package.json': JSON.stringify({ name: 'p', version: '1.1.0', dependencies: { x: '1' } }),
      'src/a.ts': "export const a = 2;\nprocess.on('SIGINT', h);\n",
      'src/menu/m.ts': 'export const m = 2;\n',
      'src/b.ts': 'export const b = 1;\n',
      'tests/a.test.ts': 'a2\n',
      'docs/agents/project-manifest/x.md': 'x\n',
    });
    return repo;
  }

  async function contextWithSpy(dir: string) {
    const exec = gitOnlyExec();
    const calls: string[][] = [];
    const git = createGit({ run: exec.run, repo: dir });
    const spy = {
      ...git,
      changedFiles: (b: string) => {
        calls.push(['diff', b]);
        return git.changedFiles(b);
      },
    };
    return { ctx: { git: spy } as never, calls };
  }

  it('derives one fact set and runs one diff per base for several consumers', async () => {
    const repo = setup();
    const { ctx, calls } = await contextWithSpy(repo.dir);
    const [one, two] = await Promise.all([collectChanges(ctx, 'origin/main'), collectChanges(ctx, 'origin/main')]);
    await collectChanges(ctx, 'origin/main');
    expect(one).toBe(two);
    expect(calls).toHaveLength(1);
    await collectChanges(ctx, 'main');
    expect(calls).toHaveLength(2);

    expect(one.groups.src.sort()).toEqual(['src/a.ts', 'src/b.ts', 'src/gone.ts', 'src/menu/m.ts']);
    expect(one.groups.manifestDocs).toEqual(['docs/agents/project-manifest/x.md']);
    expect(one.packageJsonChanges.map((c) => c.field).sort()).toEqual(['dependencies', 'version']);
  });

  it('reports mirror tests as changed, unchanged or missing and skips deleted files', async () => {
    const repo = setup();
    const { ctx } = await contextWithSpy(repo.dir);
    const changes = await collectChanges(ctx, 'origin/main');
    expect(changes.mirrorTests['src/a.ts']).toEqual({ path: 'tests/a.test.ts', exists: true, changed: true });
    expect(changes.mirrorTests['src/b.ts']).toEqual({ path: 'tests/b.test.ts', exists: false, changed: false });
    expect(changes.mirrorTests['src/menu/m.ts'].changed).toBe(false);
    expect(changes.lineHits['src/a.ts']).toEqual([{ line: 2, text: "process.on('SIGINT', h);" }]);
    expect(changes.lineHits['src/b.ts']).toEqual([]);
    expect(changes.lineHits).not.toHaveProperty('src/gone.ts');
    expect(changes.mirrorTests).not.toHaveProperty('src/gone.ts');
  });

  it('shows an unchanged existing mirror test as unchanged', async () => {
    const repo = setup();
    repo.commit('more', { 'src/a.ts': 'export const a = 3;\n' });
    repo.git('checkout', '-q', '-B', 'other', 'main');
    repo.commit('only src', { 'src/a.ts': 'export const a = 9;\n' });
    const { ctx } = await contextWithSpy(repo.dir);
    const changes = await collectChanges(ctx, 'origin/main');
    expect(changes.mirrorTests['src/a.ts']).toEqual({ path: 'tests/a.test.ts', exists: true, changed: false });
  });
});

describe('collectChanges with a renamed src file', () => {
  it('lists an R-status src file in neither lineHits nor mirrorTests (pinned behaviour)', async () => {
    const repo = createTempGitRepo();
    const body = "export const moved = 1;\nprocess.on('SIGINT', h);\nexport const x = 2;\n";
    repo.commit('base', { 'src/old.ts': body });
    repo.push('main');
    repo.git('checkout', '-b', 'feature');
    repo.git('mv', 'src/old.ts', 'src/renamed.ts');
    repo.git('commit', '-q', '-m', 'rename');
    const git = createGit({ run: gitOnlyExec().run, repo: repo.dir });
    const changes = await collectChanges({ git } as never, 'origin/main');
    const file = changes.files.find((f) => f.path === 'src/renamed.ts');
    expect(file?.status).toBe('R');
    expect(changes.groups.src).toContain('src/renamed.ts');
    expect(changes.lineHits).not.toHaveProperty('src/renamed.ts');
    expect(changes.mirrorTests).not.toHaveProperty('src/renamed.ts');
  });
});

describe('policy stays out of the tool', () => {
  function jsFiles(dir: string): string[] {
    return readdirSync(dir).flatMap((name) => {
      const full = path.join(dir, name);
      return statSync(full).isDirectory() ? jsFiles(full) : full.endsWith('.js') ? [full] : [];
    });
  }

  it('has no interactive-module list, public-surface list or manifest mapping in scripts/lib', () => {
    for (const file of jsFiles(path.join(ROOT, 'scripts', 'lib'))) {
      const text = readFileSync(file, 'utf8');
      expect(text, file).not.toMatch(/enterRawMode|emitKeypressEvents/);
      expect(text, file).not.toMatch(/src\/index\.ts|src\/types\.ts/);
      expect(text, file).not.toMatch(/api-surface\.md|data-flows\.md/);
    }
  });
});
