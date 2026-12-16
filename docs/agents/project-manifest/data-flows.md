# Data Flows — @mistralys/cli-menu

---

## 1. Build Pipeline

```
npm run build
    │
    ├─ prebuild: rm -rf dist/
    │
    └─ tsup
         ├─ Entry: src/index.ts          → dist/index.{js,cjs,d.ts}
         └─ Entry: src/changelog/index.ts → dist/changelog/index.{js,cjs,d.ts}
              │
              ├─ tree-shake
              ├─ dual CJS + ESM output
              └─ source maps + DTS
```

---

## 2. `createMenu()` Construction

```
createMenu(config)
    │
    ├─ validateCommandKeys(config)
    │       for each cmd where cmd.key !== null:
    │           assert cmd.key.length === 1  (throws Error on violation)
    │
    └─ return { run(argv) }
```

---

## 3. `run(argv)` Dispatch

```
run(argv)
    │
    ├─ Step 1: Pre-flight checks
    │       for each check in config.preflightChecks:
    │           try { check() }
    │           catch PreflightError → stderr + return exitCode
    │           catch other         → rethrow
    │
    ├─ parseArgs(argv) → { command, flags }
    │
    ├─ Step 2: command === 'help'
    │       │   runHelp(flags): parseFlags → { --json, positionals[0] = target id }
    │       │     unknown target → stderr (+ suggestions) → return 1
    │       │     --json → printHelpJson(commands, config, target?)
    │       │     target → printCommandHelp(target); else printHelp(commands, config)
    │       │   → return 0
    │       │
    ├─ Steps 3–4: command === null
    │       │   flags has --help | -h → runHelp(flags)
    │       │   flags has --version   → stdout: resolveVersion(config) → return 0
    │       │
    ├─ Step 5: command === 'setup' && setupComponents defined
    │       │   runSetup(config.setupComponents, flags) → return exit code
    │       │
    ├─ Steps 6–7: command !== null
    │       │   find cmd where cmd.id === command   (`hidden` is NOT consulted)
    │       │   not found → stderr "Unknown command" + suggestSimilar() hints → return 1
    │       │   flags has --help | -h AND (cmd.usage || cmd.details)
    │       │       → printCommandHelp(cmd) → return 0
    │       │   runCommand: await cmd.run(flags)
    │       │       integer result → that code; other number → 1; nothing → 0
    │       │       throw / reject → stderr "Error: <message>" → 1
    │       │                        (config.propagateCommandErrors → rethrow instead)
    │       │
    ├─ Step 8: !command && process.stdin.isTTY
    │       │   showInteractiveMenu(config) → return 0
    │       │
    └─ Step 9: !command && !process.stdin.isTTY
                stderr (lists available command names) + return 1
```

---

## 4. Interactive Menu Loop (`showInteractiveMenu`)

```
showInteractiveMenu(config)
    │
    ├─ Register SIGINT handler (calls restoreTerminal + re-raises)
    │
    ├─ First-run redirect (pre-loop — runs only when all four conditions are met):
    │       Conditions: config.firstRunRedirect === true
    │                 + config.onFirstRun !== undefined
    │                 + config.setupComponents.length > 0
    │                 + every setupComponent.detect() === false
    │       │
    │       ├─ enterRawMode()
    │       ├─ write: "First-run setup wizard — press [q] within 2 seconds to skip."
    │       ├─ waitForSkip(2000)      ← q cancels within window; timeout continues
    │       ├─ restoreTerminal()      ← before onFirstRun (cooked mode for readline)
    │       └─ if not skipped:
    │               componentIds = await config.onFirstRun()
    │               if componentIds.length > 0:
    │                   runSetup(setupComponents, ['--components=<ids>'])
    │
    └─ loop:
           enterRawMode()
           renderMenu(config):
               clearScreen()
               banner lines (cyan)
               version line (dim)
               statusLines block (optional):
                   for each fn in config.statusLines: write '  ' + fn() + '\n'
                   blank line after block (omitted when statusLines absent/empty)
               commands grouped by category (bold header + optional sub-version)
               [h] Help  [q] Quit footer
               "Choose: " prompt (no trailing newline)
           │
           waitForKeypress()
           │
           ├─ 'q'     → break (exit loop cleanly)
           │
           ├─ 'h'     → restoreTerminal()
           │             printHelp(config.commands, config)
           │             waitForKey()
           │             enterRawMode()
           │             renderMenu(config)
           │             continue
           │
           ├─ known   → restoreTerminal()
           │   hotkey    cmd.run(flags)
           │             if Promise (long-running): await (no waitForKey)
           │             if void   (blocking):      waitForKey(); enterRawMode(); renderMenu()
           │             continue
           │
           └─ unknown  → renderMenu(config), continue (no action)

    exit loop:
        restoreTerminal()
        unregister SIGINT handler
```

---

## 5. Setup Wizard Flow (`runSetup`)

```
runSetup(components, args)
    │
    ├─ Non-TTY guard: if !process.stdin.isTTY && no --all / --components flag
    │       stderr: "interactive setup requires a TTY (use --all or --components)"
    │       return 1
    │
    ├─ resolveSelectedIds(components, args)
    │       --all              → all component IDs
    │       --components=a,b   → split on comma
    │       --components a,b   → next arg split on comma
    │       none (TTY)         → runCheckboxMenu(components) → selected IDs (or null = cancel)
    │
    ├─ for each selected component:
    │       detect() already done → skip run
    │       run(args) → record result
    │       validate() → update success flag
    │
    ├─ printSummary(results)
    │
    └─ return 0 if all succeeded, 1 if any failed
```

---

## 6. Checkbox TUI Flow (`runCheckboxPrompt`)

`runCheckboxMenu(components)` maps components to `CheckboxPromptItem`s (`checked` from
`detect()`, tag `(done)`) and delegates to `runCheckboxPrompt`.

```
runCheckboxPrompt(options)
    │
    ├─ Non-TTY → null; no items → []
    ├─ Register SIGINT handler
    ├─ enterRawMode()
    ├─ Render (buildCheckboxLines): items with [x]/[ ] state and optional tag
    │
    └─ loop: keypress → reduceCheckboxInput (pure) → redraw
           │
           ├─ ↑ / 'k'   → move cursor up
           ├─ ↓ / 'j'   → move cursor down
           ├─ ' '        → toggle selected item
           ├─ 'a'        → toggle all items
           ├─ Enter      → break (run selected)
           └─ 'q'        → break (cancel)

    if cancelled → restoreTerminal() → return null
    if confirmed → restoreTerminal() → return selected IDs
```

---

## 7. Help Rendering (`printHelp`)

```
printHelp(commands, config)
    │
    ├─ Resolve version: resolveVersion(config)
    ├─ Filter: remove helpHidden:true (hidden:true only affects the interactive menu)
    ├─ Stable sort by helpOrder (Infinity for unset)
    ├─ Group by category (insertion order)
    │
    ├─ Print: name + version header
    ├─ Print: usageLine (config.usageLine ?? process.argv[1])
    │
    └─ for each category:
           print category header
           for each command:
               print command line (id, description)
               for each helpVariant: print variant line
           append synthetic 'help' entry (+ `help <command>`, `help --json` variants)
           unless id:'help' already present
```

`printCommandHelp(command)` prints one command (id, description, category, `usage`, `details`,
`helpVariants`). `printHelpJson(commands, config, target?)` emits the same listing — via the same
filter and sort — as a `HelpInfo` JSON document, or only `target` when given.

`formatEntry(name, description)` pads `name` to the fixed `CMD_WIDTH = 28` column via
`padEnd()`. Once `name.length >= CMD_WIDTH`, `padEnd()` is a no-op, so `formatEntry()`
explicitly appends a single space in that branch instead — guaranteeing at least one space
between an over-width name and its description rather than truncating the name or fusing the
two fields together. This applies identically to command ids and `helpVariants` labels, since
both are rendered through the same `formatEntry()` call.

---

## 8. Context Merge Order (No-Op)

This library has no template context or merge logic. All configuration is passed explicitly
via `MenuConfig` — there is no ambient config resolution or file-based discovery.

---

## 9. Release-check tool

`node scripts/release-check.js` (`npm run release-check`). Repository-internal tooling, not part of
the library's flows above. Module contracts are in [file-tree.md](file-tree.md).

```
argv
  → args.js          parseCliArgs() (strict); a bad flag throws UsageError
  → context.js       createContext({exec, repo, mode, noFetch, scratch})
                       detect mode (main → release, other branch → pre-merge, detached HEAD → null;
                       --mode overrides), git fetch origin (failure is data), scratch directory,
                       tool versions
  → runner.js        select checks (--only / --skip, mode filter), run in registry order
                       requires → a failed or unrun prerequisite blocks the check (NOT RUN)
                       needs    → npm, git, base and fresh-base resolved before run();
                                  an unmet need is NOT RUN, never FAIL
  → checks/          mechanical checks run commands (npm ci, typecheck, test, build, pack, audit)
                       or read git through GitClient and yield PASS / FAIL / NOT RUN
                       evidence checks read the shared collectChanges() fact set (one diff per
                       base) and yield REVIEW, never FAIL
  → report.js        buildReport() → human table or JSON (schemaVersion 1); --output also writes
                       the JSON to a file outside the repository
  → exit code        0 no FAIL and no NOT RUN, 1 a FAIL, 3 no FAIL but a NOT RUN,
                       2 usage or harness error (no results)
```

- **Failures of the tool itself.** A bug in a check becomes NOT RUN `internal-error`; it is never
  reported as PASS or FAIL.
- **No verdict.** Neither output format emits `READY`, `NOT READY` or `ACCEPTED`. The
  `release-check` skill runs the tool, judges the REVIEW evidence by its own rules and issues the
  verdict.
- **Menu consumer.** `scripts/cli.js` calls `runReleaseCheck()` and `formatReport()` from
  `scripts/lib/release-check/index.js` with its own `createExec()`; it holds no check logic.
