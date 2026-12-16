# CLI Menu

[![CI](https://github.com/Mistralys/cli-menu/actions/workflows/ci.yml/badge.svg)](https://github.com/Mistralys/cli-menu/actions/workflows/ci.yml)

Zero-dependency TypeScript library for building interactive CLI menus.

## What it does

CLI Menu turns a list of typed command definitions into a fully-wired CLI tool —
an interactive keypress-driven TUI for human use *and* a direct dispatch path for scripting,
all from a single `createMenu()` call. No dependencies, no framework, no boilerplate.

## Features

- **Interactive TUI menu** — keypress navigation with categories, labels, and descriptions
- **Direct command dispatch** — invoke any command by name from the shell (`node cli.js build`)
- **Auto-generated help** — `--help` renders a formatted reference from your command definitions; `help <command>` shows one command in detail and `help --json` is machine-readable
- **Script- and agent-friendly** — commands return exit codes, errors go to stderr, and a mistyped command name gets a "did you mean" hint
- **Checkbox prompt** — a reusable `runCheckboxPrompt()` multi-select with pre-checked items
- **Setup wizard** — guided multi-step environment setup via `--setup`
- **Pre-flight checks** — validate the environment at startup before anything runs
- **Script runners** — synchronous and async child-process helpers with cross-platform defaults
- **Changelog utilities** — read versions from changelog files, `package.json`, or `pyproject.toml`
- **Terminal color helpers** — composable ANSI color wrappers, no external packages needed
- **Zero runtime dependencies** — only Node.js built-ins

## Requirements

- Node.js ≥ 22.0.0

## Quick Start

```bash
npm install @mistralys/cli-menu
```

Define your commands and hand the result to `process.exit()`:

```ts
import { createMenu } from '@mistralys/cli-menu';

const menu = createMenu({
  name:          'My CLI',
  banner:        ['=== My CLI Tool ==='],
  version:       '1.0.0',
  workspaceRoot: import.meta.dirname,
  commands: [
    {
      id:          'build',
      key:         'b',
      label:       'Build',
      category:    'Dev',
      description: 'Compile the project',
      run:         async (_args) => { /* … */ },
    },
  ],
});

process.exit(await menu.run(process.argv.slice(2)));
```

Run it interactively:

```
node cli.js
```

Or dispatch a command directly:

```
node cli.js build
node cli.js --help
```

The library **never** calls `process.exit()` itself. `menu.run()` resolves to a numeric exit
code — `0` on success, non-zero on failure — so you stay in control.

## Scripting and Agents

Everything the interactive menu does is reachable non-interactively, which is what scripts, CI
and AI agents need:

```
node cli.js --help                # list all commands (also: -h, help)
node cli.js help build            # details for one command (also: build --help, when declared)
node cli.js help --json           # machine-readable listing; `help build --json` for one command
node cli.js --version             # the bare version string
node cli.js biuld                 # "Unknown command: biuld — Did you mean: build?" (exit 1)
```

- **Exit codes** — a command handler may return an integer (or resolve to one) to set the exit
  code; returning nothing is `0`. A handler that throws prints `Error: <message>` to stderr and
  yields `1`; set `propagateCommandErrors: true` to receive the error from `menu.run()` instead.
- **Command help** — give a command a `usage` and/or `details` text to have `help <id>` (and
  `<id> --help`) describe it. Without them, `--help` is forwarded to the handler as before.
- **Flags** — `parseFlags(flags)` turns a handler's `args` into `{ values, positionals }`
  (`--key=value`, `--flag`, `-abc`, `--`).
- **Hiding commands** — `hidden: true` removes a command from the interactive menu only; it still
  runs directly and is still listed in help. Add `helpHidden: true` to drop it from help listings.

See the [configuration reference](docs/configuration.md#command) for the full details.

## Checkbox Prompt

`runCheckboxPrompt` shows a keyboard-driven multi-select and resolves with the checked ids,
or `null` on cancel (`q`) or in a non-TTY:

```ts
import { runCheckboxPrompt } from '@mistralys/cli-menu';

const ids = await runCheckboxPrompt({
  title: 'Select parts to publish:',
  items: [
    { id: 'personas', label: 'Personas', desc: 'Agent persona files', checked: true },
    { id: 'skills', label: 'Skills', checked: false, tag: '(new)' },
  ],
});
```

Keys: ↑/↓ or j/k navigate, Space toggles, `a` toggles all, Enter confirms, `q` cancels.
`reduceCheckboxInput` and `buildCheckboxLines` expose the pure state and rendering logic.

## Sub-path Exports

The package ships two sub-paths:

| Import | Contents |
|--------|----------|
| `@mistralys/cli-menu` | Core library — `createMenu`, runners, colors, preflight, etc. |
| `@mistralys/cli-menu/changelog` | Changelog and version reading utilities |

The changelog utilities are in a separate sub-path so consumers who don't need them pay zero
import cost.

```ts
import { readChangelogVersion } from '@mistralys/cli-menu/changelog';
```

## Learn More

| Resource | Description |
|----------|-------------|
| [Configuration Reference](docs/configuration.md) | All `MenuConfig`, `Command`, and `SetupComponent` properties with examples |
| [Changelog Utilities](docs/changelog-utilities.md) | Reading versions from changelogs, `package.json`, and `pyproject.toml` |
| [Releasing](docs/releasing.md) | Maintainer release guide — checklist, tag naming, NPM/Git/GitHub order |
| Project manifest | For AI agents: ships at `node_modules/@mistralys/cli-menu/docs/agents/project-manifest/` — start with its [README](docs/agents/project-manifest/README.md) |
| [CHANGELOG.md](CHANGELOG.md) | Version history |

## Repositories

- GitHub: https://github.com/Mistralys/cli-menu
- NPM: https://www.npmjs.com/package/@mistralys/cli-menu


## Releasing

See the [Releasing guide](docs/releasing.md) for the numbered quick reference, the tag naming rule (`vX.Y.Z`, created by `npm version` — never tag by hand), and the NPM / Git / GitHub order.
