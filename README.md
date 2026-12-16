# CLI Menu

Build interactive CLI menus in TypeScript without pulling in a single dependency.

## What is CLI Menu?

CLI Menu turns a list of command definitions into a CLI tool. People get a keypress-driven menu to browse and run commands, while scripts and CI call the same commands directly from the shell. You set it all up with one `createMenu()` call.

## Features

- **Interactive menu** — navigate commands by keypress, grouped by category with labels and descriptions
- **Direct command dispatch** — run a command by name from the shell, for scripts and CI
- **Help from your definitions** — `--help`, per-command help and a machine-readable `help --json` listing come from the commands you define
- **Script-friendly behavior** — commands set the exit code, errors go to stderr, and a mistyped command name gets a "did you mean" suggestion
- **Checkbox prompt** — let users pick several options at once, with pre-checked items
- **Setup wizard** — walk users through multi-step environment setup with `--setup`
- **Pre-flight checks** — validate the environment at startup before anything runs
- **Script runners** — run child processes, synchronously or asynchronously, with cross-platform defaults
- **Changelog and version readers** — read versions from changelog files, `package.json` or `pyproject.toml`
- **Terminal colors** — style output with ANSI color helpers
- **Zero runtime dependencies** — the library uses only Node.js built-ins

## Requirements

- Node.js ≥ 22.0.0

## Quick Start

Create a project and install the library:

```bash
mkdir my-cli && cd my-cli
npm init -y
npm pkg set type=module
npm install @mistralys/cli-menu
```

Create `cli.mjs` with one command:

```bash
cat > cli.mjs <<'EOF'
import { createMenu } from '@mistralys/cli-menu';

const menu = createMenu({
  name: 'My CLI',
  banner: ['=== My CLI ==='],
  version: '1.0.0',
  workspaceRoot: import.meta.dirname,
  commands: [
    {
      id: 'hello',
      key: 'h',
      label: 'Hello',
      category: 'Demo',
      description: 'Print a greeting',
      run: async () => {
        console.log('Hello from My CLI!');
      },
    },
  ],
});

process.exit(await menu.run(process.argv.slice(2)));
EOF
```

Run the command directly:

```bash
node cli.mjs hello
```

```text
Hello from My CLI!
```

Mistype it and you get a suggestion and a non-zero exit code:

```bash
node cli.mjs helo
```

```text
Unknown command: helo
Did you mean: hello, help?
Run 'help' to list available commands.
```

Run `node cli.mjs` with no arguments to open the interactive menu.

## Learn More

| Resource | Description |
|----------|-------------|
| [Configuration Reference](docs/configuration.md) | The `MenuConfig`, `Command` and `SetupComponent` properties, with examples |
| [Changelog Utilities](docs/changelog-utilities.md) | Reading versions from changelogs, `package.json` and `pyproject.toml` |
| [CHANGELOG.md](CHANGELOG.md) | Version history |
| [Releasing](docs/releasing.md) | Release guide for maintainers |
| [GitHub](https://github.com/Mistralys/cli-menu) | Source code and issues |
| [NPM](https://www.npmjs.com/package/@mistralys/cli-menu) | Package page |

---

## **License**

[MIT License](/LICENSE)

## Like it? A tea is appreciated!

<a href="https://buymeacoffee.com/aeonoftime"><img src="https://raw.githubusercontent.com/Mistralys/cli-menu/main/docs/images/buy-me-a-tea.png" alt="Buy me a tea" width="200"></a>

## Credits

I created this for my own use, and decided to share it with the community.

It was entirely developed using **AI-assisted coding techniques** with the agent personas from my [AI Insights](https://github.com/Mistralys/ai-insights) project. If you are interested in the development process, the folder [docs/agents/implementation-history](./docs/agents/implementation-history) contains the individual agent plans used to incrementally build and maintain the library.

> NOTE: My guidance, the use of personas and detailed implementation plans guarantee that this is not a vibe-coded library.
