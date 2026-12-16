import type { ParsedArgs, ParsedFlags } from './types.js';
export type { ParsedArgs, ParsedFlags } from './types.js';

/**
 * Parse a `process.argv.slice(2)`-style array into a command name and flags.
 *
 * Rules:
 * - The first argument that does not start with `-` is the command.
 * - All remaining arguments after the command are collected as flags.
 * - If the first argument starts with `-`, the entire array is treated as flags
 *   and `command` is `null`. A command appearing after a leading flag is NOT extracted.
 * - Returns `{ command: null, flags: [] }` for empty input.
 */
export function parseArgs(argv: string[]): ParsedArgs {
  const [first, ...rest] = argv;
  if (!first || first.startsWith('-')) {
    return { command: null, flags: [...argv] };
  }
  return { command: first, flags: rest };
}

/**
 * Split the `flags` of a `ParsedArgs` into named values and positional arguments.
 *
 * Rules:
 * - `--key=value` sets `values.key` to `'value'` (the value may be empty or contain `=`).
 * - `--key` sets `values.key` to `true`. A following bare word is **not** consumed as
 *   its value — use `--key=value` — so `--verbose build` keeps `build` positional.
 * - `-abc` sets `values.a`, `values.b` and `values.c` to `true`. Short flags never take values.
 * - A bare `--` ends flag parsing; everything after it is positional, verbatim.
 * - A lone `-` is positional (the conventional stdin marker).
 * - Repeated flags: the last occurrence wins.
 *
 * `values` has no prototype, so a flag named `__proto__` or `constructor` is an ordinary key.
 *
 * @param flags - The `flags` array of a `ParsedArgs`.
 */
export function parseFlags(flags: string[]): ParsedFlags {
  const values: Record<string, string | true> = Object.create(null) as Record<string, string | true>;
  const positionals: string[] = [];
  let flagsEnded = false;

  for (const arg of flags) {
    if (flagsEnded || arg === '-' || !arg.startsWith('-')) {
      positionals.push(arg);
    } else if (arg === '--') {
      flagsEnded = true;
    } else if (arg.startsWith('--')) {
      const eq = arg.indexOf('=');
      if (eq === -1) {
        values[arg.slice(2)] = true;
      } else {
        values[arg.slice(2, eq)] = arg.slice(eq + 1);
      }
    } else {
      for (const letter of arg.slice(1)) {
        values[letter] = true;
      }
    }
  }

  return { values, positionals };
}
