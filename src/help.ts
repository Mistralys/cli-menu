import { C } from './colors.js';
import type { Command, HelpCommandInfo, HelpInfo, MenuConfig } from './types.js';
import { resolveVersion } from './version.js';

/** Width (in characters) reserved for the command name column. */
const CMD_WIDTH = 28;

/**
 * Format a single command-line entry (name padded + dim description).
 *
 * Guarantees at least one space between `name` and the description even
 * when `name` is at or beyond `CMD_WIDTH` — `padEnd()` alone is a no-op
 * once the string reaches the target width, which would otherwise fuse an
 * over-width name directly against its description.
 */
function formatEntry(name: string, description: string): string {
  const column = name.length < CMD_WIDTH ? name.padEnd(CMD_WIDTH) : `${name} `;
  return `  ${column}${C.dim(description)}`;
}

/**
 * Commands that appear in help listings, in display order.
 *
 * Excludes `helpHidden` commands (`hidden` only affects the interactive menu).
 * Stable-sorts by `helpOrder` (undefined → Infinity); `Array.prototype.sort` is
 * stable (ES2019+), so commands sharing the same effective key keep their
 * original insertion order.
 */
function listedCommands(commands: Command[]): Command[] {
  return commands
    .filter((c) => !c.helpHidden)
    .sort((a, b) => {
      const ao = a.helpOrder ?? Infinity;
      const bo = b.helpOrder ?? Infinity;
      if (ao !== bo) return ao - bo;
      return 0;
    });
}

/** The usage line shown in help output. */
function resolveUsage(config: MenuConfig): string {
  return config.usageLine ?? process.argv[1] ?? '';
}

/** Variants of the built-in `help` entry, advertising the extra help forms. */
const HELP_VARIANTS: Array<[string, string]> = [
  ['help <command>', 'Show details for one command'],
  ['help --json', 'List the commands as JSON'],
];

/**
 * Print formatted help output to stdout.
 *
 * Commands are filtered, sorted, and grouped by category:
 * - Commands with `helpHidden: true` are excluded. (`hidden: true` only hides a
 *   command from the interactive menu, so it is still listed here.)
 * - Commands with `helpOrder` are sorted numerically (ascending); commands
 *   without `helpOrder` retain their insertion order relative to each other.
 * - Each category is printed as a bold header followed by its commands.
 * - `helpVariants` are rendered immediately after their parent command.
 * - A synthetic `help` entry (with `help <command>` and `help --json` variants)
 *   is appended last unless the command list already contains a command with
 *   `id: 'help'`, in which case the synthetic entry is suppressed to prevent
 *   duplicates.
 *
 * @param commands - The full command registry.
 * @param config   - Top-level menu configuration (name, version, etc.).
 */
export function printHelp(commands: Command[], config: MenuConfig): void {
  const version = resolveVersion(config);

  process.stdout.write(`${config.name} — v${version}\n`);
  process.stdout.write('\n');
  process.stdout.write(`Usage: ${resolveUsage(config)}\n`);
  process.stdout.write('\nCommands:\n');

  const sorted = listedCommands(commands);

  // Derive category display order from first appearance in the sorted list.
  const categories = [...new Set(sorted.map((c) => c.category))];

  for (const cat of categories) {
    const cmds = sorted.filter((c) => c.category === cat);
    process.stdout.write(`\n  ${C.bold(cat)}\n`);
    for (const cmd of cmds) {
      process.stdout.write(formatEntry(cmd.id, cmd.description) + '\n');
      for (const [variant, desc] of (cmd.helpVariants ?? [])) {
        process.stdout.write(formatEntry(variant, desc) + '\n');
      }
    }
  }

  // Synthetic help entry — skip when the caller already registered a 'help' command.
  const hasHelpCommand = commands.some((c) => c.id === 'help');
  if (!hasHelpCommand) {
    process.stdout.write('\n' + formatEntry('help', 'Show this help') + '\n');
    for (const [variant, desc] of HELP_VARIANTS) {
      process.stdout.write(formatEntry(variant, desc) + '\n');
    }
  }
  process.stdout.write('\nRun without arguments for interactive mode.\n');
}

/**
 * Print the detailed help of a single command to stdout.
 *
 * Shows the id and description, the category, the `usage` line and `details`
 * text when the command declares them, and its `helpVariants`. The command is
 * shown even when it is `hidden` or `helpHidden` — those flags only affect the
 * menu and the listings, not an explicit request.
 *
 * @param command - The command to describe.
 */
export function printCommandHelp(command: Command): void {
  process.stdout.write(`${C.bold(command.id)} — ${command.description}\n`);
  process.stdout.write(`\nCategory: ${command.category}\n`);

  if (command.usage !== undefined) {
    process.stdout.write(`\nUsage: ${command.usage}\n`);
  }
  if (command.details !== undefined) {
    process.stdout.write(`\n${command.details}\n`);
  }

  const variants = command.helpVariants ?? [];
  if (variants.length > 0) {
    process.stdout.write('\nForms:\n');
    for (const [variant, desc] of variants) {
      process.stdout.write(formatEntry(variant, desc) + '\n');
    }
  }
}

/** Convert a `Command` to its machine-readable description. */
function toCommandInfo(command: Command): HelpCommandInfo {
  const info: HelpCommandInfo = {
    id: command.id,
    category: command.category,
    description: command.description,
    variants: (command.helpVariants ?? []).map(([variant, description]) => ({
      command: variant,
      description,
    })),
  };
  if (command.usage !== undefined) info.usage = command.usage;
  if (command.details !== undefined) info.details = command.details;
  return info;
}

/**
 * Print machine-readable help to stdout as pretty-printed JSON (`HelpInfo`).
 *
 * Without `target`, lists every command that `printHelp()` would list, in the
 * same order. With `target`, the document carries only that command — even when
 * it is `hidden` or `helpHidden`. No ANSI styling is emitted.
 *
 * @param commands - The full command registry.
 * @param config   - Top-level menu configuration (name, version, usage line).
 * @param target   - Optional single command to describe.
 */
export function printHelpJson(commands: Command[], config: MenuConfig, target?: Command): void {
  const info: HelpInfo = {
    name: config.name,
    version: resolveVersion(config),
    usage: resolveUsage(config),
    commands: (target === undefined ? listedCommands(commands) : [target]).map(toCommandInfo),
  };
  process.stdout.write(JSON.stringify(info, null, 2) + '\n');
}
