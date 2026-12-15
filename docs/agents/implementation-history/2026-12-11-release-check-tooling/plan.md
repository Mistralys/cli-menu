# Plan

## Plan Audit Cycles
- Audits: 2 (Sonnet 5.5 ×2) — Plan Auditor v1.15.0
- Architectural Reviews: 1 (Sonnet 5.5 ×1) — Plan Architect Reviewer v2.7.0

## Prior Project Context

No strategic vision is recorded for cli-menu, and the three earlier projects (phases A–C) carry no outcome summaries. Four stored insights shaped this design:

- `2cd87f16-2556-4523-af27-0b88a6adbf0b`: write guards as a declarative registry of descriptors that return structured results, let one runner own the exit code, and pull pure predicates out so they can be tested with synthetic input. The check registry and runner below follow this directly.
- `b610120e-bd5d-4490-8a3b-46873d6711b2`: in a git wrapper, validate refs in one place and always put a literal `--` before paths. `scripts/lib/git.js` follows this.
- `48607cdb-51a9-4483-a9ec-28b4ead77b23`: test every guard against a synthetic failing input, not only against clean real data.
- `c7f214a5-b90b-46cd-9207-6adbe0357488`: test file-read failures by putting a directory where the file is expected.

## Summary

Move the mechanical steps of the `release-check` skill (`.claude/skills/release-check/SKILL.md`) into one deterministic, cross-platform Node program at `scripts/release-check.js`. It uses Node built-ins only and does not depend on `dist/`. Every check returns a structured result. Output is a human-readable table by default and JSON for agents. The process exit code reflects failures. One check or a subset can be selected. The tool gathers facts: it detects the mode, runs the commands, classifies the changelog heading and collects evidence. The skill keeps every judgement (SIGINT cleanup, test coverage, bump-versus-change, ACCEPTED waivers) and the READY / NOT READY verdict. `npm run release-check`, the developer menu (`scripts/cli.js`), CI and the skill all call this one implementation. The old menu-embedded release check, which always exits 0, is removed.

## Architectural Context

- **Library.** TypeScript in `src/`, built by tsup into `dist/` (`tsconfig.json` includes only `src/`). It has zero production dependencies, and library code never calls `process.exit()` (`docs/agents/project-manifest/constraints.md` §1–§2).
- **Developer menu.** `scripts/cli.js` is the only file in `scripts/`. It dogfoods the built library: it imports `createMenu`, `sh`, `NPM`, `C`, `log`, `waitForKey`, `checkNodeVersion` from `dist/index.js` and `readChangelogVersion`/`readPackageVersion` from `dist/changelog/index.js`, and it exits when `dist/` is missing. Its `release-check` command (L96–L248) covers seven checks, has no branch awareness and always ends with exit code 0. `menu.sh` and `menu.cmd` install dependencies and build before they launch it. `package.json` maps `release-check` and `menu` to it.
- **Skill.** `.claude/skills/release-check/SKILL.md` (working-tree version) defines modes, shared checks S0–S5, release checks R1–R5 and pre-merge checks M1–M5. It also defines the report results and the verdicts. Today it embeds bash scripts, `node -e` snippets and `grep -E` commands for the agent to run.
- **Tests.** Vitest runs `tests/**/*.test.{js,ts}`. Tests mirror `src/`. Spawn is mocked through `vi.mock('node:child_process', …)` (`tests/runners.test.ts`). Temp paths come from `os.tmpdir()`, and fixtures live under `fixtures/` in lower-kebab directories.
- **CI.** `.github/workflows/ci.yml` runs Node 22 on Ubuntu and Windows: `npm ci`, typecheck, test, build, and an inline `node -e` that checks four `dist/` entry files.
- **Packaging.** `files: ["dist", "docs"]`. `scripts/` is not published, and the skill's S4 already forbids `scripts/` in the packed output.

## Approach / Architecture

### Folder decision: reuse `scripts/`

The tool goes into `scripts/`. No `tools/` folder is created. Reasons:

1. **The workspace already has a convention.** In the sibling `ai-insights` repository, `scripts/` holds single-file entry programs, including its own `cli.js` menu, with shared helpers in `scripts/lib/`. `tools/` holds only a self-contained tool that has its own `package.json` (`tools/browser/`). The release-check tool is an entry program with helpers and no package of its own, so it belongs in `scripts/` under that convention. AI Insights has no written canon on this, but agents moving between these repositories find the same layout in both.
2. **No churn.** `menu.sh`, `menu.cmd`, `package.json`, `constraints.md` §2 and the skill's S4 forbidden list all name `scripts/` already. Moving to `tools/` would rename five references and buy no capability.
3. **The S4 forbidden list needs no new entry.** The request assumed a new folder would have to be added to S4's forbidden list. Since `scripts/` is reused, that list already covers the tooling.

The case for `tools/` was the name: `scripts` collides with the `package.json` `scripts` field. This is weighed in Considered Alternatives and found too weak to justify the churn.

### Layout (all new unless marked)

```
scripts/
├── cli.js                       ← (existing) developer menu; check logic replaced by calls into the tool
├── release-check.js             ← NEW entry point: args → run → report → process.exitCode
├── tsconfig.json                ← NEW: allowJs + checkJs + noEmit for release-check.js and lib/**
└── lib/
    ├── exec.js                  ← NEW: the only spawn point — shell-less spawn, npm resolution, log files, timeouts, failure classification
    ├── git.js                   ← NEW: read-only git client factory createGit({run, repo}) (allowlisted subcommands; spawns through the injected run)
    └── release-check/
        ├── index.js             ← NEW: module API — runReleaseCheck(), listChecks(), formatReport(), toJson()
        ├── context.js           ← NEW: repo constants (BASE_REF, RELEASE_BRANCH, FORBIDDEN_PACK_PREFIXES, WIP_MARKER, TIMEOUTS), detectMode(), fetchBase(), tool versions, scratch directory
        ├── runner.js            ← NEW: STATUS, NOT_RUN_REASON, result factories, summarize(), exitCodeFor(); selection, ordering, `requires` blocking, `needs` resolution, internal-error capture
        ├── args.js              ← NEW: node:util parseArgs wrapper, id/group expansion, usage errors
        ├── report.js            ← NEW: human table, review section, summary line; JSON serialisation
        ├── changelog.js         ← NEW: parseSemver(), compareSemver(), bumpKind(); parseTopEntry(), classifyPreMergeHeading() (M2 table)
        ├── pack.js              ← NEW: requiredPackEntries(), comparePack(), findMissingDistEntries()
        ├── changes.js           ← NEW: collectChanges() — the one fact set behind every evidence check; pure helpers classifyPath(), lineHits(), mirrorTestPath(), findProcessExitCalls()
        └── checks/
            ├── index.js         ← NEW: CHECKS = [...SHARED_CHECKS, ...RELEASE_CHECKS, ...PRE_MERGE_CHECKS]
            ├── shared.js        ← NEW: S0–S5
            ├── release.js       ← NEW: R1–R5
            └── pre-merge.js     ← NEW: M1–M4
```

`exec.js` and `git.js` sit at `scripts/lib/` level, not inside `release-check/`. The named next consumer is the manifest-maintenance check (see Out of Scope), which needs the same safe spawn and read-only git access.

**Module granularity.** One module per concern, not per function group. The result model and the runner are one concern (the runner is the only producer and the only judge of results), so they share `runner.js`. Semver comparison exists only to compare changelog versions with `package.json` and tags, so it lives in `changelog.js`. Repo constants are read where the run context is built, so they live in `context.js` and reach checks through `ctx`. Every module above still has a mirrored test file and a pure, injectable seam; the consolidation removes files, not test boundaries. The tool is 12 modules under `release-check/` plus `exec.js`, `git.js` and the entry point.

### Language: plain ESM JavaScript, type-checked through JSDoc

The tool has to run on every Node ≥ 22 without a build step. Node 22.0 cannot run TypeScript, and a tsup build would recreate the `dist/` dependency this plan removes. So the tool is plain `.js`; `package.json` has `"type": "module"`, which makes these files ESM. Types are written as JSDoc `@typedef`/`@param`, and the new `scripts/tsconfig.json` (`allowJs`, `checkJs`, `strict`, `noEmit`, `module`/`moduleResolution` `NodeNext`, `types: ["node"]`, `include: ["release-check.js", "lib/**/*.js"]`) checks them. `npm run typecheck` becomes `tsc --noEmit && tsc --noEmit -p scripts/tsconfig.json`, so S1 and CI cover the tool too. `scripts/cli.js` stays outside that include: it imports `dist/` dynamically, so its types would resolve to `any` and add nothing.

### Check descriptor, result and status model

The model refines design point 1. The request asked for three statuses; this plan adds a fourth, `REVIEW`, for the reason given below.

```js
/** @typedef {'PASS'|'FAIL'|'NOT_RUN'|'REVIEW'} Status */
/** @typedef {'skipped'|'blocked'|'tool-missing'|'network'|'unavailable'|'internal-error'} NotRunReason */
/** @typedef {{
 *   id: string,                 // 'S0', 'R2.version', 'M3.sigint'
 *   step: string,               // skill row it rolls up into: 'S0', 'R2', 'M3'
 *   title: string,
 *   kind: 'mechanical'|'evidence',
 *   modes: ('release'|'pre-merge')[],
 *   requires?: string,          // one prerequisite check id: ordering + blocking within one run
 *   needs?: ('npm'|'git'|'fresh-base'|'base')[],
 *   run: (ctx: CheckContext) => Promise<CheckOutcome>
 * }} CheckDescriptor */
/** @typedef {{
 *   id: string, step: string, title: string, kind: 'mechanical'|'evidence',
 *   status: Status,
 *   notRunReason: NotRunReason|null,
 *   detail: string,             // one line, the evidence or the failing output
 *   notes: string[],            // warnings and observations; PASS + notes renders as "PASS (noted)"
 *   review: string[],           // open questions for the agent (evidence checks only)
 *   fix: string|null,           // suggested fix on FAIL (never applied by the tool)
 *   evidence: Record<string, unknown>, // check-specific, documented per check
 *   command: string|null,       // the underlying command, for a manual rerun
 *   log: string|null,           // absolute path of the captured output in the scratch directory
 *   durationMs: number
 * }} CheckResult */
```

Invariants are enforced in `runner.js`; if a check breaks one, the runner turns its result into `NOT_RUN` / `internal-error`:

- A **mechanical** check returns only PASS, FAIL or NOT_RUN.
- An **evidence** check returns only PASS (nothing is left to judge, for example "no interactive module changed"), REVIEW or NOT_RUN. It never returns FAIL, so the tool cannot reach a judgement verdict on its own.
- A check that throws becomes NOT_RUN with `internal-error` and the stack in `evidence.error`. A bug in the tool must never look like a defect in the code under check.

**Why a fourth status (challenging design point 1).** With only PASS, FAIL and NOT_RUN, an evidence-only item such as the SIGINT evidence has no honest status. PASS would grant a judgement, FAIL would invent a defect, and NOT_RUN would hide that facts were in fact gathered. `REVIEW` means "facts gathered, the agent decides". It does not affect the exit code. NOT_RUN still never folds into PASS or FAIL. The alternative, three statuses plus a separate `evidence` section outside `results`, is weighed in Considered Alternatives.

**Granularity.** Skill steps that mix mechanical and judgement conditions (R2, M2, M3) are split into sub-checks with dotted ids, so each sub-check is purely mechanical or purely evidence. Every result carries `step`, the skill row it rolls up into. The skill aggregates sub-results into its own table row (see step 13).

### Check inventory

Order of execution is the order of this table; a check's `requires` prerequisite always precedes it in the table, so the order needs no graph resolution. `needs` are prerequisites the runner resolves before calling `run`. The dependency chains are one level deep: S0 gates S1, S2, S3 and S5; S3 gates S4, R5 and M4.

| Id | Step | Title | Kind | Modes | Requires | Needs | What the tool does | Status rule |
|----|------|-------|------|-------|-------|-------|--------------------|-------------|
| S0 | S0 | Clean install | mechanical | both | — | npm | `npm ci` | PASS on exit 0; FAIL otherwise; NOT_RUN `network` when the output classifies as a network failure. Notes: `npm warn` lines; a non-zero "found N vulnerabilities" summary (dev deps, informational). Fix: `npm install`, commit the lock file. |
| S1 | S1 | TypeScript type check | mechanical | both | S0 | npm | `npm run typecheck` (now also the tool) | PASS on exit 0. |
| S2 | S2 | Test suite | mechanical | both | S0 | npm | `npm test` | PASS on exit 0. Evidence: Vitest summary line parsed from the log when present (files/tests passed, skipped). |
| S3 | S3 | Build and dist output | mechanical | both | S0 | npm | `npm run build`, then every file named by `main`, `module`, `types` and each `exports` target exists on disk | PASS when build exits 0 and no entry file is missing; evidence lists `missing`. The entry list comes from `package.json`, not a hard-coded list. |
| S4 | S4 | Packed contents | mechanical | both | S3 | npm | `npm pack --dry-run --json --ignore-scripts`, stdout parsed | FAIL when a required entry is missing from the pack, a path starts with a forbidden prefix (`src/`, `tests/`, `fixtures/`, `scripts/`), or a `files` entry has no packed path. Notes: unexpected top-level entries. |
| S5 | S5 | Dependency advisories | mechanical | both | S0 | npm | `npm audit --omit=dev --audit-level=high --json` | PASS when no high/critical advisory exists; lower-severity counts become notes. NOT_RUN `network` when the JSON `error.code` (or stderr) is a network code. Any other error is a FAIL with the npm error code. |
| R1 | R1 | Branch state | mechanical | release | — | git, fresh-base | `git rev-list --left-right --count origin/main...HEAD` | PASS only on `0 0`; evidence `{behind, ahead, baseline:'origin/main'}`. |
| R2.version | R2 | Changelog version ahead | mechanical | release | — | — | top `## vX.Y.Z` heading vs `package.json` `version` | PASS when the changelog version is strictly greater. FAIL on equal, lower, unparsable or missing. |
| R2.finalized | R2 | Changelog entry finalized | mechanical | release | — | — | top heading carries `**WIP; UNRELEASED**`? | FAIL when the marker is present. Note when no summary paragraph is present (see Out of Scope on aligning R2 with M2). |
| R2.bump | R2 | Bump matches change | evidence | release | — | git | bump kind (`major`/`minor`/`patch`) of changelog vs `package.json`; `git log --oneline <latestTag>..HEAD`; the `collectChanges(<latestTag>)` fact set (changed files grouped by kind, `package.json` field changes) | REVIEW (always a judgement; the skill decides which changed files are public surface). |
| R3 | R3 | Git tag gap | mechanical | release | — | git | `git tag --list` | FAIL when `X.Y.Z` or `vX.Y.Z` exists for the changelog top version. |
| R4 | R4 | Publish access | mechanical | release | — | npm | `npm whoami` | PASS with `evidence.account`; FAIL on `E401`/`ENEEDAUTH` with fix `npm login` and the detail prefixed "action needed"; NOT_RUN `network` when offline. |
| R5 | R5 | Git working tree | mechanical | release | S3 | git | `git status --porcelain=v1 -z --untracked-files=normal` | PASS only when empty; evidence lists entries. |
| M1 | M1 | Merge-readiness | mechanical | pre-merge | — | git, fresh-base | rev-list counts; `git merge-tree --write-tree --name-only origin/main HEAD` | FAIL on exit 1 (evidence: conflicting files). NOT_RUN `unavailable` when git < 2.38 or exit > 1 (detail names which). Notes: `behind > 0` (integrate upstream), `ahead == 0` (nothing to merge). Evidence names `baseline:'origin/main'` explicitly. |
| M2.heading | M2 | Changelog heading | mechanical | pre-merge | — | git, base | parse top entry; latest tag = highest semver tag merged into HEAD; classify per the M2 table | WIP + ahead → PASS; no marker + summary + ahead → PASS with note "finalized ahead of release"; no marker + no summary → FAIL (fix: re-add the marker or run the changelog curator); not ahead → FAIL. Evidence: `{version, latestTag, wip, summary, row}`. |
| M2.version | M2 | Version fields untouched | mechanical | pre-merge | — | git, base | `package.json` `version`, `package-lock.json` `version` and `packages[""].version` at `origin/main` (`git show`), at `HEAD`, and in the working tree | FAIL when HEAD differs from base (committed bump). If the working tree already equals base, the detail says "fixed in the working tree, needs a commit". A working-tree-only bump is also a FAIL. The fix names both files. |
| M2.tag | M2 | No tag for entry version | mechanical | pre-merge | — | git | `git tag --list` | FAIL when `X.Y.Z`/`vX.Y.Z` exists for the top entry. |
| M2.entry | M2 | Entry covers the change | evidence | pre-merge | — | git, base | the `collectChanges('origin/main')` fact set; whether `CHANGELOG.md` is in the diff; top-entry change lines | PASS when no `src/` file and no `package.json` `exports`/`dependencies` changed (the `src` group is empty). Otherwise REVIEW with questions: does the entry describe the change; is it breaking. |
| M3.deps | M3 | Zero production dependencies | mechanical | pre-merge | — | — | read `package.json` `dependencies` | FAIL when non-empty. |
| M3.exit | M3 | No `process.exit()` in src | mechanical | pre-merge | — | — | scan `src/**/*.ts` lines with the skill's regex (JavaScript form `/^\s*([^\s*/].*)?process\.exit\s*\(/`) | FAIL with file:line hits. |
| M3.sigint | M3 | SIGINT cleanup evidence | evidence | pre-merge | — | git, base | from the fact set: per changed (A/M) `src/` file, the line hits for the skill's own grep pattern (`SIGINT\|setRawMode\|restoreTerminal\|exitRawMode\|process\.off\|removeListener`) | PASS when no `src/` file changed. Otherwise REVIEW: the skill decides which files are interactive modules and judges the hits by its SIGINT error-path table. |
| M3.tests | M3 | Source-to-test map | evidence | pre-merge | — | git, base | from the fact set: each changed `src/X.ts` → mirror `tests/X.test.ts` (exists, changed); the other changed test files, listed | PASS when every changed source has a changed mirror test. Otherwise REVIEW listing unchanged/missing ones. |
| M3.docs | M3 | Manifest documents | evidence | pre-merge | — | git, base | from the fact set: changed and added `src/` files, `package.json` dependency changes, changed files under `docs/agents/project-manifest/`, whether `README.md` changed | PASS when no `src/` or dependency change. Otherwise REVIEW (the agent applies the `AGENTS.md` table). |
| M4 | M4 | Branch hygiene | mechanical | pre-merge | S3 | git | `git status --porcelain=v1 -z`, `git ls-files -z -- dist`, tracked `*.tgz` in the diff | FAIL when `dist/` files or a `.tgz` are tracked. Notes: the uncommitted change list ("not part of the merge"); "the skill file itself is uncommitted" when `.claude/skills/release-check/SKILL.md` is modified; `*.log` or image files in the diff. |

M5 has no result of its own, matching the skill: a packed `.tgz` is reported by M4, and version or tag work by M2.

**One fact set behind the evidence checks** (`changes.js`). The five evidence checks (R2.bump, M2.entry, M3.sigint, M3.tests, M3.docs) do not each re-derive the diff. `collectChanges(ctx, base)` runs `git diff --name-status -z <base>...HEAD` once per base and memoises the result on `ctx`. It returns:

- `files`: every changed path with its git status (`A`/`M`/`D`/`R`).
- `groups`: the paths grouped by `classifyPath()` into `src`, `tests`, `manifestDocs` (`docs/agents/project-manifest/`), `docs` (other `docs/`, `README.md`), `changelog`, `packageJson`, `tooling` (`scripts/`, `.github/`, `.claude/`) and `other`. Path prefixes only; no content inspection.
- `packageJsonChanges`: which top-level `package.json` fields differ between base and HEAD (`version`, `exports`, `dependencies`, …), by comparing the two parsed objects.
- `lineHits`: for each changed A/M `src/` file, the line numbers and lines matching the skill's SIGINT grep pattern.
- `mirrorTests`: for each changed `src/X.ts`, the mirror `tests/X.test.ts` with `{exists, changed}`.

Each evidence check is a thin projection of this fact set plus a PASS condition that needs no judgement (an empty group). **Policy stays in the skill:** which modules count as interactive, what counts as public surface, and which manifest document a change requires are all rules the skill applies to the evidence. The tool holds no list of interactive modules, no public-surface list and no copy of the `AGENTS.md` maintenance table, so a new `src/` pattern changes the skill, not the tool. The only pattern the tool encodes is the skill's own grep expression, moved verbatim.

**Mode detection and fetch** (`context.js`, not checks):
- `git branch --show-current` gives the mode: `main` → `release`, a non-empty name → `pre-merge`, empty → `null` (detached HEAD).
- `--mode <release|pre-merge>` overrides the detection and records `modeSource: 'flag'`. CI pull-request checkouts are detached, so the override has a real consumer.
- When the selection contains mode-specific checks and the mode is `null`, the tool exits 2 with "detached HEAD: pass --mode". A shared-only selection runs without a mode.
- `git fetch origin` runs with `GIT_TERMINAL_PROMPT=0`, `GCM_INTERACTIVE=never` and a 60 s timeout. The outcome is recorded as `context.fetch = {status: 'ok'|'failed'|'skipped', detail}`.

### How NOT_RUN is determined (in this precedence order)

Six reasons. Every reason is part of the JSON contract the skill reads, so the vocabulary is kept to the distinctions the skill acts on differently.

1. **`skipped`.** The id was named in `--skip`. The row stays in the report so the gap is visible.
2. **`blocked`.** The check's `requires` prerequisite ran in the same invocation and ended FAIL or NOT_RUN. Two cases do not block, and both add a note to the dependent instead: a prerequisite that was skipped (S0 skipped on request means the user vouches for `node_modules`), and a prerequisite that was not selected at all ("S3 not run in this invocation; dist/ may be stale").
3. **`tool-missing`.** `npm` or `git` cannot be resolved or spawned (`ENOENT`/`EINVAL`).
4. **`network`.** Applies when `fresh-base` is needed and the fetch failed. With `--no-fetch` the check runs instead, with the note "origin/main not refreshed (--no-fetch)". Checks that only need `base` run on the existing `origin/main` with the note "fetch failed; origin/main may be stale". It also applies when an npm command's output classifies as a network failure (`ENOTFOUND`, `EAI_AGAIN`, `ECONNREFUSED`, `ECONNRESET`, `ETIMEDOUT`, `ENETUNREACH`, `EHOSTUNREACH`, `request to … failed`) or a fetch timed out.
5. **`unavailable`.** A precondition outside the code under check is missing: `origin/main` does not resolve (`git rev-parse --verify --quiet origin/main^{commit}`), or git is too old for `merge-tree --write-tree` (< 2.38). The detail names which; the skill treats both the same way (NOT RUN, environment problem).
6. **`internal-error`.** The check threw, or broke a status invariant.

**No test-environment detection.** The tool never inspects `VITEST` or any other test-runner variable. Protection against a test spawning real npm comes from injection instead (see Process execution): `runReleaseCheck()` has no default `exec`, so module-level tests always run against a fake, and the CLI tests always target a temp repository.

### Read-only guarantee

`scripts/lib/exec.js` is the only module that imports `node:child_process`. `scripts/lib/git.js` is the only module that issues git commands, and it does so through an injected spawner, never its own:

- **Wiring.** `git.js` exports `createGit({run, repo, timeoutMs})`, which returns a `GitClient` bound to one repository root. `run` is the `run` function of an `exec` object (see Process execution), so every git process goes through `exec.js` and through whatever `exec` the caller injected. `git.js` imports nothing from `exec.js` and nothing from `node:child_process`. The run context builds `ctx.git = createGit({run: ctx.exec.run, repo: ctx.repo, timeoutMs: TIMEOUTS.git})` once; checks, `context.js` and `collectChanges()` use only `ctx.git`. No other module passes `'git'` as a command to `run`.
- **`GitClient` methods** (all async, all bound to `repo`): `currentBranch()`, `fetchOrigin()`, `revParse(ref)`, `aheadBehind(base)`, `mergeTreeConflicts(base)`, `changedFiles(base)` (`-z --name-status`), `showFile(ref, path)`, `tags({merged})`, `logSince(tag)`, `readWorkingTreeStatus()`, `trackedFiles(path)`, `version()`, plus the low-level `git(args, options)` that every method calls and that enforces the rules below.
- **Allowlist.** It accepts these subcommands only: `branch --show-current`, `fetch origin`, `rev-parse`, `rev-list`, `merge-tree`, `diff`, `show`, `status`, `ls-files`, `tag --list`, `log`, `version`. Anything else, including `tag` without `--list`, `branch` with other arguments, and `add`, `commit`, `push`, `stash`, `checkout`, `reset`, `merge` and `rebase`, throws before spawning.
- **Lock-free.** Every call runs with `GIT_OPTIONAL_LOCKS=0`, so `git status` does not refresh `.git/index`.
- **Input validation.** Ref arguments go through one `assertRef()` (no leading `-`, no whitespace or control characters), and path arguments always follow a literal `--`.
- **Remaining writes, documented rather than hidden.** `git fetch` updates remote-tracking refs and `FETCH_HEAD`. `merge-tree --write-tree` writes unreferenced tree and blob objects into `.git/objects`, and `git gc` prunes them. No ref, index or working-tree file changes.
- **Other filesystem writes.** These are limited to `node_modules/` (S0), `dist/` (S3) and the scratch directory.

### Process execution (`scripts/lib/exec.js`)

- **No shell.** `spawn(command, args, { shell: false, windowsHide: true, cwd, env })`.
- **Two capture modes**, chosen by `run`'s `capture` option. `'log'` (npm commands) streams stdout and stderr into log files in the scratch directory and returns their paths; logs are not held in memory, so large test output cannot hit buffer limits. `'text'` (git commands, whose output is small) returns stdout and stderr as strings and needs no scratch directory, which lets the menu run git without one. `git.js` always passes `'text'`.
- **Timeouts.** Each command has a timeout from the `TIMEOUTS` constant in `context.js`, passed by the check in the `run` options (npm ci, test and build 15 min; pack and audit 5 min; git 1 min; fetch 60 s). A timeout kills the child and becomes FAIL (`detail: timed out after …`), except fetch and network-bound npm commands, which become NOT_RUN `network`.
- **Injected, never defaulted.** `exec.js` exports `createExec(options)`, which returns the real `{run, runNpm, resolveNpm}` object. Nothing in `scripts/lib/` constructs one implicitly: `runReleaseCheck({exec, …})` throws a `TypeError` (exit 2 at the CLI) when `exec` is missing. The two production callers, `scripts/release-check.js` and `scripts/cli.js`, are the only modules that call `createExec()`. Tests pass a fake `exec` that returns scripted results, so no module-level test can spawn npm. This replaces test-environment sniffing in shipped code.
- **Git in tests.** Because git runs through `ctx.exec.run`, a fake `exec` intercepts git as well. Pure check tests script git output through the fake. Git-dependent checks are tested against temp repositories with `gitOnlyExec()` from the test helper (step 12): its `run` forwards `'git'` to the real standalone `run` exported by `exec.js` and throws for any other command, and its `runNpm` throws and its `resolveNpm` returns `null`. A git-dependent test can therefore spawn real git in a temp repository but never npm. The helper and `tests/scripts/lib/exec.test.ts` are the only test files that import from `exec.js`.
- **`resolveNpm()`**, in order:
  1. `process.env.npm_execpath` when it names an existing `npm-cli.js` → `[process.execPath, npmCli, …args]`. This covers every `npm run release-check` invocation and the skill's documented call.
  2. POSIX: `npm` from `PATH`. Windows: `cmd.exe /d /s /c npm …`, never a direct `npm.cmd` spawn (EINVAL since CVE-2024-27980), and only when every argument matches `/^[A-Za-z0-9@._:=\/-]+$/`; otherwise it throws.
  3. Nothing resolves → `null` → NOT_RUN `tool-missing`.

  No install-layout guess (`npm-cli.js` next to `process.execPath`) is attempted: the research brief shows it already fails on the maintainer's Homebrew install, and the PATH tier covers every layout it would have covered. The resolution path is recorded in `context.npm = {via, version}`; CI's direct `node scripts/release-check.js --only S4` call exercises tier 2 on both Windows and Ubuntu.
- **Child environment.** `process.env` plus `npm_config_update_notifier=false`, `npm_config_fund=false` and `NO_COLOR=1`, to keep logs parseable.
- **`classifyFailure(stdout, stderr)`** returns `'network' | 'auth' | null`. It is a pure function, tested against captured samples.

### CLI (`scripts/release-check.js`)

| Flag | Meaning |
|------|---------|
| *(none)* | Run every check of the detected mode; human table on stdout. |
| `--json` | Write the JSON report to stdout. Progress goes to stderr, and only when stderr is a TTY. |
| `--output <file>` | Also write the JSON report, UTF-8, to `<file>`. This avoids shell redirection; Windows PowerShell 5 `>` writes UTF-16. The file must be outside the repository. |
| `--only <ids>` | Comma-separated ids or groups. `S`, `R`, `M` select a group, `R2` or `M3` selects all its sub-checks, `M2.version` selects one. Unselected checks are omitted from the output. |
| `--skip <ids>` | Same syntax; the selected checks are reported as NOT_RUN `skipped`. |
| `--mode <release\|pre-merge>` | Override mode detection. |
| `--no-fetch` | Do not run `git fetch origin`. |
| `--scratch <dir>` | Log directory. Default: a new `fs.mkdtemp(os.tmpdir()/cli-menu-release-check-)`, kept after the run. Must resolve (realpath) outside the repository. |
| `--repo <dir>` | Repository root. Default: the directory above `scripts/`, resolved from `import.meta.url`. Its consumer is the test suite, which runs the tool against temp repositories. |
| `--verbose` | Human mode: stream child output to stderr and print each result's evidence. |
| `--list` | Print the check inventory (id, step, title, kind, modes, requires, needs); `--json` makes it JSON. Needs no git repository. |
| `--help` | Usage. |

**Exit codes.** The entry point sets `process.exitCode` and never calls `process.exit()`, so large JSON on a pipe is flushed completely.

| Code | Meaning |
|------|---------|
| 0 | No FAIL and no NOT_RUN. REVIEW items may remain; the summary says so. |
| 1 | At least one FAIL. |
| 2 | Usage or harness error: unknown flag or id, a mode-specific id outside the mode, detached HEAD without `--mode`, not a git repository, scratch inside the repository, Node < 22. No results are produced. |
| 3 | No FAIL, but at least one NOT_RUN. |

Code 3 extends design point 1. Without it, a run where the registry was unreachable would exit 0, which a script would read as "all good". That is exactly the folding of NOT_RUN into a pass the design forbids.

### JSON shape (`schemaVersion: 1`)

```json
{
  "schemaVersion": 1,
  "tool": "cli-menu release-check",
  "startedAt": "2026-12-11T12:00:00.000Z",
  "repo": "/abs/path/cli-menu",
  "context": {
    "mode": "pre-merge", "modeSource": "branch",
    "branch": "feature-x", "head": "<sha>", "base": "origin/main",
    "fetch": { "status": "ok", "detail": "" },
    "platform": "win32", "node": "v22.12.0",
    "npm": { "via": "npm_execpath", "version": "10.9.0" },
    "git": { "version": "2.47.1" },
    "scratch": "C:\\Users\\…\\Temp\\cli-menu-release-check-abc123"
  },
  "results": [ { "id": "M2.heading", "step": "M2", "title": "Changelog heading", "kind": "mechanical",
                 "status": "PASS", "notRunReason": null, "detail": "v1.3.0 WIP, ahead of v1.2.0",
                 "notes": [], "review": [], "fix": null,
                 "evidence": { "version": "1.3.0", "latestTag": "v1.2.0", "wip": true, "summary": false, "row": "wip-ahead" },
                 "command": null, "log": null, "durationMs": 12 } ],
  "summary": { "pass": 14, "fail": 1, "notRun": 1, "review": 3,
               "failed": ["S5"], "notRunIds": ["R4"], "reviewIds": ["M2.entry", "M3.sigint", "M3.tests"] },
  "exitCode": 1
}
```

Any breaking change to this shape bumps `schemaVersion`. The skill states which version it reads.

### Human output and the summary the tool may print

A table `Check | Result | Detail` lists one row per result. Results render as `PASS`, `PASS (noted)` (PASS with notes), `FAIL`, `NOT RUN (<reason>)` and `REVIEW`, with notes and fixes indented below the row. A "Needs review" section follows, listing each REVIEW item's questions and condensed evidence. The output ends with:

```
Checks: 14 PASS, 1 FAIL, 1 NOT RUN, 3 REVIEW. Logs: <scratch>
This tool reports facts only. The readiness verdict belongs to the release-check skill or to you.
```

The tool never prints `READY`, `NOT READY`, `READY TO MERGE`, `READY FOR npm version` or `ACCEPTED`; a test asserts this. Colours are used only when stdout is a TTY and `NO_COLOR` is unset.

### Menu integration (`scripts/cli.js`)

The menu stays a dogfooding consumer of `dist/`, and its check logic is replaced:

- **Wiring.** At module level the menu builds `const exec = createExec()` and `const git = createGit({run: exec.run, repo: ROOT})`, with `ROOT` the repository root it already computes. These are the menu's two production-side construction calls; `createExec()` is not called anywhere else in the file.
- `release-check` (key `r`): calls `runReleaseCheck({exec, repo: ROOT, …})` from `scripts/lib/release-check/index.js`, imported under the alias `runToolReleaseCheck` so no local name collides with the removed menu helper. It prints `formatReport()`, then `waitForKey()`. Its docs point to `npm run release-check` for scripting, because `Command.run` returns `void` and cannot carry the exit code.
- `typecheck`, `test`, `build`: keep using the library's `sh(NPM, …)`. Streaming the output live is the point of these menu entries, and they dogfood `sh`.
- `verify-dist`: calls `findMissingDistEntries(repo: string): string[]` from `scripts/lib/release-check/pack.js` with `ROOT`, the same function S3 uses. It reads `package.json` and the filesystem only and spawns nothing.
- `git-status`: calls `git.readWorkingTreeStatus(): Promise<{entries: {status: string, path: string}[]}>` on the menu's `GitClient`, the same method R5 and M4 use through `ctx.git`. A git failure surfaces as an error message, not as a clean tree.
- Removed: the `node:child_process` import, `capture()`, `printCheck()`, `semverCompare()`, `checkDistOutput()`, `checkChangelogVersionAhead()`, `checkTagGap()`, `checkGitClean()`, and the local `runReleaseCheck()` definition.
- `preflightChecks: [() => checkNodeVersion()]`, so the default `MIN_NODE_MAJOR` (22) applies.

`package.json`: `"release-check": "node scripts/release-check.js"`. `"menu"` stays as it is.

## Rationale

- **One implementation, no `dist/` dependency.** S0 (clean install) and S3 (build) run before `dist/` exists or while it is broken, so the checker cannot be part of what it checks. Pointing `npm run release-check`, the menu, CI and the skill at the same module removes the three hand-maintained copies of the entry-file list and the always-0 exit code.
- **Facts versus judgement.** The tool computes only what has one deterministic answer: exit codes, version comparison, the changelog table row, tag existence, pack contents, regex hits, git counts. Each judgement in the skill gets a REVIEW item with the evidence attached. ACCEPTED and the verdict stay with the agent and the user.
- **Sub-check ids** give every result a single, honest status kind. The `step` field preserves the skill's report rows.
- **No shell, logs on disk, `process.exitCode`.** This fixes the failures seen in practice: zsh word splitting, exit codes lost in pipes, truncated output on pipes, and `npm.cmd` EINVAL on Windows.
- **Registry plus runner** (insight `2cd87f16-…`): every check is a descriptor with an injectable context (`ctx.exec`, `ctx.git`, `ctx.repo`), so the outcome mapping can be tested without running npm. Pure predicates (semver and changelog parsing, pack comparison, path classification and line hits, failure classification) are tested with synthetic input.
- **Speculative structure check.** Each new piece has a named consumer:
  - `scripts/lib/exec.js` and `git.js`: the release-check checks today, the manifest-maintenance follow-up next.
  - `--repo`: the tests.
  - `--output`: the skill on Windows PowerShell.
  - `--list`: agents outside the skill discovering ids.
  - `schemaVersion`: the skill.

  No plugin hooks, no configuration file and no generic "check framework" are introduced. Repo constants live in `context.js` as plain exports.
- **Sized to the problem** (architectural review, Decisions 1, 5, 6, 9). The first draft carried 17 modules, an `after` dependency list resolved as a graph, eight NOT_RUN reasons, five evidence checks each with its own heuristic, a test-runner guard in shipped code and a three-tier npm resolver. This plan keeps every testable seam and the safety properties (four statuses with enforced `kind` invariants, exit code 3, allowlisted git, no shell) and trims the rest: 12 modules, a single `requires` prerequisite per check, six NOT_RUN reasons, one shared change fact set with policy left in the skill, injected `exec` instead of `VITEST` sniffing, and a two-tier npm resolver.

## Considered Alternatives

| Decision | Chosen Shape | Alternatives Considered | Trade-Off Summary |
|----------|--------------|-------------------------|-------------------|
| Folder | Reuse `scripts/` with `scripts/lib/` | Replace with `tools/` (move `cli.js` to `tools/menu.js`); both folders | The sibling repo already uses `scripts/` for entry programs plus `lib/`, and `tools/` for self-packaged tools. Reuse touches no existing reference and needs no S4 change. `tools/` only buys a less ambiguous name. |
| Language | Plain ESM `.js` + JSDoc checked by `scripts/tsconfig.json` | TypeScript built by tsup; TypeScript run via `--experimental-strip-types` | A build step brings back the `dist/` dependency. Type stripping is missing on Node 22.0–22.5 (unflagged from 22.18). JSDoc + `checkJs` keeps type safety without a build. |
| Status model | PASS / FAIL / NOT_RUN / REVIEW | Three statuses with evidence items in a separate `evidence[]` section | A separate section splits the report into two shapes the skill must merge. REVIEW keeps one list, one row per item, and it cannot grant a pass. |
| Granularity | Sub-check ids (`M2.version`) with a `step` roll-up | One result per skill row with a mixed mechanical-plus-review status | A mixed row shows "PASS" while judgement is still open, which invites misreading. Sub-ids make each status mean one thing. |
| Exit codes | 0 / 1 / 2 / 3 | 0 / 1 only (NOT_RUN → 0 or → 1) | NOT_RUN → 0 folds it into a pass, and NOT_RUN → 1 makes an offline registry look like a code defect. A distinct code keeps both honest. |
| npm resolution | `node npm-cli.js` via `npm_execpath` → PATH / `cmd.exe /d /s /c` with literal-only args | Add a sibling-`npm-cli.js` guess next to `process.execPath`; `shell: true` everywhere; the library's `sh()` (`cmd /c` for everything) | The sibling guess already fails on Homebrew and covers nothing PATH does not, so it only adds branches to maintain. A shell everywhere brings back quoting and word-splitting hazards. `sh()` lives in `dist/`. |
| Module granularity | 12 cohesive modules: result model inside `runner.js`, semver inside `changelog.js`, constants inside `context.js` | One file per concern group (17 modules); a single `release-check.js` with one `checks.js` | Merging modules that form one concern keeps every test seam and drops files whose only purpose was separation. A single file of ~1,500 lines defeats per-module tests. |
| Check dependencies and NOT_RUN reasons | Single `requires` id per check, table order as execution order, six reasons (`unavailable` folds no-base and old git) | `after` arrays resolved as a graph with eight reasons | The chains are one level deep (S0 → S1–S3/S5, S3 → S4/R5/M4). Each reason is a JSON contract the skill must handle, so reasons the skill treats alike are folded. |
| Evidence checks | One `collectChanges()` fact set; each evidence check projects it; interactive-module, public-surface and manifest-doc policy stays in the skill | Five checks with their own heuristics in a `source-scan.js`; leave all five in the skill with a raw `git diff` call | Heuristics in code would be a second copy of skill policy that drifts. Leaving everything in the skill keeps the per-agent re-derivation this plan removes. The fact set mechanises only what is deterministic. |
| Test safety for npm-spawning checks | Required injected `exec` (no default); CLI tests always target a temp repository via `--repo` | NOT_RUN `unsafe` when `process.env.VITEST` is set | Detecting the test runner in shipped code is a smell and only covers one runner. Injection makes the safe path the only path for module tests, and `--repo` confines any CLI-test spawn to a throwaway directory. |
| How `git.js` reaches a spawner | `createGit({run, repo})` factory fed with the injected `exec.run`; `ctx.git` built once per run; the menu builds its own client from its `createExec()` | `git.js` imports the standalone `run` from `exec.js`; `git.js` imports `node:child_process` itself; module-level helpers taking `(exec, repo)` on every call | A direct import bypasses the injected `exec`, so a fake could not intercept git and the "one spawn point" scan would need an exception. Per-call parameters repeat the same two arguments through a dozen helpers. The factory keeps one spawn point and one injection seam. |
| Menu | Keep the menu; delegate check logic to the tool; keep `sh()` for streaming dev commands | Delete the menu; make the menu the release-check entry point | The menu's purpose is dogfooding `dist/`, which deleting it would lose. As the entry point it would keep the `dist/` dependency and the `void` exit code. |
| `npm run release-check` target | `node scripts/release-check.js` directly | Via `scripts/cli.js release-check` | Going through the menu needs `dist/` and cannot return the exit code. |
| Output capture | Log files in the scratch directory | In-memory buffers (`spawnSync` `maxBuffer`) | Test and build output can exceed buffers. Files also give the agent a path to read, as the skill already asks. |
| Latest tag for M2 | Highest semver tag merged into HEAD (`git tag --merged HEAD`) | `git describe --tags --abbrev=0` | `describe` picks the nearest tag by topology, and a hand-made or non-semver tag can mislead it. Evidence records both values. |
| Dist entry list | Derived from `package.json` `main`/`module`/`types`/`exports` | Hard-coded list (current menu, skill, CI) | Derived lists cannot drift when exports change, and they also cover the `.d.ts` files. |
| CI dist verification | `node scripts/release-check.js --only S4 --no-fetch` | Keep the inline `node -e`; run the full tool in CI | S4 checks a superset (entries packed, forbidden paths) and exercises the tool's npm resolution on Windows. The full tool in CI would re-run steps CI already runs. |

## Pattern Alignment

- **Follows** the sibling-repo layout `scripts/<entry>.js` + `scripts/lib/` (`ai-insights/scripts/`).
- **Follows** the consumer-entry-point exception to the `process.exit` rule (`docs/agents/project-manifest/constraints.md` §2). The entry point is stricter: it sets `process.exitCode` instead of calling `process.exit()`.
- **Follows** the test conventions in `constraints.md` (Testing Conventions): mirrored paths (`tests/scripts/...` mirrors `scripts/...`), `vi.mock('node:child_process', …)` as in `tests/runners.test.ts`, `os.tmpdir()` for temp repositories, fixtures under `fixtures/` in a lower-kebab directory (`fixtures/release-check/`).
- **Follows** the zero-dependency invariant (`constraints.md` §1) in spirit: the tool imports Node built-ins only.
- **Departs** from "all code is TypeScript in `src/`" (`tsconfig.json`): the tool is JSDoc-typed JavaScript checked by a second tsconfig. It must run without a build; see Considered Alternatives.
- **Departs** from the library's `sh()` Windows strategy (`src/runners.ts` L89–L102, `cmd /c` for every command): the tool runs `npm-cli.js` through `node` and uses `cmd.exe` only as a literal-argument fallback. Reason: no shell parsing. The library is not changed by this plan.

## Structural Improvements

| Structure | Observation | Decision | Reason |
|-----------|-------------|----------|--------|
| `scripts/cli.js` release-check logic (L63–L248) | Partial duplicate of the skill, no branch awareness, exit code always 0, depends on `dist/` | Promoted to step 10 | The core defect this plan exists to fix. |
| `scripts/cli.js` L264 `checkNodeVersion(18)` | Contradicts the Node 22 floor (`src/preflight.ts` L25) | Promoted to step 10 | One-line fix in a file the plan already edits. It also closes a curation-log finding. |
| Hard-coded dist entry lists (`scripts/cli.js` L119–L124, SKILL.md S3, `.github/workflows/ci.yml`) | Three hand-maintained copies; none covers `.d.ts` | Promoted to steps 6, 11, 13 | Replaced by a list derived from `package.json`. |
| `scripts/cli.js` `capture()` | Hides git failures as empty output | Promoted to step 10 (removed) | Replaced by `git.js`, which reports failures. |
| SKILL.md embedded shell (bash loops, `node -e`, `grep -E`) | Re-derived by every agent; caused the zsh exit-127 failure | Promoted to step 13 | The skill's purpose shifts to judgement on top of tool output. |
| `tsconfig.json` checks only `src/` | Tooling JavaScript would be unchecked | Promoted to step 1 | `scripts/tsconfig.json` + extended `typecheck` script. |
| `src/runners.ts` `NPM` doc comment (L9–L13) | Claims `npm.cmd` may be passed directly to `spawnSync`; patched Node throws `EINVAL` without a shell | Rejected | Public library API and docs, outside this plan's tooling blast radius. Recorded in Out of Scope as a follow-up. |
| Tooling reusing `src/runners.ts` / `src/changelog/index.ts` | Spawn and changelog parsing partly duplicated in `scripts/lib/` | Rejected | Reuse needs `dist/` (built) or TypeScript at runtime, which is the dependency the tool must not have. The duplication is small and the tool needs more (marker, summary paragraph). |
| `vitest.config.ts` coverage `include: ['src/**/*.ts']` | Tool code is outside coverage thresholds | Rejected | The 80 % thresholds guard the published library. Adding tooling would couple library gates to dev tooling. Tool tests still run in `npm test`. |
| SKILL.md R2 vs M2 definition of "finalized" | R2 checks only the WIP marker; M2 also requires a summary paragraph | Rejected | Changing a release gate's meaning is a skill policy decision, not mechanisation. The tool adds a note, and the alignment goes to Out of Scope. |
| `docs/agents/project-manifest/file-tree.md`, `tech-stack.md` gaps (`scripts/`, `menu.sh`, `menu.cmd`, `release-check`/`menu` scripts) | Listed in the curation log as undocumented | Promoted to step 15 | The plan adds files to `scripts/` anyway. |

## Detailed Steps

1. **Type-checking setup for the tool.** Create `scripts/tsconfig.json` (new) with `allowJs`, `checkJs`, `strict`, `noEmit`, `module`/`moduleResolution` `NodeNext`, `target` `ES2022`, `types: ["node"]`, `include: ["release-check.js", "lib/**/*.js"]`. Confirm `tsconfig.json` (root) still excludes `scripts/`; it does, because it includes `src/**/*` only. Leave the `package.json` `typecheck` script unchanged in this step: until a file matches `include`, `tsc -p scripts/tsconfig.json` fails with TS18003 ("No inputs were found"), which would break `npm run typecheck` between steps.

2. **Result model and runner.** Change the `package.json` `typecheck` script to `tsc --noEmit && tsc --noEmit -p scripts/tsconfig.json` in the same step that creates the first matching file, so `npm run typecheck` passes after every step. Create `scripts/lib/release-check/runner.js` holding the result model (`STATUS`, `NOT_RUN_REASON` with the six reasons, `pass()`, `fail()`, `notRun()`, `review()` factories, `summarize()`, `exitCodeFor()`) and the runner: selection (`--only`/`--skip` expansion against the registry), table-order execution, `requires` blocking with the skipped/unselected notes, `needs` resolution, the evidence/mechanical status invariants, try/catch → `internal-error`, and timing. At registry load the runner asserts that every `requires` id names a check earlier in the list (a broken registry is a harness error). The runner takes the check list and the `exec` as parameters, so tests pass synthetic descriptors and a fake `exec`.

3. **Process execution.** Create `scripts/lib/exec.js`, the only module importing `node:child_process`: a standalone exported `run(command, args, options)` (shell-less spawn; `options` = `{cwd, env, timeoutMs, capture: 'log'|'text', logDir?}`; returns `{exitCode, signal, timedOut, spawnError, stdoutPath, stderrPath, logPath}` in `'log'` mode and `{exitCode, signal, timedOut, spawnError, stdout, stderr}` in `'text'` mode), `resolveNpm({platform, env, execPath, onPath})` with injectable inputs and the two tiers described in Approach, `runNpm(args, options)`, `classifyFailure(stdout, stderr)`, and `createExec(options)`, which bundles `{run, runNpm, resolveNpm}` into the object the runner receives. No module in `scripts/lib/` calls `createExec()` or the standalone `run` directly; only the two entry points call `createExec()`, and inside `scripts/lib/` every spawn goes through an injected `exec`.

4. **Read-only git client.** Create `scripts/lib/git.js` exporting `createGit({run, repo, timeoutMs})` and `assertRef(ref)`. It imports neither `node:child_process` nor `exec.js`. The returned `GitClient` has the low-level `git(args, options)` with the subcommand allowlist, `GIT_OPTIONAL_LOCKS=0` added to the child environment, `assertRef()` on every ref, the `--` path separator and `capture: 'text'`, plus the methods listed under Read-only guarantee: `currentBranch()`, `fetchOrigin()`, `revParse(ref)`, `aheadBehind(base)`, `mergeTreeConflicts(base)`, `changedFiles(base)`, `showFile(ref, path)`, `tags({merged})`, `logSince(tag)`, `readWorkingTreeStatus()`, `trackedFiles(path)`, `version()`. A non-zero git exit is returned as a structured error, never as empty output. Declare `GitClient` as a JSDoc `@typedef` so checks and the menu are type-checked against it.

   Then create `scripts/lib/release-check/context.js` on top of it: it builds `ctx.git = createGit({run: ctx.exec.run, repo: ctx.repo, timeoutMs: TIMEOUTS.git})`, and holds the repo constants (`BASE_REF`, `RELEASE_BRANCH`, `FORBIDDEN_PACK_PREFIXES`, `WIP_MARKER`, `TIMEOUTS`) as plain exports, mode detection, the `--mode` override, fetch, tool versions, scratch creation and the outside-repository check (realpath both sides). Steps 5–8 read its constants.

5. **Domain modules.** Create in `scripts/lib/release-check/`:
   - `changelog.js`, semver part: `parseSemver` (optional `v`, X.Y.Z, pre-release tolerated but compared lower), `compareSemver`, `bumpKind`.
   - `changelog.js`, entry part: `parseTopEntry(text)` normalises CRLF and returns `{version, title, wip, summary, changeLines}`. It recognises `## vX.Y.Z`, `## [X.Y.Z]`, `## vX.Y.Z - Title` and the `**WIP; UNRELEASED**` marker in the title. A summary paragraph is a non-blank, non-list (`-`/`*`), non-heading, non-blockquote line before the first list item. `classifyPreMergeHeading({wip, summary, ahead})` returns `wip-ahead | finalized-ahead | unfinalized | not-ahead`.
   - `pack.js`: `requiredPackEntries(pkg)`, `comparePack(paths, pkg, forbiddenPrefixes)` → `{missing, forbidden, emptyFilesEntries, unexpectedTopLevel}`, `findMissingDistEntries(repo: string): string[]` (filesystem only, no spawn; used by S3 and the menu's `verify-dist`).
   - `changes.js`: pure helpers `classifyPath(path)` (prefix → group), `lineHits(text, pattern)`, `mirrorTestPath(srcPath)`, `diffPackageJsonFields(base, head)` and `findProcessExitCalls(text, file)`; and `collectChanges(ctx, base)`, which builds the fact set described in Approach from `ctx.git` (step 4) and memoises it on `ctx` per base. It holds no interactive-module, public-surface or manifest-document rule.

6. **Shared checks.** Create `scripts/lib/release-check/checks/shared.js` with S0–S5 exactly as in the inventory, using `ctx.exec`/`runNpm` and the pure modules. Notes come from `npm warn` lines and the `npm ci` vulnerability summary. S4 parses `npm pack` stdout as JSON; a parse failure is a FAIL whose detail points to the log.

7. **Release checks.** Create `checks/release.js` with R1, R2.version, R2.finalized, R2.bump, R3, R4, R5.

8. **Pre-merge checks.** Create `checks/pre-merge.js` with M1, M2.heading, M2.version, M2.tag, M2.entry, M3.deps, M3.exit, M3.sigint, M3.tests, M3.docs, M4. Create `checks/index.js` exporting the ordered `CHECKS`. In M2.version, the working-tree read uses the filesystem; the committed reads use `git show`. R2.bump (step 7) and the four pre-merge evidence checks read only `collectChanges()`; none runs its own `git diff`.

9. **Arguments, report, API and entry point.**
   - `args.js`: `node:util` `parseArgs`, strict mode; unknown flags and ids → usage error.
   - `report.js`: human table with "PASS (noted)" rendering, the review section, the summary line, `toJson()`.
   - `index.js`: `runReleaseCheck(options)` (requires `options.exec`; throws `TypeError` without it), `listChecks()`, `formatReport(report, {color, verbose})`, `toJson(report)`.
   - `scripts/release-check.js`: the entry point. Node-version guard, parse args, `createExec()`, run, print, write `--output`, set `process.exitCode`.

   Change `package.json` `"release-check"` to `node scripts/release-check.js`.

10. **Menu delegation.** Edit `scripts/cli.js` as described under Menu integration: build the menu's `exec` and `GitClient` once at module level, remove the duplicated check helpers and the `node:child_process` import, import the tool's `runReleaseCheck` as `runToolReleaseCheck`, delegate `release-check`, `verify-dist` and `git-status`, keep `typecheck`/`test`/`build` on `sh(NPM, …)`, and change `checkNodeVersion(18)` to `checkNodeVersion()`. Update the usage block in the file header comment.

11. **CI.** In `.github/workflows/ci.yml`, replace the "Verify dist output" step with "Verify packed contents" running `node scripts/release-check.js --only S4 --no-fetch`. Keep the `node: [22]` matrix line unchanged, because `tests/node-floor.test.ts` parses it.

12. **Tests and fixtures.** Add the test files and fixtures listed in the Test Plan. Temp repositories are created by a shared helper, `tests/scripts/helpers/temp-git-repo.ts` (new):
    - `git init -b main` with `-c user.name/-c user.email/-c core.autocrlf=false`;
    - a bare "origin" plus a clone, so `fetch` works offline;
    - removal in `afterEach` via `fs.rmSync(..., {recursive: true, force: true})`;
    - `runCli(repo, args)`, the only way tests spawn `scripts/release-check.js`: it always appends `--repo <repo>` and throws when `repo` is not under `os.tmpdir()`;
    - `gitOnlyExec()`, the `exec` that git-dependent check and context tests pass: `run` forwards `'git'` to the standalone `run` from `scripts/lib/exec.js` and throws for any other command; `runNpm` throws; `resolveNpm` returns `null`.

13. **Skill rewrite.** Rewrite `.claude/skills/release-check/SKILL.md` against its current working-tree version.
    - **Keep:** frontmatter (description updated to say the tool runs the mechanical checks), the mode table, every check's rule text as the specification, the M2 heading table, the SIGINT error-path table, the src-to-test rules, the M4/M5 notes, Report, Results, the ACCEPTED rules, the verdicts, the Windows footnote, and Tagging and Publishing.
    - **Replace:** "Batching the fixed commands", "Batching the git checks", "Judging exit codes" and every per-check bash/`node -e`/`grep` block. In their place goes one "Running the tool" section:
      - Run `node scripts/release-check.js --output {SCRATCH}/release-check.json` unpiped.
      - Judge its exit code: 0, 1, 3 = results present; 2 = harness error, so report it and stop, and never translate it into step results.
      - Read the JSON, which is `schemaVersion` 1.
      - Pass `--skip S0` when `node_modules` is known current, and state it.
      - Use `--mode` only when the user names the mode for a detached HEAD.
    - **Add** a "From results to report" section:
      - Each skill row aggregates the results with the same `step`: any FAIL → FAIL; else any NOT_RUN → NOT RUN, with the reason; else the agent's judgement of the REVIEW items; else PASS or PASS (noted).
      - Every REVIEW item is judged by the rule text of its step. The skill states explicitly that the tool supplies facts only (changed files by group, SIGINT-pattern line hits, mirror-test map) and that deciding which modules are interactive, what is public surface and which manifest document is due is the skill's own rule, applied to that evidence.
      - Before reporting a FAIL, read the result's `log`.
      - `internal-error` is a tool problem and `unavailable` an environment problem (missing `origin/main`, git < 2.38); both are named in the verdict as NOT RUN with the detail.
      - The tool never grants ACCEPTED, and its summary is not a verdict.
    - **Remove** the "About `npm run release-check`" warning; `npm run release-check` is now the same tool.
    - Keep the rule that the skill reports only and never writes to git.

14. **CHANGELOG.** Follow the skill's M2 rules and leave `package.json` and `package-lock.json` versions untouched. If the topmost entry is still ahead of the latest tag when the step runs (today `v1.2.0`, untagged, finalized), append to its change list. Otherwise add `## vX.Y.(Z+1) - **WIP; UNRELEASED**` above it, where X.Y.Z is the latest tag. The lines to add:
    - `- Release: Moved the release checks into a tool with JSON output and an exit code that reflects failures.`
    - `- Release: The release-check skill now runs the tool for its mechanical checks.`

    A finalized entry keeps its summary paragraph unchanged; the change is tooling only.

15. **Documentation and manifest.** Apply every item under Documentation Updates.

## Dependencies

- Step 1 before step 2 (step 2 extends the `typecheck` script to `scripts/tsconfig.json` together with the first file its `include` matches).
- Steps 2–5 before 6–8; step 4 after step 3 (`context.js` builds the `GitClient` from `ctx.exec.run`); step 5 after step 4 (`collectChanges()` uses `ctx.git` and `context.js`). Steps 6–8 are independent of each other.
- Step 9 after 2–8. Steps 10 and 11 after 9.
- Step 12: unit tests for steps 2–5 can be written alongside them. CLI and temp-repo tests come after step 9.
- Step 13 after step 9 (the skill cites the final flags, ids and JSON fields).
- Steps 14–15 after step 13.
- External: git ≥ 2.38 for M1 (otherwise NOT_RUN `unavailable`); npm bundled with Node ≥ 22.

## Required Components

- New: `scripts/release-check.js`, `scripts/tsconfig.json`, `scripts/lib/exec.js`, `scripts/lib/git.js`, `scripts/lib/release-check/{index,context,runner,args,report,changelog,pack,changes}.js`, `scripts/lib/release-check/checks/{index,shared,release,pre-merge}.js`.
- New tests: `tests/scripts/helpers/temp-git-repo.ts` and the test files in the Test Plan.
- New fixtures: `fixtures/release-check/` (changelog variants and captured npm outputs, listed in the Test Plan).
- Modified: `scripts/cli.js`, `package.json` (`typecheck`, `release-check` scripts), `.github/workflows/ci.yml`, `.claude/skills/release-check/SKILL.md`, `CHANGELOG.md`, `AGENTS.md`, `docs/releasing.md`, `docs/agents/project-manifest/{file-tree,tech-stack,constraints,data-flows}.md`.
- External tools at runtime: `git`, `npm` (resolved as described), Node ≥ 22.

## Assumptions

- The skill's working-tree version (uncommitted this session) is the specification. If it changes before step 13, step 13 follows the newer text.
- `origin` is the remote and `main` the release branch. Both are constants in `context.js`, not flags.
- The account check in R4 needs no expected account name: the tool reports the account, and the skill judges it.
- GitHub-hosted `windows-latest` and `ubuntu-latest` runners provide git ≥ 2.38.
- The implementation runs on a feature branch; `package.json` keeps its released version.

## Constraints

- Node built-ins only; no new `dependencies` or `devDependencies`.
- No git write beyond `git fetch` (plus the unreferenced objects `merge-tree --write-tree` creates). Filesystem writes only to `node_modules/`, `dist/` and the scratch directory outside the repository.
- No shell for spawned commands; the Windows `cmd.exe` fallback accepts literal arguments only.
- The tool never prints a readiness verdict and never emits ACCEPTED.
- `scripts/` stays out of the published package (`files` unchanged; S4 enforces it).
- Library code under `src/` is not changed.

## Out of Scope

- **Manifest-maintenance check.** A mechanical mapping of the full `AGENTS.md` Manifest Maintenance Rules table to the changed files is left out. It is a separate rule engine with its own false-positive trade-offs. M3.docs supplies the evidence for now. It is the named next consumer of `scripts/lib/exec.js` and `git.js`.
- **Aligning R2 with M2's "finalized" definition** (summary paragraph required on `main`). This changes a release gate's meaning, a skill policy decision rather than mechanisation; the tool notes a missing summary.
- **`src/runners.ts` `NPM` constant and doc comment** (`npm.cmd` spawned without a shell throws EINVAL on patched Node). This is a public library API change and belongs in its own plan.
- **Running the tool's full release mode in CI.** R1–R5 are about the release moment on a maintainer machine. CI runs only S4 through the tool; the other shared steps it runs natively.
- **`docs/agents/project-manifest/curation-log.md`.** Written by the Manifest Curator only; its next pass records these changes.
- **Coverage thresholds for `scripts/`.** These guard the published library only (see Structural Improvements).

## Human Actions

| # | Action | When | Why an agent cannot do it |
|---|--------|------|---------------------------|
| 1 | Run `npm run release-check` once on a Windows machine (PowerShell and cmd), and confirm S0–S5 run and npm resolves (`context.npm.via`). | After the run | No Windows host is available to the agents. CI covers S4 and the unit tests on Windows, but not a full run with `npm ci`. |
| 2 | Commit the work and open the pull request. | After the run | Agents in this workflow do not commit or open pull requests. |

## Acceptance Criteria

- AC-01: `scripts/release-check.js` and `scripts/lib/**` import only `node:` built-ins and modules inside `scripts/lib/`; nothing from `dist/`, `src/` or `node_modules`.
- AC-02: `node scripts/release-check.js --list --json` prints every check id from the inventory with `id`, `step`, `title`, `kind`, `modes`, `requires`, `needs`, and works outside a git repository.
- AC-03: Every result has the documented `CheckResult` fields. Mechanical checks only ever report PASS, FAIL or NOT_RUN. Evidence checks only ever report PASS, REVIEW or NOT_RUN. A violation or a thrown error becomes NOT_RUN `internal-error`.
- AC-04: Exit codes are 0 with no FAIL and no NOT_RUN; 1 with at least one FAIL; 3 with no FAIL and at least one NOT_RUN; 2 for usage or harness errors, with no results produced.
- AC-05: `--only` and `--skip` accept ids, step names (`M3`) and groups (`S`, `R`, `M`). Unknown ids, and mode-specific ids outside the active mode, exit 2.
- AC-06: Mode detection yields `release` on `main`, `pre-merge` on any other branch, and exit 2 on a detached HEAD unless `--mode` is given or only shared checks are selected.
- AC-07: `scripts/lib/exec.js` is the only module that imports `node:child_process`. Git commands are issued only by the `GitClient` from `scripts/lib/git.js`, which spawns through the injected `run` and rejects any subcommand outside the allowlist before calling it. A run in a temp repository leaves refs (other than remote-tracking refs), the index and the working tree unchanged.
- AC-08: No command is spawned with `shell: true`. On Windows, npm runs via `node npm-cli.js` or the literal-argument `cmd.exe /d /s /c` fallback.
- AC-09: NOT_RUN uses exactly the six documented reasons in the documented precedence. An unreachable registry gives NOT_RUN `network` for S5 and R4, never PASS or FAIL. A failed fetch gives NOT_RUN for R1 and M1. A missing `origin/main` and git < 2.38 both give `unavailable`. A FAIL or NOT_RUN of a check's `requires` prerequisite gives `blocked`; a skipped or unselected prerequisite adds a note instead.
- AC-10: M2.heading classifies all four rows of the skill's M2 table correctly, recognising the `**WIP; UNRELEASED**` marker and the summary paragraph, CRLF included.
- AC-11: S3 derives its entry list from `package.json`. S4 fails on a missing entry, on a `src/`, `tests/`, `fixtures/` or `scripts/` path, and on an empty `files` entry.
- AC-12: M2.version fails on a committed bump of `package.json` `version`, `package-lock.json` `version` or `packages[""].version`, and its detail distinguishes "fixed in the working tree, needs a commit".
- AC-13: M3.exit reproduces the skill's regex semantics: code lines match, comment lines (`*`, `//`) do not.
- AC-14: The human report renders PASS-with-notes as `PASS (noted)` and lists REVIEW items with their questions. No output mode ever contains `READY`, `NOT READY` or `ACCEPTED`.
- AC-15: The JSON report matches the documented shape with `schemaVersion: 1`. `--output` writes UTF-8 JSON to a file outside the repository and refuses a path inside it.
- AC-16: `runReleaseCheck()` throws when no `exec` is passed; only `scripts/release-check.js` and `scripts/cli.js` call `createExec()`; no file under `scripts/` reads `VITEST` or any other test-runner variable; only `tests/scripts/lib/exec.test.ts` and `tests/scripts/helpers/temp-git-repo.ts` import from `scripts/lib/exec.js`, and the helper's `gitOnlyExec()` refuses every non-git command; and no test spawns the CLI without `--repo` pointing at a temp repository. Together these ensure `npm test` can never trigger `npm ci`, `npm test` or `npm run build` against the real repository.
- AC-17: `npm run release-check` runs `scripts/release-check.js` and returns its exit code. The menu's `release-check`, `verify-dist` and `git-status` commands call the tool's functions (`runReleaseCheck` imported as `runToolReleaseCheck`, `findMissingDistEntries(ROOT)`, `git.readWorkingTreeStatus()` on a `GitClient` built from the menu's `createExec()`), no local definition of the old check helpers remains in `scripts/cli.js`, the file no longer imports `node:child_process`, and the menu preflight uses `checkNodeVersion()` without an argument.
- AC-18: `npm run typecheck` type-checks `scripts/release-check.js` and `scripts/lib/**` with `checkJs` and passes.
- AC-19: CI replaces the inline dist check with `node scripts/release-check.js --only S4 --no-fetch`, and `tests/node-floor.test.ts` still passes.
- AC-20: SKILL.md runs the tool for every mechanical step, contains no bash loop, `node -e` snippet or `grep` command for a mechanical step, and keeps every judgement rule, the result definitions, the verdicts and the Windows footnote.
- AC-21: The documentation updates listed below are present, and the CHANGELOG lines follow step 14 with `package.json` and `package-lock.json` versions untouched.
- AC-22: Running `node scripts/release-check.js --mode pre-merge --skip S0` on the implementation branch produces a result for every pre-merge and shared check, none of them NOT_RUN `internal-error`.
- AC-23: The five evidence checks (R2.bump, M2.entry, M3.sigint, M3.tests, M3.docs) derive their evidence only from `collectChanges()`, which runs one `git diff` per base per invocation. `scripts/lib/` contains no list of interactive modules, no public-surface file list and no manifest-document mapping.
- AC-24: The real registry exported by `scripts/lib/release-check/checks/index.js` matches the Check inventory: the ids are unique and appear in the inventory's order, every `requires` names an earlier id, and each check's `step`, `kind`, `modes`, `requires` and `needs` equal the inventory row.

## Testing Strategy

- **Pure functions** (semver and changelog parsing, pack comparison, path classification, line hits, mirror-test paths, failure classification, npm resolution, args, summary and exit codes) get table-driven unit tests with synthetic input, each including at least one deliberately failing case (insight `48607cdb-…`).
- **Check outcome mapping** is tested by running each check descriptor with a fake `ctx.exec` that returns scripted exit codes and log contents from `fixtures/release-check/`. No npm is spawned.
- **Git-dependent checks** are tested end to end against temp repositories with a local bare origin, passing `gitOnlyExec()` so real git runs through the same `ctx.exec.run` → `GitClient` path as production while npm cannot spawn: mode detection, R1, R3, R5, M1 (conflict and clean, `it.skipIf` git < 2.38), M2.*, M3.sigint/tests/docs, M4. These run on Ubuntu and Windows in CI.
- **CLI** is tested by spawning `node scripts/release-check.js` through one helper, `runCli()` in `tests/scripts/helpers/temp-git-repo.ts`, which always appends `--repo <temp repo>` and refuses to spawn without one. Selections are limited to `--list`, `--help`, usage errors and git-only checks. Even a mistaken npm selection would then run against a throwaway directory with no `package.json`, never the real repository.
- **The registry** gets a structural test against the inventory table (AC-24), so a check added, removed or reordered without updating the plan's contract fails the suite.
- **The read-only guarantee** gets an allowlist unit test, a source-scan test (no `child_process` import outside `exec.js`; no `'git'` command passed to `run` outside `git.js`), and a before/after snapshot of refs, `git status` and the index mtime around a full git-only run in a temp repository.
- **Parity check** (AC-22): one manual-equivalent run on the implementation branch, reported in the synthesis.

## Test Plan

- `tests/scripts/release-check/changelog.test.ts`, semver cases: parse with and without `v`; `1.10.0 > 1.9.0`; equal; invalid → `null`; pre-release lower than release; `bumpKind` major/minor/patch/none. (AC-10)
- `tests/scripts/release-check/changelog.test.ts`, entry cases: `parseTopEntry` on `fixtures/changelogs/basic.md`, `bracket-format.md`, `crlf.md` and the new `fixtures/release-check/changelog-wip.md`, `changelog-finalized.md`, `changelog-unfinalized.md`, `changelog-no-heading.md`; `classifyPreMergeHeading` for all four M2 rows; missing file (directory-in-place trick) → unreadable. (AC-10)
- `tests/scripts/release-check/pack.test.ts`: `requiredPackEntries` from a synthetic `exports` tree; `comparePack` flags missing entry, each forbidden prefix including `scripts/`, empty `files` entry, unexpected top-level; `findMissingDistEntries` in a temp directory. (AC-11)
- `tests/scripts/release-check/changes.test.ts`: `findProcessExitCalls` hits code and ignores `*`/`//` comment lines and the existing `src/runners.ts` doc comments; `classifyPath` puts a path of every group in the right group (including `docs/agents/project-manifest/` vs other `docs/`); `lineHits` returns line numbers for the skill's SIGINT pattern; `mirrorTestPath` for nested `src/` paths; `diffPackageJsonFields` flags `exports` and `dependencies` changes. `collectChanges` against a temp repo: one diff per base (a spy on `ctx.git` counts calls across two consumers), `mirrorTests` changed/unchanged/missing marks, deleted `src/` files excluded from `lineHits`. A static scan of `scripts/lib/**/*.js` finds no `enterRawMode`/`emitKeypressEvents`-style interactive-module list, no `src/index.ts`/`src/types.ts` public-surface list and no `api-surface.md`/`data-flows.md` mapping. (AC-13, AC-23)
- `tests/scripts/lib/exec.test.ts`: `resolveNpm` order (npm_execpath, then PATH on POSIX, then `cmd.exe` fallback on Windows, then `null`) with injected platform/env/`onPath`; no tier probes a path next to `execPath`; cmd fallback rejects a non-literal argument; `run` never passes `shell: true` (spawn mocked); timeout → `timedOut`; `classifyFailure` on `fixtures/release-check/npm-audit-network-error.json`, `npm-whoami-e401.txt`, `npm-ci-enotfound.txt`. (AC-08, AC-09)
- `tests/scripts/lib/git.test.ts`, with a recording fake `run`: allowlist accepts the read commands and rejects `commit`, `push`, `add`, `stash`, `checkout`, `reset`, `merge`, `tag v9.9.9`, `branch -D x` without calling `run`; `assertRef` rejects a leading `-`; `--` precedes paths; every call passes `cwd: repo`, `capture: 'text'` and `GIT_OPTIONAL_LOCKS=0`; a non-zero exit from the fake becomes a structured error, not empty output; `readWorkingTreeStatus()` parses `-z` porcelain output into entries. (AC-07)
- `tests/scripts/release-check/context.test.ts`, helper guard case: the helper's `gitOnlyExec().run('npm', …)` throws, `runNpm` throws, `resolveNpm()` returns `null`. (AC-16)
- `tests/scripts/release-check/read-only.test.ts`: static scan of `scripts/**/*.js`, with no `node:child_process` import outside `scripts/lib/exec.js` (`scripts/cli.js` included), no `'git'` command passed to `run` outside `git.js`, no import of `exec.js` from `git.js`, no `shell: true`, no `VITEST` reference, and `createExec(` called only in `scripts/release-check.js` and `scripts/cli.js`. A static scan of `tests/scripts/**/*.ts` finds no import from `scripts/lib/exec.js` outside `tests/scripts/lib/exec.test.ts` and `tests/scripts/helpers/temp-git-repo.ts`, and no spawn of `release-check.js` outside the `runCli()` helper. Temp-repo run of all git-only checks with refs (except `refs/remotes`), `git status` output and index mtime identical before and after. (AC-01, AC-07, AC-08, AC-16)
- `tests/scripts/release-check/runner.test.ts`, result-model cases: `summarize`; `exitCodeFor` → 0/1/3; REVIEW does not change the exit code; `NOT_RUN_REASON` has exactly the six documented values. (AC-04, AC-09)
- `tests/scripts/release-check/runner.test.ts`, runner cases: with synthetic descriptors and a fake `exec`, table-order execution; blocked on prerequisite FAIL and on prerequisite NOT_RUN; skipped prerequisite does not block and adds a note; unselected prerequisite adds a note; a `requires` id naming a later or unknown check is a registry error; `needs` → `tool-missing`/`unavailable` (no base)/`network`; thrown error → `internal-error`; mechanical returning REVIEW and evidence returning FAIL → `internal-error`; `runReleaseCheck()` without `exec` throws `TypeError`. (AC-03, AC-09, AC-16)
- `tests/scripts/release-check/checks-index.test.ts` (mirrors `checks/index.js`): loads the real `CHECKS` and asserts the id list equals the inventory's ids in table order; ids are unique; each `requires` names an id earlier in the list; each check's `step`, `kind`, `modes`, `requires` and `needs` equal an expected table transcribed from the inventory; every evidence check id is one of R2.bump, M2.entry, M3.sigint, M3.tests, M3.docs. (AC-24, AC-02)
- `tests/scripts/release-check/args.test.ts`: group and step expansion; unknown flag and unknown id → usage error; `--mode` values; `--only` with an id of the other mode → usage error. (AC-05)
- `tests/scripts/release-check/context.test.ts`: temp repos give `main` → release, feature → pre-merge, detached → `null`; `--mode` override; fetch failure against an unreachable origin path → `failed`; scratch inside the repository → harness error; `TIMEOUTS` and `FORBIDDEN_PACK_PREFIXES` exported with the documented values. (AC-06, AC-11)
- `tests/scripts/release-check/checks-shared.test.ts`: S0–S5 with a fake exec covering pass, fail, network NOT_RUN, `npm warn` notes, the S4 pack-JSON parse failure, and S5 below-high counts as notes. (AC-09, AC-11)
- `tests/scripts/release-check/checks-release.test.ts`: R1 counts in a temp repo with origin ahead and behind; R2.version, R2.finalized; R2.bump evidence; R3 both tag forms; R4 E401 → FAIL with fix `npm login`, network → NOT_RUN; R5 dirty and clean. (AC-09)
- `tests/scripts/release-check/checks-pre-merge.test.ts`: M1 clean, conflict, fetch-failed and missing `origin/main` (`unavailable`); M2.heading rows; M2.version committed bump, working-tree fix, lock-file `packages[""]` bump; M2.tag; M2.entry docs-only → PASS, src change → REVIEW; M3.deps; M3.exit; M3.sigint no `src/` change → PASS, changed `src/` file → REVIEW with its pattern hits; M3.tests mapping; M3.docs; M4 tracked `dist/` file and `.tgz` → FAIL, the uncommitted skill file → note. (AC-10, AC-12, AC-13, AC-23)
- `tests/scripts/release-check/report.test.ts`: the human table renders `PASS (noted)`, `NOT RUN (network)`, `REVIEW`; JSON round-trip has every documented key and `schemaVersion: 1`; neither output contains `READY`, `NOT READY` or `ACCEPTED`. (AC-14, AC-15)
- `tests/scripts/release-check/cli.test.ts`: spawn `node scripts/release-check.js` for `--list --json` (outside a repo), `--help`, an unknown flag → exit 2, a detached temp repo with an `M` selection → exit 2, `--repo <temp> --mode pre-merge --only M2,M4 --no-fetch` → JSON on stdout and exit 0 or 1 as scripted by the fixture repo, `--output` inside the repo → exit 2, `--output` outside → UTF-8 JSON file. (AC-02, AC-04, AC-06, AC-15)
- `tests/scripts/cli-menu.test.ts`: static assertions on `scripts/cli.js`: no `checkNodeVersion(18)`; it imports `runReleaseCheck as runToolReleaseCheck` from `scripts/lib/release-check/index.js` and `createGit` from `scripts/lib/git.js`; no local definition of any removed helper remains, asserted per name against `function <name>(` and `const <name> =` (so the imported tool function does not trip the check); no `node:child_process` import and no `execSync` remain; `package.json` `release-check` points to `scripts/release-check.js`. (AC-17)
- `tests/node-floor.test.ts` (existing, unchanged): still passes after the CI edit. (AC-19)
- Typecheck: `npm run typecheck` passes with the extended script. (AC-18)
- Documentation and skill review (QA reading): `SKILL.md` contains no mechanical-step shell snippet and keeps the judgement rules; the documentation list below is complete. (AC-20, AC-21)
- Parity run on the branch, recorded in the synthesis. (AC-22)

## Documentation Updates

- `.claude/skills/release-check/SKILL.md`: rewritten per step 13.
- `AGENTS.md`:
  - npm Scripts table: `release-check` row now reads "Branch-aware release / pre-merge checks (`scripts/release-check.js`); `--json` for agents; exit code 1 on FAIL, 3 on NOT RUN"; add a `menu` row.
  - New "Developer Scripts" table: `scripts/release-check.js` with typical agent invocations (`--list`, `--only <id> --json`), and `scripts/cli.js` (developer menu, needs `dist/`).
  - Navigation row "Check release or merge readiness": add the tool.
  - Manifest Maintenance Rules: new row "Add/change a release-check check" → `.claude/skills/release-check/SKILL.md`, `docs/releasing.md`, `file-tree.md`.
  - "See test fixtures" row: add `fixtures/release-check/`.
- `docs/releasing.md`:
  - Quick reference step 3: real exit code.
  - "What the release check covers": replaced by the mode-aware inventory summary, with a link to `--list`.
  - Skill section: remove "exits 0 even when a check fails"; explain that the skill runs the tool and adds judgement.
- `docs/agents/project-manifest/file-tree.md`: add `.claude/skills/release-check/`, `scripts/` (with `cli.js`, `release-check.js`, `tsconfig.json`, `lib/`), `menu.sh`, `menu.cmd`, `fixtures/release-check/`, `tests/scripts/`, and the missing `tests/changelog.test.ts`.
- `docs/agents/project-manifest/tech-stack.md`:
  - npm Scripts table: add `release-check` and `menu`; update `typecheck`.
  - New "Developer Tooling" section: plain ESM JavaScript, Node built-ins only, JSDoc type-checked by `scripts/tsconfig.json`, not published, no `dist/` dependency for the release-check tool.
- `docs/agents/project-manifest/constraints.md`:
  - §2 exception: name `scripts/release-check.js` (sets `process.exitCode`) alongside `scripts/cli.js`.
  - New invariant "Developer tooling is read-only for git", with the allowlist, `exec.js` as the only spawn point and the `GitClient` from `git.js` (fed the injected `exec.run`) as the only issuer of git commands.
  - Testing Conventions: `tests/scripts/` mirrors `scripts/`; tool tests pass a fake `exec` to `runReleaseCheck()`, or `gitOnlyExec()` for git-dependent tests in temp repositories, and spawn the CLI only through `runCli()` against a temp repository; shipped tooling never detects the test runner.
- `docs/agents/project-manifest/data-flows.md`: new §9 "Release-check tool": args → context (mode, fetch) → runner (selection, table order, `requires` blocking, `needs`) → checks (evidence checks reading the shared `collectChanges()` fact set) → report/JSON → exit code.
- `docs/agents/project-manifest/api-surface.md`: no change. The tool is not package API; state this in the tech-stack section instead.
- `README.md` (root): no change. It is user-facing library documentation and already links `docs/releasing.md`.
- `CHANGELOG.md`: per step 14.

## Risks & Mitigations

| Risk | Mitigation |
|------|------------|
| **Windows quoting and shell parsing** | No shell anywhere. npm runs as `node npm-cli.js`. The `cmd.exe` fallback accepts literal arguments only and is unit-tested with an injected platform. CI runs the unit tests and the S4 invocation on `windows-latest`. Human Action 1 covers a full Windows run. |
| **`npm.cmd` resolution (EINVAL since CVE-2024-27980; Homebrew/nvm/Volta layouts)** | Ordered resolution (`npm_execpath` → PATH / `cmd.exe`) with every tier unit-tested; no install-layout guess, so Homebrew, nvm and Volta all resolve through the same PATH tier. CI's direct invocation exercises the PATH tier on both OSes. The resolution path is recorded in `context.npm.via`. Unresolvable npm → NOT_RUN `tool-missing`, never FAIL. |
| **Running `npm ci` inside the tool** (Windows file locks on `node_modules`, `npm run` parent process, network) | `npm ci` runs as a child with logs captured. EPERM/EBUSY appear in the detail and log. Network failures classify as NOT_RUN. `--skip S0` covers a known-current `node_modules`. The menu loads `dist/` before S3 deletes it, and ESM modules stay in memory. The suite cannot trigger it against the real repository: module tests must inject a fake `exec`, and CLI tests run only through `runCli()` against a temp repository (AC-16, enforced by static scans). |
| **A tool that gates merges being wrong** | Tool bugs become NOT_RUN `internal-error`, never FAIL or PASS. Every result carries `command`, `log` and `evidence` for verification, and the skill tells the agent to read the log before reporting a FAIL. Judgement never moves into the tool (evidence checks cannot FAIL). Synthetic-failure tests exist for every mechanical rule. The parity run is AC-22. `schemaVersion` keeps the skill and the tool in step. |
| **Skill text and tool logic drift** (two statements of the M2 table and other rules) | Judgement-adjacent policy (interactive modules, public surface, manifest-document mapping) is not encoded in the tool at all; evidence checks only project the shared change fact set (AC-23). The skill keeps the rules as the specification. Tests cite the skill rows they encode. The new `AGENTS.md` maintenance row ties check changes to SKILL.md and `docs/releasing.md`. |
| **Stale `origin/main` when offline** | R1 and M1 NOT_RUN on a failed fetch. Base-only checks carry a staleness note. `--no-fetch` is explicit and noted. |
| **Hidden git writes** (`merge-tree` objects, index refresh) | `GIT_OPTIONAL_LOCKS=0`. The object writes are documented in constraints. A before/after snapshot test covers refs, index and status. |
| **Extended `typecheck` breaking on existing code, or between steps** | `scripts/tsconfig.json` includes only the new files; `scripts/cli.js` is excluded. The `typecheck` script is extended in step 2 together with the first matching file, so TS18003 ("No inputs were found") never occurs mid-run. |
| **Large output truncated on pipes** | `process.exitCode` instead of `process.exit()`; `--output` for a file. |

## Recommended Workflow
- **Workflow:** ledger
- **Rationale:** The plan spans a new multi-module tool, CI, the skill and the manifest documents, departs from two existing patterns, and gates merges, so it benefits from formal QA, security (read-only and spawn guarantees) and review stages.
