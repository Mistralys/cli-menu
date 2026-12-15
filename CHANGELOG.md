# CLI Menu Changelog

## v1.2.0 - Checkbox Prompt & Bundled Documentation

**Apps can now reuse the checkbox selector, including pre-checked items, in their own prompts.**
All documentation now ships inside the NPM package, so it stays available with every install.
Help output also no longer fuses over-long command names into their descriptions.

- Prompts: Added a public, reusable checkbox selector with pre-checked items.
- Help: Fixed over-long command names running into their descriptions.
- Docs: Bundled all documentation in the NPM package.
- Docs: Added a releasing guide.
- Dependencies: Fixed package vulnerabilities.
- Setup: Setup checkbox step now uses the shared checkbox selector.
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
