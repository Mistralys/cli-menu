import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const cli = readFileSync(path.join(ROOT, 'scripts', 'cli.js'), 'utf8');
const pkg = JSON.parse(readFileSync(path.join(ROOT, 'package.json'), 'utf8'));

/** Source with comments removed, so prose in the header cannot satisfy or break a scan. */
const code = cli.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');

const REMOVED_HELPERS = [
  'capture',
  'printCheck',
  'semverCompare',
  'checkDistOutput',
  'checkChangelogVersionAhead',
  'checkTagGap',
  'checkGitClean',
  'runReleaseCheck',
];

/** The `run:` body of a menu command, found by its id. */
function commandRun(id: string): string {
  const match = new RegExp(`id:\\s*'${id}'[\\s\\S]*?run:\\s*([^\\n]*)`).exec(code);
  if (match === null) throw new Error(`command ${id} not found`);
  return match[1];
}

describe('scripts/cli.js delegation', () => {
  it.each(REMOVED_HELPERS)('defines no local %s', (name) => {
    expect(new RegExp(`function\\s+${name}\\s*\\(`).test(code)).toBe(false);
    expect(new RegExp(`const\\s+${name}\\s*=`).test(code)).toBe(false);
  });

  it('has no child_process import and no execSync', () => {
    expect(/child_process/.test(code)).toBe(false);
    expect(/\bexecSync\b/.test(code)).toBe(false);
  });

  it('imports the tool entry points', () => {
    expect(code).toMatch(/runReleaseCheck:\s*runToolReleaseCheck[\s\S]*?\.\/lib\/release-check\/index\.js/);
    expect(code).toMatch(/createGit[\s\S]*?\.\/lib\/git\.js/);
    expect(code).toMatch(/findMissingDistEntries/);
  });

  it('points the npm script at the tool', () => {
    expect(pkg.scripts['release-check']).toBe('node scripts/release-check.js');
  });

  it('calls checkNodeVersion() without an argument and createExec() once', () => {
    expect(code).toMatch(/checkNodeVersion\(\)/);
    expect(code).not.toMatch(/checkNodeVersion\(\s*\d/);
    expect(code.match(/\bcreateExec\s*\(/g)).toHaveLength(1);
  });

  it('wires the delegating commands to the tool', () => {
    expect(commandRun('release-check')).toContain('releaseCheckCommand');
    expect(commandRun('verify-dist')).toContain('verifyDistCommand');
    expect(commandRun('git-status')).toContain('gitStatusCommand');
    expect(code).toMatch(/runToolReleaseCheck\(\{\s*exec,\s*repo:\s*ROOT/);
    expect(code).toMatch(/formatReport\(report/);
    expect(code).toMatch(/waitForKey\(\)/);
    expect(code).toMatch(/findMissingDistEntries\(ROOT\)/);
    expect(code).toMatch(/git\.readWorkingTreeStatus\(\)/);
  });

  it('keeps typecheck, test and build on sh(NPM, ...)', () => {
    expect(code).toMatch(/sh\(NPM,\s*args/);
    expect(code).toMatch(/runNpmStep\([^)]*\['run',\s*'typecheck'\]/);
    expect(code).toMatch(/runNpmStep\([^)]*\['test'\]/);
    expect(code).toMatch(/runNpmStep\([^)]*\['run',\s*'build'\]/);
  });

  it('documents release-check as delegating in the header usage block', () => {
    const header = cli.slice(0, cli.indexOf('import '));
    expect(header).toMatch(/release-check[^\n]*tool/);
    expect(header).not.toMatch(/tag gap|version ahead|working tree clean/i);
  });
});
