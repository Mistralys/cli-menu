# CLI Menu Changelog

## v1.2.0 - Agent-Friendly CLI & Checkbox Prompt (Breaking-XS)

**Menu apps are now scriptable: help works everywhere, errors set exit codes, typos get suggestions.**
Apps can also reuse the checkbox selector, with pre-checked items, in their own prompts. The user
guides and project manifest now ship in the NPM package, so agents in consuming projects can read them.

- Core: Hidden commands now only leave the interactive menu; they still run and show in help.
- Core: Command handlers can return an exit code; thrown errors print to stderr and exit with 1.
- Core: Added `propagateCommandErrors` to let command errors escape instead of being reported.
- Core: Unknown commands get "did you mean" suggestions; the no-command error lists commands.
- Help: `--help`, `-h` and `--version` now work without a command.
- Help: Added `help <command>` and `<command> --help` with per-command usage and details.
- Help: Added `help --json` for a machine-readable command listing.
- Help: Fixed over-long command names running into their descriptions.
- Parser: Added `parseFlags()` to split handler arguments into flags and positionals.
- Prompts: Added a public, reusable checkbox selector with pre-checked items.
- Setup: Setup checkbox step now uses the shared checkbox selector.
- Docs: Bundled the user guides and project manifest in the NPM package.
- Docs: Added a releasing guide.
- Release: Moved release checks into a tool with JSON output and failure-reflecting exit codes.
- Release: Added a branch-aware release-check skill that runs the tool's mechanical checks.
- Release: Added a Git tag check; packed contents now exclude agent plans, history and research.
- Preflight: Unified the Node.js minimum on version 22.
- Dependencies: Fixed package vulnerabilities.

### Breaking Changes

Commands marked `hidden` are now removed from the interactive menu only; they still run directly and
appear in help. Add `helpHidden` to drop them from help too. Errors thrown by commands are now printed
to stderr and exit with code 1; set `propagateCommandErrors` to handle them yourself.

## v1.1.0 - First-Run Wizard & Status Lines
- Menu: Added `statusLines` — synchronous renderers injected below the version line in the header.
- Menu: Added `firstRunRedirect` — skippable 2-second first-run window when no setup is detected.
- Menu: Added `onFirstRun` — async callback invoked after the skip window; runs in cooked mode.
- Menu: Added a pause after the release check screen.
- Core: Fixed a Windows path URL issue with Node.
- Core: Fixed a Node deprecation warning during build.

## v1.0.0 - Initial Release
- Core: Single-entry-point factory wiring parsing, help, setup, and TUI menu.
- Menu: Interactive full-screen keypress menu with category grouping.
- Menu: Checkbox selector for multi-option setup steps.
- Setup: Setup wizard with sequential and dependent-step resolution.
- Runners: Cross-platform script execution helpers.
- Changelog: Version and entry extraction utilities via `/changelog` sub-path.
- Colors: ANSI color helpers for styled terminal output.
- Preflight: Runtime Node.js version guard.
- Screen: Terminal clear and wait-for-key utilities.
- Parser: CLI argument parser.
- Help: Multi-variant help renderer (short/full/command-detail).
- Package: Dual CJS + ESM output with full TypeScript declarations.
- Package: Zero production dependencies.
