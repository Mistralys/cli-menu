import { describe, it, expect } from 'vitest';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { CHECKS } from '../../../scripts/lib/release-check/checks/index.js';
import { createTempGitRepo, runCli } from '../helpers/temp-git-repo.js';

const CLI = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../scripts/release-check.js');

function outsideDir(): string {
  return mkdtempSync(path.join(realpathSync(tmpdir()), 'release-check-out-'));
}

describe('release-check CLI', () => {
  it('lists every check as JSON outside a git repository', () => {
    const cwd = outsideDir();
    const result = spawnSync(process.execPath, [CLI, '--list', '--json'], { cwd, encoding: 'utf8' });
    expect(result.status).toBe(0);
    const parsed = JSON.parse(result.stdout);
    expect(parsed.schemaVersion).toBe(1);
    expect(parsed.checks.map((c: any) => c.id)).toEqual(CHECKS.map((c) => c.id));
    expect(Object.keys(parsed.checks[0])).toEqual(['id', 'step', 'title', 'kind', 'modes', 'requires', 'needs']);
  });

  it('prints usage for --help', () => {
    const repo = createTempGitRepo({ origin: false });
    const r = runCli(repo.dir, ['--help']);
    expect(r.status).toBe(0);
    expect(r.stdout).toContain('--no-fetch');
  });

  it('exits 2 for an unknown flag, an unknown id and a mode-foreign id', () => {
    const repo = createTempGitRepo({ origin: false });
    expect(runCli(repo.dir, ['--bogus']).status).toBe(2);
    expect(runCli(repo.dir, ['--only', 'Z9']).status).toBe(2);
    const foreign = runCli(repo.dir, ['--only', 'R1', '--mode', 'pre-merge', '--no-fetch', '--scratch', outsideDir()]);
    expect(foreign.status).toBe(2);
    expect(foreign.stdout).toBe('');
  });

  it('exits 2 on a detached HEAD with a mode-specific selection, and runs shared checks without a mode', () => {
    const repo = createTempGitRepo({ origin: false });
    repo.git('checkout', '--detach');
    const scratch = outsideDir();
    const blocked = runCli(repo.dir, ['--only', 'M4', '--no-fetch', '--scratch', scratch]);
    expect(blocked.status).toBe(2);
    expect(blocked.stderr).toContain('detached HEAD: pass --mode');
    const shared = runCli(repo.dir, ['--only', 'S3', '--skip', 'S3', '--no-fetch', '--scratch', scratch]);
    expect(shared.status).toBe(3);
    expect(shared.stdout).toContain('NOT RUN (skipped)');
  });

  it('exits 2 when the directory is not a git repository', () => {
    const dir = outsideDir();
    const r = runCli(dir, ['--only', 'S3', '--skip', 'S3', '--no-fetch', '--scratch', outsideDir()]);
    expect(r.status).toBe(2);
  });

  it('exits 0 for a passing selection and writes JSON with --output', () => {
    const repo = createTempGitRepo({ origin: false });
    repo.git('checkout', '-b', 'feature-x');
    const out = outsideDir();
    const file = path.join(out, 'nested', 'report.json');
    const r = runCli(repo.dir, ['--only', 'M4', '--no-fetch', '--json', '--scratch', out, '--output', file]);
    expect(r.status).toBe(0);
    const fromStdout = JSON.parse(r.stdout);
    expect(fromStdout.schemaVersion).toBe(1);
    expect(fromStdout.context.mode).toBe('pre-merge');
    expect(fromStdout.exitCode).toBe(0);
    expect(JSON.parse(readFileSync(file, 'utf8'))).toEqual(fromStdout);
  });

  it('uses --scratch as the log directory and --verbose adds evidence', () => {
    const repo = createTempGitRepo({ origin: false });
    repo.git('checkout', '-b', 'feature-x');
    const scratch = outsideDir();
    const r = runCli(repo.dir, ['--only', 'M4', '--no-fetch', '--verbose', '--scratch', scratch]);
    expect(r.stdout).toContain(`Logs: ${scratch}`);
    expect(r.stdout).toContain('evidence:');
    expect(r.stdout).not.toMatch(/READY|ACCEPTED/);
  });

  it('refuses --output and --scratch inside the repository', () => {
    const repo = createTempGitRepo({ origin: false });
    const insideOut = path.join(repo.dir, 'report.json');
    const a = runCli(repo.dir, ['--only', 'M4', '--mode', 'pre-merge', '--no-fetch', '--output', insideOut]);
    expect(a.status).toBe(2);
    expect(existsSync(insideOut)).toBe(false);
    const b = runCli(repo.dir, ['--only', 'M4', '--mode', 'pre-merge', '--no-fetch', '--scratch', path.join(repo.dir, 'scratch')]);
    expect(b.status).toBe(2);
  });

  it('exits 2 naming --scratch for an empty or blank value', () => {
    const repo = createTempGitRepo({ origin: false });
    for (const value of ['', '   ']) {
      const r = runCli(repo.dir, ['--only', 'M4', '--mode', 'pre-merge', '--no-fetch', '--scratch', value]);
      expect(r.status).toBe(2);
      expect(`${r.stdout}${r.stderr}`).toContain('--scratch');
    }
  });

  it('exits 3 when a selected check is skipped', () => {
    const repo = createTempGitRepo({ origin: false });
    const r = runCli(repo.dir, ['--only', 'M4', '--skip', 'M4', '--mode', 'pre-merge', '--no-fetch', '--scratch', outsideDir()]);
    expect(r.status).toBe(3);
  });
});
