# CLI Menu Changelog

## v1.2.0 - Checkbox Prompt & Bundled Documentation

**Apps can now reuse the checkbox selector, including pre-checked items, in their own prompts.**
The user guides and the project manifest now ship inside the NPM package, so agents in consuming
projects can read how the menu works. Help output also no longer fuses over-long command names
into their descriptions.

- Core: `hidden` now hides a command from the interactive menu only; it still runs directly and is listed in help (use `helpHidden` to drop it from help).
- Core: Command handlers can return an exit code; an error thrown by a command is printed to stderr and exits with code 1.
- Core: Added `propagateCommandErrors` to let command errors propagate out of `run()` instead of being reported.
- Core: Unknown commands get "did you mean" suggestions, and the non-interactive no-command error lists the available commands.
- Help: `--help`, `-h` and `--version` now work without a command.
- Help: Added `help <command>` (with new `usage` and `details` fields) and `<command> --help` for commands that declare them.
- Help: Added `help --json` for a machine-readable command listing.
- Parser: Added `parseFlags()` to split handler arguments into values and positionals.
- Prompts: Added a public, reusable checkbox selector with pre-checked items.
- Help: Fixed over-long command names running into their descriptions.
- Docs: Bundled the user guides and the project manifest in the NPM package.
- Docs: Added a releasing guide.
- Dependencies: Fixed package vulnerabilities.
- Setup: Setup checkbox step now uses the shared checkbox selector.
- Release: The packed-contents check keeps agent plans, history and research out of the package.
- Release: Added a Git tag check to the release check.
- Release: Added a branch-aware release-check skill: release check on main, pre-merge elsewhere.
- Release: Moved the release checks into a tool with JSON output and an exit code that reflects failures.
- Release: The release-check skill now runs the tool for its mechanical checks.
- Preflight: The node version discrepancies have been removed - now using 22 throughout.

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
