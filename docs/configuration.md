# Configuration Reference

This document describes all configuration interfaces accepted by `createMenu()` and related APIs.

All types are exported from `@mistralys/cli-menu`.

---

## `MenuConfig`

Top-level configuration object passed to `createMenu()`.

```ts
import type { MenuConfig } from '@mistralys/cli-menu';
```

| Property | Type | Required | Description |
|---|---|---|---|
| `name` | `string` | yes | Display name for the menu application. Shown in the header and help output. |
| `banner` | `string[]` | yes | ASCII banner lines rendered at the top of the interactive menu. Pass an empty array to suppress the banner. |
| `version` | `string \| (() => string)` | yes | Version string or a lazily-evaluated function returning one. See [Dynamic versions](#dynamic-versions). |
| `commands` | `Command[]` | yes | List of commands registered in the menu. |
| `workspaceRoot` | `string` | yes | Absolute path to the workspace root directory. Used by setup utilities. |
| `setupComponents?` | `SetupComponent[]` | no | Optional setup wizard components for multi-step environment setup. |
| `preflightChecks?` | `PreflightCheck[]` | no | Optional pre-flight checks run at startup before the interactive prompt is shown. |
| `categoryVersions?` | `Record<string, () => string>` | no | Per-category version resolvers for multi-module workspaces. Keys are category names; values are functions returning version strings. |
| `usageLine?` | `string` | no | Custom usage line shown in help output. When omitted, `printHelp()` falls back to `process.argv[1]`. See [Custom usage line](#custom-usage-line). |
| `statusLines?` | `Array<() => string>` | no | Optional status-line renderers shown below the version in the interactive menu header. Each function is called synchronously on every render; its return value is written indented by two spaces. When absent or empty, no block or extra blank line is inserted. See [Status lines](#status-lines). |
| `firstRunRedirect?` | `boolean` | no | When `true` and all `setupComponents[].detect()` return `false` (non-empty array required), the interactive menu triggers the first-run wizard before entering the main loop. Has no effect when `onFirstRun` is absent or `setupComponents` is empty. See [First-run wizard](#first-run-wizard). |
| `onFirstRun?` | `() => Promise<string[]>` | no | Wizard callback invoked after the 2-second skip window when `firstRunRedirect` triggers. The terminal is restored to cooked mode before this is called, so readline-based prompts work correctly. Returns an array of `SetupComponent` IDs passed to `runSetup`. See [First-run wizard](#first-run-wizard). |
| `propagateCommandErrors?` | `boolean` | no | When `true`, an error thrown by a command in direct mode propagates out of `menu.run()` unchanged so your code can handle it. By default the library catches it, prints `Error: <message>` to stderr and returns exit code `1`. The interactive menu always catches command errors. See [Exit codes and errors](#exit-codes-and-errors). |

### Minimal example

```ts
const config: MenuConfig = {
  name:          'My CLI',
  banner:        ['=== My CLI ==='],
  version:       '1.0.0',
  workspaceRoot: import.meta.dirname,
  commands:      [
    {
      id:          'build',
      key:         'b',
      label:       'Build',
      category:    'Build',
      description: 'Compile the project',
      run:         (_args) => { /* … */ },
    },
  ],
};
```

### Dynamic versions

`version` accepts either a literal string or a zero-argument function that returns a string. The function form is evaluated lazily — it is only called when a version string is needed (e.g. during help rendering).

```ts
import { readPackageVersion } from '@mistralys/cli-menu/changelog';
import { fileURLToPath } from 'node:url';
import { dirname } from 'node:path';

const __dirname = dirname(fileURLToPath(import.meta.url));

const config: MenuConfig = {
  // …
  version: () => readPackageVersion(__dirname),
};
```

> **Note:** If the function throws, the exception propagates to the caller — no error boundary is
> applied. Pass a function that is safe to call, or wrap it in a try/catch.

### Custom usage line

By default, `printHelp()` uses `process.argv[1]` as the invocation command in the usage line:

```
Usage: /absolute/path/to/script.js [command] [options]
```

Set `usageLine` to override this with a human-friendly form:

```ts
const config: MenuConfig = {
  // …
  usageLine: 'node scripts/cli.js [command] [options]',
};
```

Which produces:

```
Usage: node scripts/cli.js [command] [options]
```

> **Nullish coalescing semantics:** The fallback is triggered only when `usageLine` is `undefined`
> (or omitted). Setting `usageLine: ''` uses an empty string as-is and does **not** fall back to
> `process.argv[1]`.

### Per-category version resolvers

`categoryVersions` maps category names to version functions. This is useful in monorepo-style
workspaces where different command groups belong to separate versioned modules.

```ts
import { readPackageVersion } from '@mistralys/cli-menu/changelog';
import { join } from 'node:path';

const config: MenuConfig = {
  // …
  categoryVersions: {
    'Backend':  () => readPackageVersion(join(workspaceRoot, 'packages/backend')),
    'Frontend': () => readPackageVersion(join(workspaceRoot, 'packages/frontend')),
  },
};
```

### Status lines

`statusLines` renders a block of status information immediately below the version line in the
interactive menu header. Each entry is a zero-argument function whose return value is written
indented by two spaces. When `statusLines` is absent or empty, no block or extra blank line is
inserted — output is identical to current behaviour.

```ts
const config: MenuConfig = {
  // …
  statusLines: [
    () => `MCP server: ${mcpIsBuilt() ? 'ready' : 'not built'}`,
    () => `Personas: ${personasFresh() ? 'up to date' : 'stale'}`,
  ],
};
```

> **Note:** If a status-line function throws, the exception propagates uncaught through
> `renderMenu()` — no error boundary is applied. This is consistent with the existing API contract
> for `version` and `categoryVersions` callbacks. Ensure each function is safe to call, or wrap
> it in a try/catch.

### First-run wizard

`firstRunRedirect` and `onFirstRun` work together to present a one-time setup prompt on first
launch. When `firstRunRedirect: true` and every `setupComponent.detect()` returns `false` (the
non-empty guard prevents vacuous-truth triggering), the interactive menu enters a pre-loop phase:

1. A redirect message is written: `First-run setup wizard — press [q] within 2 seconds to skip.`
2. The user has 2 seconds to press `q` to skip the wizard and enter the normal menu.
3. On timeout (skip not pressed), `onFirstRun()` is called in cooked mode (readline-compatible).
4. If `onFirstRun` returns a non-empty array of component IDs, `runSetup` runs those components.
5. The normal interactive menu loop starts after the wizard (or after skipping).

```ts
const config: MenuConfig = {
  // …
  setupComponents: [globalMcpComponent, workspaceMcpComponent],
  firstRunRedirect: true,
  onFirstRun: async () => {
    // Consumer-side scope selection in cooked mode (readline prompts work here).
    const choice = await askUserScope();
    return choice === 'global' ? ['global-mcp'] : ['workspace-mcp'];
  },
};
```

> **CI / automation:** Pass `--skip-setup-check` on the command line (or set
> `firstRunRedirect: false`) to bypass first-run detection entirely. `onFirstRun` is never
> called when `firstRunRedirect` is falsy.

---

## `Command`

A single command registered in the CLI menu.

```ts
import type { Command } from '@mistralys/cli-menu';
```

| Property | Type | Required | Description |
|---|---|---|---|
| `id` | `string` | yes | Unique identifier for the command. Used for direct-mode invocation (`node cli.js <id>`) and as the primary name in help output. |
| `key` | `string \| null` | yes | Single-character key for interactive menu selection. Pass `null` for commands available only in direct mode. |
| `label` | `string` | yes | Display label shown in the interactive menu. |
| `category` | `string` | yes | Category group name. Commands with the same `category` are rendered together in help output under a bold header. |
| `description` | `string` | yes | Short description shown alongside the command in help output. |
| `run` | `(args: string[]) => void \| number \| Promise<void \| number>` | yes | Handler invoked when the command is selected. Receives the trailing CLI arguments after the command name. In direct mode a returned (or resolved) integer becomes the exit code, nothing means `0`, and a non-integer number means `1`. A thrown error or rejected `Promise` prints `Error: <message>` to stderr and yields `1`. In interactive mode the return value is ignored, and any error is caught — the message is printed and the menu re-renders. The loop is never terminated by a command error. See [Exit codes and errors](#exit-codes-and-errors). |
| `hidden?` | `boolean` | no | When `true`, the command is not shown in the interactive menu. It stays fully functional otherwise: it is invocable in direct mode and listed in help output (unless `helpHidden` is also set). |
| `helpHidden?` | `boolean` | no | When `true`, the command is excluded from help *listings* (`help`, `--help`, `help --json`). It can still be run, and described explicitly with `help <id>`. Useful for internal commands. |
| `usage?` | `string` | no | Full invocation line shown by `help <id>`, e.g. `node cli.js build [--watch]`. Declaring `usage` or `details` also makes `<id> --help` / `<id> -h` show the command help; see [Command help](#command-help). |
| `details?` | `string` | no | Longer, possibly multi-line explanation shown by `help <id>`. |
| `helpVariants?` | `HelpVariant[]` | no | Alternative command-line forms shown as sub-entries in help output, immediately after the main command entry. |
| `helpOrder?` | `number` | no | Optional numeric sort key. Commands with `helpOrder` are sorted numerically ascending; commands without `helpOrder` retain their insertion order relative to each other. |

### Example

```ts
const buildCommand: Command = {
  id:       'build',
  key:      'b',
  label:    'Build project',
  category: 'Build',
  description: 'Compile all packages',
  run: async (args) => {
    const watch = args.includes('--watch');
    await compile({ watch });
  },
  helpVariants: [
    ['build --watch', 'Compile in watch mode'],
  ],
  helpOrder: 1,
};
```

### Exit codes and errors

In direct mode (`node cli.js <id> …`) `menu.run()` resolves to the command's exit code:

| Handler outcome | Exit code |
|---|---|
| Returns nothing (or resolves to nothing) | `0` |
| Returns (or resolves to) an integer | that integer |
| Returns a non-integer number (e.g. `NaN`, `1.5`) | `1` |
| Throws, or the returned `Promise` rejects | `1`; `Error: <message>` is written to stderr (with `propagateCommandErrors: true`, the error is rethrown instead) |

```ts
run: async (args) => {
  const ok = await deploy(args);
  return ok ? 0 : 2;
},
```

The library still never calls `process.exit()` — pass the result on yourself, as in the Quick Start.

To handle command errors yourself — custom logging, cleanup, a different exit code — set
`propagateCommandErrors: true` on the `MenuConfig`. A thrown error or rejection then propagates
out of `menu.run()` unchanged, nothing is written to stderr, and your own `try`/`catch` around
`menu.run()` sees it:

```ts
const menu = createMenu({ /* … */ propagateCommandErrors: true });

try {
  process.exit(await menu.run(process.argv.slice(2)));
} catch (err) {
  myLogger.error(err);
  process.exit(1);
}
```

> **Upgrading:** before this option existed, a command error always propagated out of
> `menu.run()`. The default is now to catch and report it. Code that relied on the old behaviour
> keeps working by setting `propagateCommandErrors: true`.

### Command help

| Invocation | Result |
|---|---|
| `help`, `--help`, `-h` | The command listing. |
| `help <id>` | Details for one command: description, category, `usage`, `details` and `helpVariants`. Works for `hidden` and `helpHidden` commands too. |
| `<id> --help`, `<id> -h` | Same as `help <id>` — **only** for commands that declare `usage` or `details`. For every other command the flag is passed to `run`, so handlers that forward `--help` to a sub-tool keep working. |
| `help --json`, `--help --json` | The listing as a `HelpInfo` JSON document (`name`, `version`, `usage`, `commands[]` with `id`, `category`, `description`, optional `usage`/`details`, and `variants[]`). Lists what the text listing lists, in the same order; no ANSI styling. |
| `help <id> --json` | The same document, carrying only that command. |
| `--version` | The resolved version string on its own line (no command given). |

An unknown command name — in a direct call or after `help` — is reported on stderr with
"did you mean" suggestions and exit code `1`. With no command and no TTY, the error lists the
available command names.

### Parsing flags

`parseFlags(flags)` splits a handler's `args` into named values and positionals:

```ts
import { parseFlags } from '@mistralys/cli-menu';

run: (args) => {
  const { values, positionals } = parseFlags(args);
  // ['--out=dist', '--watch', '-v', 'src']
  //   → values: { out: 'dist', watch: true, v: true }, positionals: ['src']
},
```

`--key=value` carries a value; a bare `--key` or `-k` is `true` and never consumes the next
word; `-abc` sets `a`, `b` and `c`; `--` ends flag parsing. `values` has no prototype.

### Direct-mode-only commands

Set `key: null` for commands that should only be invocable from the command line, not via the
interactive keypress menu:

```ts
const ciCommand: Command = {
  id:          'ci',
  key:         null,          // not shown in interactive menu
  label:       'CI run',
  category:    'Internal',
  description: 'Full CI pipeline (not interactive)',
  run:         (_args) => { /* … */ },
  hidden:      true,          // menu-only flag; the command is still runnable and listed in help
};
```

---

## `SetupComponent`

A setup wizard component representing a single installable sub-system. Registered via
`MenuConfig.setupComponents`.

```ts
import type { SetupComponent } from '@mistralys/cli-menu';
```

| Property | Type | Required | Description |
|---|---|---|---|
| `id` | `string` | yes | Unique identifier used with the `--components` flag. Callers pass `--components <id>` to target a specific component. |
| `label` | `string` | yes | Display label shown in the setup menu. |
| `desc` | `string` | yes | Short description shown alongside the label. |
| `detect` | `() => boolean` | yes | Returns `true` if this component is already set up. Used to skip re-installation and to display status in the menu. |
| `run` | `(args: string[]) => boolean` | yes | Performs the setup. Receives extra CLI arguments. Returns `true` on success. |
| `validate` | `() => boolean` | yes | Post-run verification. Returns `true` if the component is valid after installation. |

### Example

```ts
const nodeModulesComponent: SetupComponent = {
  id:       'node-modules',
  label:    'Node.js dependencies',
  desc:     'Install npm packages',
  detect:   () => existsSync('node_modules'),
  run:      (_args) => {
    const code = runScript('npm', ['install']);
    return code === 0;
  },
  validate: () => existsSync('node_modules/.bin'),
};

const config: MenuConfig = {
  // …
  setupComponents: [nodeModulesComponent],
};
```

---

## `PreflightCheck`

```ts
type PreflightCheck = () => void
```

A synchronous pre-flight check function. Should throw `PreflightError` on failure. Pre-flight
checks run at menu startup before the interactive prompt is shown.

```ts
import type { PreflightCheck } from '@mistralys/cli-menu';
import { PreflightError }       from '@mistralys/cli-menu';

const requireDotEnv: PreflightCheck = () => {
  if (!existsSync('.env')) {
    throw new PreflightError('Missing .env file — run setup first.', 1);
  }
};

const config: MenuConfig = {
  // …
  preflightChecks: [requireDotEnv],
};
```

> **Design note:** `PreflightCheck` is intentionally synchronous. If async pre-flight I/O is
> required in a future release, this type will be updated to `() => void | Promise<void>`.

See also: the built-in `checkNodeVersion()` pre-flight helper in the main API reference.

---

## `HelpVariant`

```ts
type HelpVariant = [command: string, description: string]
```

A tuple used in `Command.helpVariants` to register alternative invocation forms shown in help
output.

```ts
helpVariants: [
  ['build --watch',         'Watch mode'],
  ['build --out <dir>',     'Custom output directory'],
]
```

> **Column width:** `printHelp()` aligns command names and `helpVariants` labels to a fixed
> 28-character column (`CMD_WIDTH`). Labels shorter than 28 characters are padded with spaces;
> a label at or beyond 28 characters is never truncated — it is instead followed by exactly one
> space before its description, so the columns can shift for that entry but two fields are never
> fused together. Prefer keeping `id` and `helpVariants` labels under 28 characters where
> practical to keep the columns visually aligned.

---

## `runCheckboxPrompt()`

```ts
function runCheckboxPrompt(options: CheckboxPromptOptions): Promise<string[] | null>
```

A keyboard-driven multi-select prompt. It is the same selector the built-in setup wizard uses
for its checkbox step, and it is exported so applications can reuse it in their own prompts.

```ts
import { runCheckboxPrompt } from '@mistralys/cli-menu';
```

### `CheckboxPromptOptions`

| Property | Type | Required | Description |
|---|---|---|---|
| `title` | `string` | yes | Heading shown above the list. |
| `items` | `readonly CheckboxPromptItem[]` | yes | Items to display. Their `checked` flags are the initial selection. |
| `instructions` | `string` | no | Replaces the key-binding hint line. Defaults to a summary of the key bindings below. |

### `CheckboxPromptItem`

| Property | Type | Required | Description |
|---|---|---|---|
| `id` | `string` | yes | Stable identifier returned in the result when the item is checked. |
| `label` | `string` | yes | Display label. |
| `desc` | `string` | no | Description rendered below the label. |
| `checked` | `boolean` | yes | Whether the item starts checked. |
| `tag` | `string` | no | Dimmed suffix rendered after the label, e.g. `(new)`. |

### Example

```ts
const selected = await runCheckboxPrompt({
  title: 'Select components to install',
  items: [
    { id: 'personas', label: 'Personas', desc: 'Agent persona files', checked: true },
    { id: 'skills',   label: 'Skills',   checked: false, tag: '(new)' },
  ],
});

if (selected === null) {
  // Cancelled with q, or not running in a TTY.
} else {
  // selected is the array of checked ids, in item order, e.g. ['personas'].
}
```

### Key bindings

| Key | Action |
|---|---|
| `↑` / `k` | Move the cursor up |
| `↓` / `j` | Move the cursor down |
| `Space` | Toggle the highlighted item |
| `a` | Check all items, or uncheck all when everything is already checked |
| `Enter` | Confirm the selection |
| `q` | Cancel |

### Result

The promise resolves with:

- the ids of the checked items, in item order, when the user presses `Enter` (an empty array
  when nothing is checked);
- `null` when the user cancels with `q`, or immediately when the terminal is not a TTY;
- an empty array immediately when `items` is empty.

Treat `null` as "no answer" and `[]` as "confirmed with nothing selected".

### Pure helpers

The state and rendering logic are also exported, so you can test them or build a custom
prompt without a terminal:

- `reduceCheckboxInput(state, input)` — applies one key press to a `CheckboxPromptState`
  (`{ cursor, checked }`) and returns the next state plus an `action` of `'continue'`,
  `'confirm'` or `'cancel'`.
- `buildCheckboxLines(state, options)` — returns the lines to print for a given state.

---

**See also:** [README](../README.md) — quick-start guide and full feature overview.
