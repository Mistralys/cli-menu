/**
 * CLI menu for @mistralys/cli-menu project operations.
 *
 * Dogfoods the library itself: imports `createMenu` from the built `dist/`
 * output and wires up developer-facing commands (pre-release checks, test,
 * build, etc.).
 *
 * The release checks themselves are not implemented here: `release-check`,
 * `verify-dist` and `git-status` delegate to the standalone tool in
 * `scripts/release-check.js` (library code in `scripts/lib/`), so the menu,
 * `npm run release-check`, CI and the release-check skill share one
 * implementation.
 *
 * Usage:
 *   node scripts/cli.js                  # interactive menu (TTY)
 *   node scripts/cli.js release-check    # run the release-check tool and show its report
 *   node scripts/cli.js typecheck        # run TypeScript type check
 *   node scripts/cli.js test             # run test suite
 *   node scripts/cli.js build            # build dist/ output
 *   node scripts/cli.js verify-dist      # list package entry files missing on disk
 *   node scripts/cli.js git-status       # show uncommitted changes
 *   node scripts/cli.js help             # show all commands
 */

import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const __dirname = fileURLToPath(new URL('.', import.meta.url));
const ROOT = join(__dirname, '..');

// ---------------------------------------------------------------------------
// Import from own dist/ — a fresh build is required before first use.
// ---------------------------------------------------------------------------

const distIndex = join(ROOT, 'dist', 'index.js');
if (!existsSync(distIndex)) {
  process.stderr.write(
    'Error: dist/ not found. Run `npm run build` before using this menu.\n',
  );
  process.exit(1);
}

const {
  createMenu,
  checkNodeVersion,
  sh,
  NPM,
  C,
  log,
  waitForKey,
} = await import(pathToFileURL(distIndex).href);

const { readPackageVersion } = await import(
  pathToFileURL(join(ROOT, 'dist', 'changelog', 'index.js')).href
);

// The tool modules are imported dynamically, after the dist/ guard above, so
// a missing build is reported before anything else is loaded.
const { createExec } = await import('./lib/exec.js');
const { createGit } = await import('./lib/git.js');
const { runReleaseCheck: runToolReleaseCheck, formatReport } = await import(
  './lib/release-check/index.js'
);
const { findMissingDistEntries } = await import('./lib/release-check/pack.js');

const exec = createExec();
const git = createGit({ run: exec.run, repo: ROOT });

// ---------------------------------------------------------------------------
// npm steps (typecheck, test, build) stay on the library's `sh()` helper
// ---------------------------------------------------------------------------

/**
 * Run an npm script under a heading and print a one-line result.
 *
 * @param {string} heading
 * @param {string} label
 * @param {string[]} args npm arguments
 * @param {string} okDetail
 * @returns {boolean}
 */
function runNpmStep(heading, label, args, okDetail) {
  log(`\n${C.bold(heading)}`);
  const code = sh(NPM, args, { cwd: ROOT });
  const ok = code === 0;
  log(`  ${ok ? C.green('✓') : C.red('✗')} ${label} — ${ok ? okDetail : `exit code ${code}`}`);
  return ok;
}

function checkTypecheck() {
  return runNpmStep('TypeScript type check', 'typecheck', ['run', 'typecheck'], 'no errors');
}

function checkTest() {
  return runNpmStep('Test suite', 'tests', ['test'], 'all tests passed');
}

function checkBuild() {
  return runNpmStep('Build', 'build', ['run', 'build'], 'dist/ produced');
}

// ---------------------------------------------------------------------------
// Delegating commands
// ---------------------------------------------------------------------------

async function releaseCheckCommand() {
  try {
    const report = await runToolReleaseCheck({ exec, repo: ROOT });
    log(formatReport(report, { color: Boolean(process.stdout.isTTY) }));
  } catch (err) {
    log(C.red(`  release-check failed: ${err instanceof Error ? err.message : String(err)}`));
  }
  await waitForKey();
}

function verifyDistCommand() {
  log(`\n${C.bold('Verify dist output')}`);
  try {
    const missing = findMissingDistEntries(ROOT);
    if (missing.length === 0) {
      log(`  ${C.green('✓')} all package entry files present`);
    } else {
      for (const entry of missing) log(`  ${C.red('✗')} ${entry} — missing`);
    }
  } catch (err) {
    log(C.red(`  Cannot verify dist: ${err instanceof Error ? err.message : String(err)}`));
  }
}

async function gitStatusCommand() {
  log(`\n${C.bold('Git working tree')}`);
  try {
    const { entries } = await git.readWorkingTreeStatus();
    if (entries.length === 0) {
      log(`  ${C.green('✓')} working tree clean`);
    } else {
      log(`  ${C.red('✗')} uncommitted changes:`);
      for (const e of entries) log(`    ${e.status} ${e.path}`);
    }
  } catch (err) {
    log(C.red(`  git status failed: ${err instanceof Error ? err.message : String(err)}`));
  }
}

// ---------------------------------------------------------------------------
// Menu definition
// ---------------------------------------------------------------------------

const menu = createMenu({
  name: '@mistralys/cli-menu',
  banner: [
    '',
    C.bold('  @mistralys/cli-menu'),
    C.dim('  Developer CLI'),
    '',
  ],
  version: () => readPackageVersion(ROOT),
  workspaceRoot: ROOT,
  preflightChecks: [() => checkNodeVersion()],
  commands: [
    // --- Release ---
    {
      id: 'release-check',
      key: 'r',
      label: 'Release Check',
      category: 'Release',
      description: 'Run the release-check tool and show its report',
      run: () => releaseCheckCommand(),
    },

    // --- Development ---
    {
      id: 'typecheck',
      key: 't',
      label: 'Type Check',
      category: 'Development',
      description: 'Run TypeScript type check (tsc --noEmit)',
      run: () => { checkTypecheck(); },
    },
    {
      id: 'test',
      key: 'e',
      label: 'Test Suite',
      category: 'Development',
      description: 'Run all Vitest tests',
      run: () => { checkTest(); },
    },
    {
      id: 'build',
      key: 'b',
      label: 'Build',
      category: 'Development',
      description: 'Build dist/ output via tsup',
      run: () => { checkBuild(); },
    },

    // --- Info ---
    {
      id: 'verify-dist',
      key: 'v',
      label: 'Verify Dist',
      category: 'Info',
      description: 'Check that all expected dist output files exist',
      run: () => { verifyDistCommand(); },
    },
    {
      id: 'git-status',
      key: 'g',
      label: 'Git Status',
      category: 'Info',
      description: 'Check if the Git working tree is clean',
      run: () => gitStatusCommand(),
    },
  ],
});

const exitCode = await menu.run(process.argv.slice(2));
process.exit(exitCode);
