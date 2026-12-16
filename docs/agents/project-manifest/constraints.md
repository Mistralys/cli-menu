# Constraints — @mistralys/cli-menu

---

## Architectural Invariants

### 1. Zero Production Dependencies

The library imports **only Node.js built-ins** (`readline`, `child_process`, `fs`, `path`,
`process`). No npm packages may be added to `dependencies`.

> **Rationale:** CLI tools run on developer machines where install hygiene matters. A
> zero-dependency library composes cleanly with any toolchain.

**Enforcement:** Adding a package to `dependencies` (not `devDependencies`) violates this rule.
Justify in writing before proposing any exception.

---

### 2. No `process.exit()` in Library Code

The library never calls `process.exit()`. All execution paths return a numeric exit code
(`Promise<number>`) to the caller. The caller decides what to do with the code.

**Applies to:** `src/create-menu.ts`, all engine modules, all service modules.

**Exception:** The entry point script provided _by the consumer_ (e.g. `scripts/cli.js`) should
call `process.exit(await menu.run(...))`. This is user code, not library code. The release-check
entry point `scripts/release-check.js` is developer tooling, not library code, and sets
`process.exitCode` instead of calling `process.exit()`, so large output on a pipe is flushed.

---

### 3. Layer Dependency Direction

Dependencies flow downward only:

```
factory → engine → service → primitive
```

- Engine modules (`src/menu/`, `src/setup/`, `src/prompts/`) must not import from `src/create-menu.ts`.
- Primitive modules (`src/colors.ts`, `src/raw-mode.ts`, `src/screen.ts`) must not import from
  service or engine modules.
- `src/types.ts` is importable from all layers (type-only, no runtime code).
- `src/changelog/` is isolated — it imports only Node.js `fs`.

---

### 4. `src/index.ts` Is a Barrel

`src/index.ts` contains only re-exports. No logic, no conditional code, no side effects. It
exists solely to give consumers a single `@mistralys/cli-menu` import path.

---

### 5. `Command.key` Must Be Single-Char or `null`

Any `Command` registered with a non-null `key` must have `key.length === 1`. This is enforced
at construction time by `validateCommandKeys()` in `createMenu()`. Commands with `key: null`
are CLI-only and not shown in the interactive menu.

---

### 6. SIGINT Cleanup Is Mandatory in Interactive Modules

Any module that enters raw mode for an interactive session (`showInteractiveMenu`,
`runCheckboxPrompt`, and `runCheckboxMenu` through it) **must**:

1. Register a `process.on('SIGINT')` handler that calls `restoreTerminal()` and re-raises the
   signal (`process.kill(process.pid, 'SIGINT')`).
2. Unregister the handler when the function resolves cleanly.

Failing to do this leaves the terminal in raw mode after Ctrl+C, which corrupts the console
for the user.

---

### 7. Developer Tooling Is Read-Only for Git

The tooling under `scripts/` (the release-check tool) must never change a repository's refs,
index or working tree.

- **Allowlist.** `scripts/lib/git.js` issues only read-only commands: `branch --show-current`,
  `fetch origin`, `rev-parse`, `rev-list`, `merge-tree`, `diff`, `show`, `status`, `ls-files`,
  `tag --list`, `log` and `version`. Anything else throws before a process is spawned. Two allowed
  commands still write by design: `fetch origin` updates remote-tracking refs and `FETCH_HEAD`, and
  `merge-tree --write-tree` writes unreferenced objects.
- **One spawn point.** `scripts/lib/exec.js` is the only module under `scripts/lib/` that imports
  `node:child_process`. Entry points create one exec object with `createExec()` and inject it.
- **One git issuer.** The `GitClient` from `git.js`, fed the injected `exec.run`, is the only code
  that issues git commands.

**Enforcement:** `tests/scripts/release-check/read-only.test.ts` scans `scripts/` and
`tests/scripts/` statically and checks refs, status and index before and after a run.

---

### 8. Only the Manifest Ships from `docs/agents/`

The published package carries the project manifest (`docs/agents/project-manifest/`, including
`curation-log.md`) and nothing else under `docs/agents/`. Agent plans, history and research
never ship.

- Keep the `package.json` `files` entry for `docs/agents/` limited to `docs/agents/project-manifest`.
  Never widen it to `docs/agents` or add `docs/agents/plans` or `docs/agents/research`.
- When changing what ships, update `PACK_POLICY` in `scripts/lib/release-check/context.js`, the
  `SKILL.md` S4 section and `tech-stack.md` (Distribution Format) together with `files`.
- Keep the manifest free of secrets and of content that only makes sense inside the repository,
  since consumers' agents read it.

> **Rationale:** Consumers' agents benefit from the manifest; plans, history and research are
> internal working material. Settled with the user on 2026-12-15 (see `curation-log.md`).

**Enforcement:** Check S4 of the release-check tool compares the packed contents against
`PACK_POLICY` (`forbidden`, `allowed`, `required`).

---

## Naming Conventions

| Symbol | Convention | Example |
|--------|-----------|---------|
| Exported functions | `camelCase` | `createMenu`, `parseArgs`, `runScript` |
| Exported interfaces | `PascalCase` | `MenuConfig`, `Command`, `SetupComponent` |
| Exported types | `PascalCase` | `PreflightCheck`, `HelpVariant`, `Colors` |
| Exported constants | `UPPER_SNAKE_CASE` for flags; `PascalCase` for objects | `IS_WIN`, `NPM`, `C` |
| Internal helpers | `camelCase` | `validateCommandKeys`, `resolveSelectedIds` |
| Test files | `*.test.ts` in `tests/` mirroring `src/` | `tests/create-menu.test.ts` |
| Fixture directories | lower-kebab | `fixtures/changelogs/` |

---

## Known Limitations

### 1. `ScriptRunnerOptions.env` Replaces the Entire Environment

Passing `env` to `runScript()`, `runLongScript()`, or `sh()` **replaces** `process.env`
entirely (Node.js `spawnSync` / `spawn` semantics). To inherit the parent environment while
adding variables, spread explicitly:

```ts
{ env: { ...process.env, MY_VAR: 'value' } }
```

### 2. `runLongScript()` Does Not Register SIGINT Handlers

`runLongScript()` returns `{ child, exitCode }` and leaves signal forwarding to the caller.
Callers that need SIGINT forwarding must add their own handler:

```ts
const { child, exitCode } = runLongScript('node', ['server.js']);
process.on('SIGINT', () => child.kill('SIGINT'));
```

### 3. `sh()` Enables `shell: true` on Windows Only

On Unix/macOS `sh()` spawns directly without a shell wrapper. Consumers who always need a
shell should pass `options: { shell: true }` explicitly.

### 4. `PreflightCheck` Is Synchronous

`PreflightCheck` is `() => void`. Async pre-flight I/O (e.g. port checks) is not supported in
this version. If required, run the async check before constructing the menu and gate
construction on success.

### 5. Interactive Features Require a TTY

`showInteractiveMenu()` and `runCheckboxMenu()` behave differently in non-TTY environments:
`showInteractiveMenu` is never reached (createMenu returns 1 for non-TTY without a command);
`runCheckboxMenu` requires the caller (`runSetup`) to enforce a `--all` or `--components` flag
in non-TTY mode. Raw mode syscalls are guarded but interactive output is meaningless without
a TTY.

### 6. The Manifest Ships to Consumers

The project manifest is part of the published package, so it must stay free of secrets and of
anything that only makes sense inside the repository.

### 7. `<id> --help` Is Forwarded Unless the Command Declares Help Content

`createMenu().run()` answers `<id> --help` / `<id> -h` itself only for commands that set `usage`
or `details`. For every other command the flag reaches `run(args)` unchanged, because handlers
may forward it to a sub-tool. Top-level `--help`, `-h`, `--version` and `help <id>` work for all
commands. `Command.hidden` affects only the interactive menu; use `helpHidden` to drop a command
from help listings.

---

## Testing Conventions

- Each source module has a corresponding test file in `tests/` at the same relative path.
- Tests use `vi.spyOn` for mocking; `vi.restoreAllMocks()` is called in `afterEach`.
- `Object.defineProperty(process.stdout/stdin, 'isTTY', ...)` mutations for TTY-gating tests
  must be explicitly saved and restored. **`vi.restoreAllMocks()` does NOT revert
  `Object.defineProperty` mutations** — relying on it is a silent failure that causes
  test order-dependence. Use `beforeEach` (save) + `afterEach` (restore) for
  describe-scoped mutations, or a `try/finally` block for single-test mutations:
  ```ts
  let origIsTTY: boolean | undefined;
  beforeEach(() => { origIsTTY = process.stdout.isTTY; });
  afterEach(() => { Object.defineProperty(process.stdout, 'isTTY', { value: origIsTTY, writable: true }); });
  ```
- Fixtures live in `fixtures/` (changelog files, `package.json`, `pyproject.toml`, and the
  captured npm output and changelogs in `fixtures/release-check/`). Do not create fixture files
  directly in `tests/`.
- `tests/scripts/` mirrors `scripts/`. Release-check tool tests pass a fake `exec` to
  `runReleaseCheck()`, or `gitOnlyExec()` for git-dependent tests in temporary repositories
  (`createTempGitRepo()`), and spawn the CLI only through `runCli()` against a temporary
  repository, never against the real one. Shipped tooling never detects the test runner.
- Integration tests (`tests/integration.test.ts`) are end-to-end — they call `createMenu()`
  with a real (non-mocked) `printHelp` and only stub `showInteractiveMenu` for TTY
  compatibility.
- **Cross-platform path hygiene:** Temporary files or directories created during tests must
  use `os.tmpdir()` (Node.js built-in) to obtain a platform-safe temp directory. Never
  hardcode absolute paths such as `/tmp/…` — the temp directory location differs across
  platforms (e.g. `C:\Users\…\AppData\Local\Temp` on Windows).
