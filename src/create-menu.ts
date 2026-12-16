import { parseArgs, parseFlags } from './parser.js';
import { printCommandHelp, printHelp, printHelpJson } from './help.js';
import { PreflightError } from './preflight.js';
import { showInteractiveMenu } from './menu/index.js';
import { runSetup } from './setup/index.js';
import { suggestSimilar } from './suggest.js';
import { resolveVersion } from './version.js';
import type { Command, MenuConfig } from './types.js';

// ---------------------------------------------------------------------------
// Internal helpers
// ---------------------------------------------------------------------------

/**
 * Validate that every `Command` with a non-null `key` has exactly one character.
 *
 * Called on construction so misconfigured menus fail immediately rather than
 * producing silent hotkey collisions or impossible-to-trigger keys at runtime.
 *
 * @throws {Error} When any `Command.key` has a length other than 1.
 */
function validateCommandKeys(config: MenuConfig): void {
  for (const cmd of config.commands) {
    if (cmd.key !== null && cmd.key.length !== 1) {
      throw new Error(
        `Command "${cmd.id}" has an invalid key "${cmd.key}" (${cmd.key.length} characters). ` +
          `Command.key must be exactly one character or null.`,
      );
    }
  }
}

/**
 * Every name that can be typed as a command: the registered commands that are
 * listed in help, the built-in `help`, and `setup` when it is auto-wired.
 */
function knownCommandNames(config: MenuConfig): string[] {
  const names = config.commands.filter((c) => !c.helpHidden).map((c) => c.id);
  names.push('help');
  if (config.setupComponents !== undefined) {
    names.push('setup');
  }
  return [...new Set(names)];
}

/**
 * Build the stderr message for a command name that does not exist, with
 * "did you mean" suggestions and a pointer to `help`.
 */
function unknownCommandMessage(config: MenuConfig, name: string): string {
  let message = `Unknown command: ${name}\n`;
  const suggestions = suggestSimilar(name, knownCommandNames(config));
  if (suggestions.length > 0) {
    message += `Did you mean: ${suggestions.join(', ')}?\n`;
  }
  return message + `Run 'help' to list available commands.\n`;
}

/** True when the flag list asks for help (`--help` or `-h`). */
function asksForHelp(flags: string[]): boolean {
  return flags.includes('--help') || flags.includes('-h');
}

/**
 * Render help according to the flags of a `help` request.
 *
 * - `help` → the command listing; `help <id>` → that command's details.
 * - `--json` (with or without `<id>`) → machine-readable output.
 *
 * @returns `0`, or `1` when `<id>` names no command.
 */
function runHelp(config: MenuConfig, flags: string[]): number {
  const { values, positionals } = parseFlags(flags);
  const json = values['json'] === true || values['json'] === 'true';
  const targetId = positionals[0];

  // `help help` is the plain listing, which already documents the help forms.
  let target: Command | undefined;
  if (targetId !== undefined && targetId !== 'help') {
    target = config.commands.find((c) => c.id === targetId);
    if (target === undefined) {
      process.stderr.write(unknownCommandMessage(config, targetId));
      return 1;
    }
  }

  if (json) {
    printHelpJson(config.commands, config, target);
  } else if (target !== undefined) {
    printCommandHelp(target);
  } else {
    printHelp(config.commands, config);
  }
  return 0;
}

/**
 * Run a command handler for direct-mode dispatch and translate its outcome
 * into an exit code: a returned integer is used as-is, anything else that
 * returns normally is `0`, a non-integer number is `1`.
 *
 * A thrown error or rejection becomes a stderr message and exit code `1`,
 * unless `config.propagateCommandErrors` is set — then it is rethrown so the
 * caller of `run()` can handle it.
 */
async function runCommand(config: MenuConfig, cmd: Command, flags: string[]): Promise<number> {
  try {
    const result = await cmd.run(flags);
    if (typeof result === 'number') {
      return Number.isInteger(result) ? result : 1;
    }
    return 0;
  } catch (err: unknown) {
    if (config.propagateCommandErrors === true) {
      throw err;
    }
    const message = err instanceof Error ? err.message : String(err);
    process.stderr.write(`Error: ${message}\n`);
    return 1;
  }
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

/**
 * Create the main menu entry point.
 *
 * **Construction:** validates `Command.key` values — throws a descriptive error
 * if any key has a length other than 1.
 *
 * **`run(argv)` dispatch order:**
 * 1. Pre-flight checks (if any). A `PreflightError` maps to its `exitCode`.
 * 2. `help` command → `help` listing, `help <id>` details, or `--json` output; returns `0`
 *    (`1` for an unknown `<id>`).
 * 3. No command, with `--help` or `-h` → same as `help`, returns `0`.
 * 4. No command, with `--version` → prints the version, returns `0`.
 * 5. `setup` command (when `setupComponents` is defined) → `runSetup`, returns its exit code.
 * 6. Known direct command → `<id> --help` / `-h` shows its details when it declares `usage` or
 *    `details`; otherwise `cmd.run(flags)`. Returns the handler's integer result, `0` when it
 *    returns nothing, or `1` when it throws (the message goes to stderr; with
 *    `propagateCommandErrors` the error is rethrown instead). `hidden` does not prevent this —
 *    it only hides a command from the interactive menu.
 * 7. Unknown command → stderr error with suggestions, returns `1`.
 * 8. No command, stdin is TTY → `showInteractiveMenu`, returns `0`.
 * 9. No command, stdin is not TTY → stderr error listing the available commands, returns `1`.
 *
 * **Never calls `process.exit()`** — the caller is responsible for acting on
 * the returned exit code.
 *
 * @param config - Top-level menu configuration.
 * @returns `{ run(argv: string[]): Promise<number> }`.
 */
export function createMenu(config: MenuConfig): { run(argv: string[]): Promise<number> } {
  validateCommandKeys(config);

  return {
    async run(argv: string[]): Promise<number> {
      // Step 1: Pre-flight checks.
      for (const check of config.preflightChecks ?? []) {
        try {
          check();
        } catch (err: unknown) {
          if (err instanceof PreflightError) {
            process.stderr.write(`Error: ${err.message}\n`);
            return err.exitCode;
          }
          throw err;
        }
      }

      const { command, flags } = parseArgs(argv);

      // Step 2: Help dispatch (`help`, `help <id>`, `help --json`).
      if (command === 'help') {
        return runHelp(config, flags);
      }

      // Steps 3–4: Top-level `--help` / `-h` and `--version` (no command given).
      if (command === null) {
        if (asksForHelp(flags)) {
          return runHelp(config, flags);
        }
        if (flags.includes('--version')) {
          process.stdout.write(`${resolveVersion(config)}\n`);
          return 0;
        }
      }

      // Step 5: Setup dispatch (auto-wired when setupComponents are defined).
      if (command === 'setup' && config.setupComponents !== undefined) {
        return runSetup(config.setupComponents, flags);
      }

      // Steps 6–7: Direct command dispatch. `hidden` only affects the interactive menu.
      if (command !== null) {
        const cmd = config.commands.find((c) => c.id === command);
        if (cmd === undefined) {
          process.stderr.write(unknownCommandMessage(config, command));
          return 1;
        }
        // Forward `--help` to the handler unless the command declared help content.
        if (asksForHelp(flags) && (cmd.usage !== undefined || cmd.details !== undefined)) {
          printCommandHelp(cmd);
          return 0;
        }
        return runCommand(config, cmd, flags);
      }

      // Steps 8–9: No command given.
      if (!process.stdin.isTTY) {
        process.stderr.write(
          `No command given. Use 'help' to see available commands.\n` +
            `Available commands: ${knownCommandNames(config).join(', ')}\n`,
        );
        return 1;
      }

      await showInteractiveMenu(config);
      return 0;
    },
  };
}
