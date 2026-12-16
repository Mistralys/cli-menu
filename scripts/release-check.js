#!/usr/bin/env node

/**
 * Release and pre-merge check runner.
 *
 *   node scripts/release-check.js [--json] [--only <ids>] [--skip <ids>] ...
 *   node scripts/release-check.js --help
 *
 * Reports facts as a human table or JSON. Exit codes: 0 clean, 1 a check
 * failed, 2 usage or harness error, 3 no failure but something did not run.
 * The code is set through `process.exitCode`, never `process.exit()`, so a
 * large JSON report on a pipe is flushed completely.
 */

import { mkdirSync, realpathSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const MIN_NODE_MAJOR = 22;

/** @param {string} message */
function usageFailure(message) {
  process.stderr.write(`release-check: ${message}\n`);
  process.exitCode = 2;
}

async function main() {
  const major = Number.parseInt(process.versions.node.split('.')[0] ?? '0', 10);
  if (major < MIN_NODE_MAJOR) {
    usageFailure(`Node.js ${MIN_NODE_MAJOR} or newer is required (running ${process.version}).`);
    return;
  }

  const { createExec } = await import('./lib/exec.js');
  const { isInside, resolveFuture } = await import('./lib/release-check/context.js');
  const { CHECKS } = await import('./lib/release-check/checks/index.js');
  const lib = await import('./lib/release-check/index.js');

  /** @type {import('./lib/release-check/args.js').CliOptions} */
  let options;
  try {
    options = lib.parseCliArgs(process.argv.slice(2), CHECKS);
  } catch (err) {
    if (err instanceof lib.UsageError) {
      usageFailure(`${err.message}\nRun with --help for usage.`);
      return;
    }
    throw err;
  }

  if (options.help) {
    process.stdout.write(lib.usageText());
    return;
  }
  if (options.list) {
    const list = lib.listChecks();
    process.stdout.write(
      options.json ? `${JSON.stringify({ schemaVersion: lib.SCHEMA_VERSION, checks: list }, null, 2)}\n` : lib.formatList(list),
    );
    return;
  }

  const defaultRepo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  const repo = path.resolve(options.repo ?? defaultRepo);

  /** @type {string|undefined} */
  let outputFile;
  if (options.output !== undefined) {
    try {
      outputFile = resolveFuture(options.output);
      if (isInside(realpathSync(repo), outputFile)) {
        usageFailure(`--output ${outputFile} is inside the repository ${repo}; choose a file outside it.`);
        return;
      }
    } catch (err) {
      usageFailure(`Cannot use --output ${options.output}: ${err instanceof Error ? err.message : String(err)}`);
      return;
    }
  }

  /** @type {import('./lib/release-check/report.js').Report} */
  let report;
  try {
    report = await lib.runReleaseCheck({
      exec: createExec(),
      repo,
      mode: options.mode,
      noFetch: options.noFetch,
      scratch: options.scratch,
      only: options.only,
      skip: options.skip,
    });
  } catch (err) {
    if (
      err instanceof lib.HarnessError ||
      err instanceof lib.SelectionError ||
      err instanceof lib.RegistryError
    ) {
      usageFailure(err.message);
    } else {
      usageFailure(`unexpected error: ${err instanceof Error ? (err.stack ?? err.message) : String(err)}`);
    }
    return;
  }

  if (outputFile !== undefined) {
    try {
      mkdirSync(path.dirname(outputFile), { recursive: true });
      writeFileSync(outputFile, lib.toJson(report), 'utf8');
    } catch (err) {
      usageFailure(`Cannot write --output ${outputFile}: ${err instanceof Error ? err.message : String(err)}`);
      return;
    }
  }

  if (options.json) {
    process.stdout.write(lib.toJson(report));
  } else {
    const color = process.stdout.isTTY === true && !process.env.NO_COLOR;
    process.stdout.write(lib.formatReport(report, { color, verbose: options.verbose }));
  }
  process.exitCode = report.exitCode;
}

main().catch((err) => {
  usageFailure(`unexpected error: ${err instanceof Error ? (err.stack ?? err.message) : String(err)}`);
});
