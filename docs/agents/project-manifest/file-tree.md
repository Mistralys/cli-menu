# File Tree — @mistralys/cli-menu

---

## Root

```
cli-menu/
├── AGENTS.md                    ← Agent operating system for this repo
├── CHANGELOG.md
├── CLAUDE.md                    ← Points to AGENTS.md
├── LICENSE
├── menu.cmd                     ← Windows launcher for the developer menu (installs dependencies and
│                                   builds dist/ when missing, then runs scripts/cli.js)
├── menu.sh                      ← POSIX launcher for the developer menu (same bootstrap as menu.cmd)
├── package.json
├── README.md                    ← Primary API reference (user-facing)
├── tsconfig.json
├── tsup.config.ts               ← Build config (dual CJS + ESM)
├── vitest.config.ts             ← Test config with coverage thresholds
├── .claude/
│   └── skills/
│       └── release-check/       ← SKILL.md: branch-aware release / pre-merge readiness skill (runs
│                                   scripts/release-check.js, judges the evidence, issues the verdict)
├── dist/                        ← Build output (gitignored)
├── docs/
│   ├── agents/
│   │   ├── implementation-history/  ← Agent work plans (historical)
│   │   ├── project-manifest/    ← This manifest (you are here)
│   │   └── research/            ← Research notes
│   ├── changelog-utilities.md   ← Changelog sub-path export docs
│   ├── configuration.md         ← MenuConfig / Command / SetupComponent reference
│   └── releasing.md             ← Maintainer release guide (checklist, tag naming)
├── fixtures/
│   ├── changelogs/              ← Changelog fixture files for tests
│   ├── release-check/           ← Changelog and captured npm-output fixtures (pack dry-run, audit
│   │                               below-high / high / network error, whoami E401, ci ENOTFOUND and
│   │                               warnings, Vitest summary) for release-check tests
│   └── manifests/               ← package.json / pyproject.toml fixtures
├── scripts/                     ← Consumer entry point and release-check tooling (see below)
├── src/                         ← Source code (see below)
└── tests/                       ← Vitest test suites (see below)
```

---

## Source (`src/`)

```
src/
├── index.ts                     ← Barrel re-export (no logic)
├── types.ts                     ← All public interfaces and types (type-only)
│
│  ── Primitive layer ──────────────────────────────────────────
├── colors.ts                    ← ANSI helpers: C, Colors, log()
├── raw-mode.ts                  ← Raw mode management: enterRawMode(), exitRawMode(),
│                                   restoreTerminal(), isRawModeSupported()
├── screen.ts                    ← Screen utils: clearScreen(), waitForKey()
│
│  ── Service layer ─────────────────────────────────────────────
├── runners.ts                   ← Script runners: runScript(), runLongScript(), sh(),
│                                   IS_WIN, NPM
├── parser.ts                    ← CLI arg parsing: parseArgs(), parseFlags(), ParsedArgs / ParsedFlags (re-export)
├── suggest.ts                   ← "Did you mean" matching: suggestSimilar() (internal, not exported)
├── preflight.ts                 ← Pre-flight: checkNodeVersion(), PreflightError
├── version.ts                   ← Version resolver: resolveVersion()
├── help.ts                      ← Help renderers: printHelp(), printCommandHelp(), printHelpJson()
│
│  ── Engine layer ──────────────────────────────────────────────
├── menu/
│   ├── index.ts                 ← Barrel export
│   ├── renderer.ts              ← renderMenu() — draws menu to stdout
│   └── interactive.ts           ← showInteractiveMenu() — keypress loop
├── prompts/
│   └── checkbox-prompt.ts       ← runCheckboxPrompt(), reduceCheckboxInput(), buildCheckboxLines()
├── setup/
│   ├── index.ts                 ← Barrel export
│   ├── checkbox-menu.ts         ← runCheckboxMenu() — adapter over runCheckboxPrompt()
│   └── runner.ts                ← runSetup() — setup wizard orchestrator
│
│  ── Factory layer (sub-path) ──────────────────────────────────
├── create-menu.ts               ← createMenu() factory — main entry point
└── changelog/
    └── index.ts                 ← Changelog utilities: readChangelogVersion(),
                                    extractChangelogEntry(), readPackageVersion(),
                                    readPyprojectVersion()
```

---

## Scripts (`scripts/`)

```
scripts/
├── cli.js                       ← Consumer entry point script (dogfoods dist/). Its release-check,
│                                   verify-dist and git-status commands delegate to scripts/lib/release-check
│                                   (runReleaseCheck + formatReport, findMissingDistEntries) and scripts/lib/git.js;
│                                   typecheck/test/build run via sh(NPM, ...). One createExec(); tool modules
│                                   are imported dynamically after the dist/ guard
├── release-check.js             ← CLI entry point of `npm run release-check`: Node >= 22 guard, argument
│                                   parsing, createExec(), run, human or JSON output, optional --output
│                                   file. Sets process.exitCode (0/1/2/3), never calls process.exit()
├── tsconfig.json                ← Type-check config for the tooling (checkJs, strict, noEmit);
│                                   separate from the root tsconfig.json, which covers src/ only
└── lib/
    ├── exec.js                  ← Process execution for the release-check tooling: run(), runNpm(),
    │                               resolveNpm(), classifyFailure(), createExec(). The only module
    │                               that imports node:child_process under scripts/lib/.
    ├── git.js                   ← Read-only git client: createGit(), assertRef(), GitError,
    │                               parseStatusZ(), parseNameStatusZ(). Spawns only through an
    │                               injected run(); imports neither node:child_process nor exec.js.
    └── release-check/
        ├── args.js              ← parseCliArgs() (node:util parseArgs, strict), UsageError, usageText()
        ├── checks/
        │   ├── index.js         ← CHECKS: the frozen, ordered registry (shared, then release, then
        │   │                       pre-merge checks) in check-inventory order
        │   ├── pre-merge.js     ← Pre-merge checks M1, M2.heading, M2.version, M2.tag, M2.entry,
        │   │                       M3.deps, M3.exit, M3.sigint, M3.tests, M3.docs, M4: preMergeChecks
        │   ├── release.js       ← Release-mode checks R1 to R5 (R2 split into three): releaseChecks
        │   └── shared.js        ← Shared checks S0 to S5 (clean install, type check, tests, build and
        │                           dist output, packed contents, dependency advisories): sharedChecks
        ├── changelog.js         ← Semver helpers, parseTopEntry(), classifyPreMergeHeading()
        ├── changes.js           ← Shared change fact set: classifyPath(), lineHits(), mirrorTestPath(),
        │                           diffPackageJsonFields(), findProcessExitCalls(), collectChanges()
        ├── context.js           ← Run context: repo constants, detectMode(), fetchBase(),
        │                           createScratch(), createContext(), isInside(), resolveFuture(),
        │                           HarnessError
        ├── index.js             ← Module API: runReleaseCheck(), listChecks(), formatReport(), toJson()
        ├── pack.js              ← requiredPackEntries(), comparePack(), findMissingDistEntries()
        ├── report.js            ← buildReport(), human table renderer, toJson(), check-list rendering
        └── runner.js            ← Result model (STATUS, NOT_RUN_REASON, pass/fail/notRun/review,
                                    summarize, exitCodeFor) and the check runner
```

Plain JavaScript with no build step, type-checked via `npm run typecheck`.

### `scripts/lib/git.js` contract

- **Injected spawner.** `createGit({run, repo, timeoutMs})` returns a `GitClient` bound to one
  repository root. Every git process goes through the injected `run` (the `run` of an `exec`
  object), so a fake `exec` intercepts git too. Every call passes `cwd: repo`, `capture: 'text'`
  and `GIT_OPTIONAL_LOCKS=0`.
- **Read-only allowlist.** Only `branch --show-current`, `fetch origin`, `rev-parse`, `rev-list`,
  `merge-tree`, `diff`, `show`, `status`, `ls-files`, `tag --list`, `log` and `version` can be
  issued; anything else throws before `run` is called. `--output`, `--ext-diff`, `--textconv`
  and `--open-files-in-pager` are rejected. Two allowed commands still write by design:
  `fetch origin` updates remote-tracking refs and `FETCH_HEAD`, and `merge-tree --write-tree`
  writes unreferenced objects. No ref, index or working-tree file changes.
- **Argument safety.** `assertRef()` rejects empty refs, a leading `-`, whitespace, control
  characters and NUL; path arguments are preceded by a literal `--` (`showFile` passes a single
  validated `ref:path` argument instead).
- **Errors.** A non-zero exit, timeout or spawn failure throws `GitError` (`exitCode`, `stderr`,
  `timedOut`, `spawnError`), never empty output. `revParse` returns `null` when the ref does not
  resolve, `showFile` returns `null` when the file is absent.
- **Per-call options.** Every call accepts `timeoutMs` (overrides the client default) and `env`
  (extra child environment). `fetchOrigin({timeoutMs, env})` forwards both. Caller `env` is merged
  under the fixed keys `GIT_TERMINAL_PROMPT=0`, `LC_ALL=C` and `GIT_OPTIONAL_LOCKS=0`, which a
  caller cannot override.
- **Methods.** `currentBranch`, `fetchOrigin`, `revParse`, `aheadBehind` (`{behind, ahead}`),
  `mergeTreeConflicts` (`{clean, files}`), `changedFiles` (diff of `base...HEAD`, parsed from
  `-z --name-status`), `showFile`, `tags({merged})`, `logSince`, `readWorkingTreeStatus`
  (`{entries: [{status, path, origPath?}]}` from `-z` porcelain), `trackedFiles`, `version`.
- **Git version.** `mergeTreeConflicts` needs git 2.38 or newer; older versions surface as a
  `GitError` (exit 129), which callers must report as not run rather than as a failure.

### `scripts/lib/release-check/context.js` contract

- **Constants.** Plain exports, no configuration file: `BASE_REF` (`origin/main`), `RELEASE_BRANCH`
  (`main`), `PACK_POLICY` (deep-frozen `PackPolicy`: `forbidden` `src/`, `tests/`, `fixtures/`, `scripts/`,
  `docs/agents/`; `allowed` `docs/agents/project-manifest/`; `required`
  `docs/agents/project-manifest/README.md`), `TIMEOUTS` (npm ci/test/build/typecheck 15 min, pack and
  audit 5 min, git 1 min, fetch 60 s), `SCRATCH_PREFIX` (`cli-menu-release-check-`) and `MODES`
  (`release`, `pre-merge`). Checks read them through `ctx`.
- **`createContext({exec, repo, mode?, noFetch?, scratch?})`.** `exec` is required and has no
  default. Builds `ctx.git` once with `createGit({run: exec.run, repo, timeoutMs: TIMEOUTS.git})`,
  detects the mode, records tool versions, creates the scratch directory and runs `fetchBase()`
  itself (`noFetch` skips it). The scratch location is validated before any git work. If any step
  after scratch creation throws, the directories the tool created are removed and the original
  error is rethrown (see Scratch directory).
- **Mode.** `detectMode()`: branch `main` gives `release`, any other branch `pre-merge`, a detached
  HEAD `null` (`modeSource: 'branch'`). A `mode` override wins with `modeSource: 'flag'`; an
  invalid value throws `HarnessError`.
- **Fetch.** `fetchBase()` runs `git fetch origin` with `GIT_TERMINAL_PROMPT=0`,
  `GCM_INTERACTIVE=never` and a 60 s timeout, and sets `ctx.fetch = {status, detail}` with status
  `ok`, `failed` or `skipped`. A failed fetch is data, not an error; URL userinfo in its detail
  (`scheme://user:secret@host`) is redacted to `scheme://***@host`. It also refreshes
  `ctx.baseResolved`.
- **Tool versions.** The git version is `ctx.gitVersion` (a string), not `ctx.git.version`, because
  `ctx.git` is the `GitClient`; the report builder maps it to `context.git.version` in the JSON
  output. npm is `ctx.npm = {via, version}` (resolution tier and version, `version` is `null` if
  unreadable), or `null` when npm cannot be resolved.
- **Scratch directory.** `createScratch()` makes a new directory under `os.tmpdir()` (or the
  requested one) and keeps it after a successful run. It returns `{path, createdRoot}`
  (`ScratchDirectory`): `path` is the realpath, `createdRoot` is the first directory the call
  actually created (the `mkdtemp` path by default, or `null` when the requested directory and all
  its parents already existed). A requested value that is blank after trimming, or whose realpath
  lies inside the repository, is rejected with `HarnessError`, which the CLI reports as a harness
  problem (exit code 2). When context creation fails later (for example a non-git `--repo`),
  `createContext()` removes only `createdRoot`, so pre-existing directories and their contents
  survive.

### `scripts/lib/release-check/changes.js` contract

- **Facts, not policy.** The module reports what changed; it holds no list of interactive modules,
  no public-surface file list and no manifest-document mapping. Those judgements stay in the
  `release-check` skill, so a new `src/` pattern changes the skill, not the tool.
- **`collectChanges(ctx, base)`.** Runs `ctx.git.changedFiles(base)` (`git diff --name-status -z
  <base>...HEAD`) once per base and memoises the promise on `ctx` (a `WeakMap`), so any number of
  checks share one diff. A failed derivation is evicted and retried on the next call. Returns a
  `ChangeSet`: `files`, `groups`, `packageJsonChanges`, `lineHits` and `mirrorTests`.
- **`classifyPath(path)`.** Puts a path into exactly one group: `src`, `tests`, `manifestDocs`
  (`docs/agents/project-manifest/`), `docs` (all other `docs/`), `changelog`, `packageJson`,
  `tooling` or `other`. Backslash paths are normalised.
- **`lineHits`.** Per added or modified `src/` file read at `HEAD`, the lines matching
  `SIGINT_PATTERN` (`SIGINT|setRawMode|restoreTerminal|exitRawMode|process.off|removeListener`),
  as `{line, text}` with 1-based line numbers. Deleted files are excluded, and so are renamed and
  copied files (only status `A` and `M` are scanned).
- **`mirrorTests`.** Per added or modified `src/` file, `{path, exists, changed}` for the expected
  test file `tests/<path>.test.ts`. The mapping is strictly mirrored, so a test in a flat layout
  (for example `tests/changelog.test.ts` for `src/changelog/index.ts`) reports `exists: false`;
  the skill must judge those rather than treat them as missing.
- **`packageJsonChanges`.** Added, removed or changed values of the tracked `package.json` fields
  (`PACKAGE_JSON_FIELDS`, including `exports` and the dependency maps). The base side is read at
  the tip of `base`, not at the merge base, because `merge-base` is not on the git allowlist. If
  the base has advanced since the branch diverged, base-side changes can be attributed to the
  branch.
- **`findProcessExitCalls(text, file)`.** JavaScript form of the skill's M3 regex
  `/^\s*([^\s*/].*)?process\.exit\s*\(/`: hits code lines and ignores comment lines starting
  with `*` or `//`.

### `scripts/lib/release-check/checks/shared.js` contract

- **Export.** `sharedChecks`, a frozen array of the six mode-independent checks in table order.
  Each descriptor has `id`, `title`, `needs: ['npm']` and, except S0, a `requires` dependency:
  S1, S2, S3 and S5 require `S0`; S4 requires `S3`.
- **Checks.** S0 `npm ci`; S1 `npm run typecheck`; S2 `npm test`; S3 `npm run build` plus every
  `main`, `module`, `types` and `exports` entry file of `package.json` on disk; S4
  `npm pack --dry-run --json --ignore-scripts` compared with `comparePack()`; S5
  `npm audit --omit=dev --audit-level=high --json`.
- **Spawning.** npm runs only through `ctx.exec.runNpm` with log capture in `ctx.scratch`, and the
  checks read the logs back. Every result carries the rerunnable `command` and the `log` path. A
  spawn failure gives NOT_RUN `tool-missing`, a timeout gives FAIL, and output that classifies as
  a network failure gives NOT_RUN `network`.
- **Derived lists.** S3 and S4 derive the expected entries from `package.json` (S3 through
  `findMissingDistEntries()`, whose misses are listed in `evidence.missing`), so there is no
  hand-maintained dist list. S4 passes `PACK_POLICY` to `comparePack(paths, pkg, policy)`: it fails on a
  packed path with a `forbidden` prefix and no `allowed` prefix, on an absent `required` path
  (reported in `missing` after the entry files, deduplicated) and on a `files` entry with no packed
  path; unexpected top-level entries are notes. The S4 evidence carries the `policy`. The `files`
  field of `package.json` is limited to `dist`, `docs/*.md` and `docs/agents/project-manifest`.
- **Notes and evidence.** S0 collects `npm warn` lines (at most 10) and a non-zero vulnerability
  summary as notes. S2 adds the parsed Vitest summary (files and tests passed, skipped) to
  `evidence` when the log has one, and still passes on exit 0 without it. S5 reports below-high
  advisory counts as notes and fails on any other npm error code or a non-zero exit.
- **Unparseable JSON.** Pack or audit output that does not parse is a FAIL whose detail points to
  the log.
- **Timeouts.** S1 uses `TIMEOUTS.typecheck`; S3 uses `TIMEOUTS.npmBuild`.
- **Shared helpers.** `runNpmStep`, `refs`, `abnormal` and `failureDetail` are exported for reuse
  by `release.js` (R4).
- **Trust.** The checks run the repository's own scripts (`npm ci`, `npm test`, `npm run build`),
  so the tool belongs on trusted checkouts only.

### `scripts/lib/release-check/checks/release.js` contract

- **Export.** `releaseChecks`, a frozen array: R1, R2.version, R2.finalized, R2.bump, R3, R4, R5.
  All have `modes: ['release']`. R2 is split so each result is purely mechanical or purely
  evidence. `latestTag()`, `readChangelogTop()` and `tagGapOutcome()` are also exported;
  `tagGapOutcome()` is the tag-gap rule shared by R3 and the pre-merge M2.tag.
- **R1 Branch state** (`needs: git, fresh-base`). Passes only when `ctx.git.aheadBehind(baseRef)`
  is `0 0`; `evidence` is `{behind, ahead, baseline}`. A failed fetch or missing `origin/main`
  is reported through the runner's `fresh-base` need (NOT_RUN `network` or `unavailable`).
- **R2.version.** PASS only when the top changelog version is strictly greater than the
  `package.json` version; equal, lower, unparsable or missing is FAIL.
- **R2.finalized.** FAIL while the `**WIP; UNRELEASED**` marker is present. A top entry without a
  summary paragraph only adds a note; the status does not change.
- **R2.bump** (`kind: evidence`). Always REVIEW (NOT_RUN `unavailable` when no release tag is
  reachable). Evidence: bump kind, `latestTag`, `git log --oneline <latestTag>..HEAD`, and the
  grouped files and `packageJsonChanges` from `collectChanges(ctx, latestTag)`; it issues no
  `git diff` of its own. `latestTag()` is the highest semver tag reachable from `HEAD`, not
  `git describe`. Whether the bump matches the change is the skill's judgement.
- **R3 Git tag gap.** FAIL when `X.Y.Z` or `vX.Y.Z` exists for the changelog version.
- **R4 Publish access** (`needs: npm`). `npm whoami`: PASS with `evidence.account`; auth failure
  (`E401`/`ENEEDAUTH`) is FAIL with fix `npm login` and a detail starting "action needed";
  a network failure is NOT_RUN `network`. It reuses the `runNpmStep`, `refs`, `abnormal` and
  `failureDetail` helpers exported from `shared.js` and `TIMEOUTS.git`.
- **R5 Git working tree** (`requires: S3`, `needs: git`). Runs its own `git status --porcelain=v1
  -z --untracked-files=normal`, so a user's `status.showUntrackedFiles=no` cannot hide files;
  PASS only when empty, otherwise FAIL with `evidence.entries` (the detail lists at most 10).

### `scripts/lib/release-check/checks/pre-merge.js` contract

- **Export.** `preMergeChecks`, a frozen array: M1, M2.heading, M2.version, M2.tag, M2.entry,
  M3.deps, M3.exit, M3.sigint, M3.tests, M3.docs, M4, all with `modes: ['pre-merge']`. The M3
  checks sit between M2.entry and M4, matching the check inventory.
- **M1 Merge readiness** (`needs: git, fresh-base`). PASS on a clean `git merge-tree --write-tree
  --name-only origin/main HEAD`, FAIL listing the conflicting files on exit 1. NOT_RUN
  `unavailable` when git is older than 2.38 or merge-tree exits above 1 (the detail says which); a
  missing `origin/main` or failed fetch is handled by the runner's `fresh-base` need. Notes cover
  a branch that is behind the base or has no commits ahead. Evidence has `baseline: 'origin/main'`.
- **M2.heading** (`needs: git, base`). Classifies the top changelog entry through
  `classifyPreMergeHeading()` against the latest tag (the highest semver tag merged into `HEAD`,
  not `git describe`; no tag counts as ahead). Evidence: `{version, latestTag, wip, summary, row}`.
  "Finalized ahead of release" is a PASS with a note.
- **M2.version.** FAIL when `package.json` `version`, `package-lock.json` `version` or
  `packages[""].version` differs from `origin/main` at `HEAD` or in the working tree. When the
  working tree already equals the base the detail says it is fixed in the working tree and needs a
  commit. The fix names both files.
- **M2.tag.** Shares `tagGapOutcome()` with R3.
- **M2.entry** (`kind: evidence`). PASS when no `src/` file and no `exports`/`dependencies` field
  changed; otherwise REVIEW with questions about changelog coverage and breaking changes. It reads
  `collectChanges(ctx, baseRef)` and issues no `git diff` of its own.
- **M3.deps.** FAIL when `package.json` `dependencies` is non-empty (evidence lists the names);
  PASS otherwise. Enforces the zero-production-dependencies invariant.
- **M3.exit.** Walks `src/**/*.ts` in the working tree and runs `findProcessExitCalls()` on each
  file. FAIL with `file:line` hits for a code-line `process.exit(`; comment lines starting with `*`
  or `//` are ignored. FAIL when `src/` is missing.
- **M3.sigint, M3.tests, M3.docs** (`kind: evidence`, `needs: git, base`). Each projects
  `collectChanges(ctx, baseRef)` and issues no `git diff` of its own. M3.sigint is PASS when no
  `src/` file changed, otherwise REVIEW with the per-file SIGINT-pattern line hits. M3.tests is
  PASS when every changed `src/X.ts` has a changed `tests/X.test.ts`, otherwise REVIEW listing
  unchanged or missing mirror tests and the other changed test files. M3.docs counts all four
  dependency fields (`dependencies`, `devDependencies`, `peerDependencies`,
  `optionalDependencies`); it is PASS when no `src/` file and no such field changed, otherwise
  REVIEW with grouped evidence (added and changed `src/` files, manifest documents, README). The
  tool holds no interactive-module list, public-surface list or manifest-document mapping; those
  judgements stay in the skill.
- **M4 Branch hygiene** (`requires: S3`). FAIL on a tracked `dist/` file or `.tgz`. Notes: the
  uncommitted change list, a modified `.claude/skills/release-check/SKILL.md` ("the skill file
  itself is uncommitted") and `.log` or image files in the diff. The diff scan is skipped with a
  note when `origin/main` does not resolve.

### `scripts/release-check.js` and the module API contract

- **Exit codes.** 0 no FAIL and no NOT RUN; 1 at least one FAIL; 2 usage or harness error (bad
  flag, unknown id, mode-specific id outside the active mode, detached HEAD with a mode-specific
  selection and no `--mode`, not a git repository, scratch or `--output` inside the repository,
  Node < 22), with no results produced; 3 no FAIL but at least one NOT RUN. The entry point sets
  `process.exitCode` and never calls `process.exit()`, so large JSON on a pipe is flushed.
- **Flags.** `--json`, `--output <file>` (UTF-8 JSON, must be outside the repository; ignored by
  `--list`), `--only <ids>`, `--skip <ids>` (ids, steps such as `M3`, or groups `S`, `R`, `M`;
  comma-separated or repeated; a skipped check is NOT RUN `skipped`), `--mode release|pre-merge`,
  `--no-fetch`, `--scratch <dir>`, `--repo <dir>`, `--verbose` (adds each result's evidence; does
  not stream child output), `--list`, `--help`.
- **`--list`.** Prints the check inventory without needing a git repository. With `--json` the
  shape is `{schemaVersion: 1, checks: [{id, step, title, kind, modes, requires, needs}]}`.
- **Report.** The JSON report carries `schemaVersion: 1`. The human table labels results `PASS`,
  `PASS (noted)`, `FAIL`, `NOT RUN (<reason>)` and `REVIEW`, followed by a "Needs review" section.
  Neither format ever emits a readiness verdict (`READY`, `NOT READY`, `ACCEPTED`).
- **Module API (`scripts/lib/release-check/index.js`).** `runReleaseCheck(options)` requires
  `options.exec` and throws a `TypeError` without it (there is no default exec); it validates
  mode-specific selections after the context is created, so a fetch may run before an exit-2.
  Also exports `listChecks()`, `formatReport(report, {color, verbose})`, `toJson(report)`,
  `formatList()`, `parseCliArgs()`, `usageText()`, `SCHEMA_VERSION` and the error classes
  `UsageError`, `HarnessError`, `SelectionError`, `RegistryError`.

### `scripts/lib/exec.js` contract

- **No shell.** Every spawn uses `shell: false`. npm is resolved by `resolveNpm()` in order:
  `npm_execpath` naming an existing `npm-cli.js` (run as `node npm-cli.js ...`), then `npm` on
  PATH (POSIX) or a literal-argument `cmd.exe /d /s /c` fallback (Windows), otherwise `null`.
  The `cmd.exe` fallback throws on any argument outside `/^[A-Za-z0-9@._:=\/-]+$/`.
- **Injected, never implicit.** Nothing constructs an exec object at import time; the two
  production entry points call `createExec()` (returns `{run, runNpm, resolveNpm}`) and pass it
  down, so tests cannot spawn a real npm by accident.
- **Capture modes.** `'log'` writes stdout, stderr and a combined log (mode `0o600`) into
  `logDir` and returns the paths; `'text'` returns strings. A missing `logDir` in `'log'` mode
  throws a `TypeError` up front. Spawn failures are reported as `spawnError`, not thrown.
- **Environment.** Children receive `process.env` plus `npm_config_update_notifier=false`,
  `npm_config_fund=false` and `NO_COLOR=1`.
- **Timeouts.** On `timeoutMs` the direct child is killed; after a 1s grace the stdio pipes are
  destroyed and `run()` settles with `timedOut: true`. There is no process-group kill, so a
  grandchild that inherited the pipes may outlive a timed-out call.
- `classifyFailure(stdout, stderr)` returns `'network'`, `'auth'` or `null` for captured npm output.

---

## Tests (`tests/`)

```
tests/
├── integration.test.ts          ← End-to-end tests for createMenu()
├── changelog.test.ts            ← Changelog sub-path utilities (readChangelogVersion() and related)
├── colors.test.ts               ← ANSI color helper tests
├── create-menu.test.ts          ← createMenu() unit tests
├── help.test.ts                 ← printHelp() / printCommandHelp() / printHelpJson() tests
├── parser.test.ts               ← parseArgs() / parseFlags() tests
├── suggest.test.ts              ← suggestSimilar() tests
├── preflight.test.ts            ← PreflightError / checkNodeVersion() tests
├── node-floor.test.ts           ← Guard: Node floor agrees across MIN_NODE_MAJOR, engines, tsup, CI
├── runners.test.ts              ← runScript() / runLongScript() / sh() tests
├── screen.test.ts               ← clearScreen() / waitForKey() tests
├── prompts/
│   └── checkbox-prompt.test.ts  ← runCheckboxPrompt() / reducer / renderer tests
├── menu/
│   ├── interactive.test.ts      ← showInteractiveMenu() tests
│   └── renderer.test.ts         ← renderMenu() tests
├── scripts/
│   ├── helpers/
│   │   └── temp-git-repo.ts     ← Shared release-check test helper: createTempGitRepo() (temp clone with a
│   │                               local bare origin, auto-cleanup), gitOnlyExec(), runCli(). May import
│   │                               node:child_process; runCli is the only sanctioned spawn of release-check.js
│   ├── cli-menu.test.ts         ← Static scan of scripts/cli.js: delegation to the tool, no child_process,
│   │                               single createExec(), removed helpers absent
│   ├── lib/
│   │   ├── exec.test.ts         ← run() / resolveNpm() / runNpm() / classifyFailure() / createExec() tests
│   │   └── git.test.ts          ← GitClient tests (recording fake run, plus real temp repositories)
│   └── release-check/
│       ├── args.test.ts         ← parseCliArgs() and usage text tests
│       ├── changelog.test.ts    ← Semver and changelog heading tests
│       ├── cli.test.ts          ← scripts/release-check.js end to end via runCli() against temp repositories
│       ├── checks-index.test.ts ← CHECKS registry test against the transcribed check inventory
│       ├── checks-pre-merge.test.ts ← M1, M2.*, M3.* and M4 tests (temp repositories with a bare origin;
│       │                               merge-tree cases skip on git older than 2.38)
│       ├── checks-release.test.ts ← R1 to R5 tests (temp git repositories, fake npm exec)
│       ├── checks-shared.test.ts ← S0 to S5 tests with a fake exec (never spawns npm)
│       ├── changes.test.ts      ← Change fact set helpers and collectChanges() (temp git repositories)
│       ├── context.test.ts      ← Constants, mode detection, fetch outcomes, scratch checks, tool versions
│       ├── read-only.test.ts    ← Static scans of scripts/ and tests/scripts/ (spawn, exec and git boundaries) and a
│       │                           before/after read-only snapshot test (refs, git status, index mtime)
│       ├── pack.test.ts         ← Pack comparison and dist entry tests
│       ├── report.test.ts       ← Human report, JSON report and list rendering tests
│       ├── runner.test.ts       ← Result model and runner tests (synthetic checks, fake exec), plus the runReleaseCheck() no-exec TypeError test
│       └── skill-drift.test.ts  ← Static drift guard: .claude/skills/release-check/SKILL.md (tool flags, step headings
│                                   except M5, dotted check ids, exit codes) and the api-surface.md "Flags:" line
│                                   against usageText() and CHECKS; includes altered in-memory negative cases
└── setup/
    ├── checkbox-menu.test.ts    ← runCheckboxMenu() tests
    └── runner.test.ts           ← runSetup() tests
```
