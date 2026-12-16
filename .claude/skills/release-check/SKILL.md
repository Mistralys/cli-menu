---
name: release-check
description: 'Branch-aware readiness check for the @mistralys/cli-menu package. On main it is a release check, run before executing `npm version`: changelog ahead of package.json, no existing tag, typecheck, tests, build, dist output, packed contents, dependency advisories, publish login and a clean tree. On any other branch it is a pre-merge check: the same quality gates plus merge conflicts against main, changelog entry, version bump discipline, tests, manifest documentation and the zero-dependency and no-process.exit invariants. Use when: preparing a release, verifying release readiness, checking whether a feature branch is ready to merge.'
---

# Release Check

For the full release flow and rationale, see [`docs/releasing.md`](../../../docs/releasing.md).

The stage of the flow follows from the branch:

- **On `main`:** a **release check**. It validates that the package is ready for `npm version {VERSION}`.
- **On any other branch:** a **pre-merge check**. It validates that the branch is ready to merge into `main`. It never asks for a version bump, a finalized release or a tag; none of those belong on a feature branch.

The mechanical steps are run by one program, `scripts/release-check.js`, which gathers the facts and reports them. This skill keeps everything that needs judgement and the verdict. The tool never decides readiness; the rules below are the specification for both what the tool checks and how its evidence is judged.

This skill only reports. Do not stage, commit, tag, push or stash to fix a failure; name the fix and leave the git write to the user. The one command that touches the remote is `git fetch`, which updates remote-tracking refs only. The checks do write gitignored output: S0 reinstalls `node_modules` and S3 regenerates `dist/`. That is expected and is not a git write.

Run every step; do not stop at the first failure. Every step must appear in the final table with its own result, then the verdict (see [Report](#report)).

**Scratch directory.** `{SCRATCH}` below is any directory outside the repository (for example the agent session's scratchpad or the OS temp folder). Never write scratch output into the repository. The tool itself refuses a `--output` or `--scratch` path inside the repository.

**Version rule takes precedence.** On a feature branch, this skill's rule that `package.json` keeps its released version (M2) overrides any general guidance to keep project version fields at the WIP changelog version. The version is bumped by `npm version` on `main`, never by the branch.

---

## Release Flow Context

Releases follow a two-step sequence:

1. **Pre-release (this skill, on `main`):** all release checks below must pass.
2. **Tag and publish:** `npm version {VERSION}` (auto-bumps `package.json` and the lock file, creates a Git commit and tag), then `npm publish`.

> `npm version` creates the Git tag automatically. Therefore at release-check time, `package.json` still holds the **old** version while `CHANGELOG.md` already documents the **new** version. The version-ahead check relies on this gap.

---

## Running the tool

Run it once from the repository root, unpiped:

```bash
node scripts/release-check.js --output {SCRATCH}/release-check.json
```

- It detects the mode from the branch, fetches `origin`, runs every check of that mode in dependency order and does not stop at the first failure. The human table goes to the terminal; the JSON report (`schemaVersion` 1) is also written to the `--output` file. Read the JSON; it carries the evidence the table leaves out.
- Do not pipe it (`| tail`, `| head`): a pipe replaces the exit code with that of the last command. When the output is long, rely on the `--output` file.
- **Exit codes.** `0` (no failure, nothing not run), `1` (at least one FAIL) and `3` (no failure, at least one NOT RUN) all mean results are present: read them. `2` is a usage or harness error and produced no results: report it, with the tool's message, and stop. Never turn a `2` into step results.
- `--skip S0` only when `node_modules` is known to be current; say so in the report. The skipped step shows as NOT RUN (`skipped`) in the results: report it as a note, not as a failure of the code.
- `--mode release|pre-merge` only when the user names the mode for a detached HEAD. On a detached HEAD without `--mode` the tool exits `2`; ask which branch is meant.
- `--only {ids}` reruns selected steps after a fix (for example `--only S2,M2`). `--list` prints the check inventory; `--help` lists every flag.
- Each result's `log` field is the absolute path of the captured command output; its `command` field is the command for a manual rerun.

The mode follows from the branch (`context.branch`):

| Branch | Mode | Steps to run |
|--------|------|--------------|
| `main` | **Release** | Shared checks S0–S5, then release checks R1–R5 |
| any other name | **Pre-merge** | Shared checks S0–S5, then pre-merge checks M1–M5 |
| empty (detached HEAD) | none | The tool exits `2`. Ask which branch is meant, then rerun with `--mode`. |

State the detected mode and branch name (`context.mode`, `context.branch`) in the first line of the report. State the baseline (`context.base`) when quoting behind/ahead counts: they differ from the "ahead/behind" in `git status -sb`, which compares against the branch's own remote.

---

## From results to report

Each result has `id`, `step`, `status` (`PASS`, `FAIL`, `NOT_RUN`, `REVIEW`), `detail`, `notes`, `review`, `fix`, `evidence`, `command` and `log`. The report has one row per step (`S0`, `R2`, `M3`, ...), so results with a dotted id (`R2.version`, `M2.tag`, `M3.sigint`) roll up into their step.

**Step roll-up.**

- Any `FAIL` among a step's results makes the step `FAIL`; name each failing sub-check in the detail.
- Otherwise any `NOT_RUN` makes the step `NOT RUN`, naming the reason. Do not count it as a pass.
- Otherwise any `REVIEW` is judged by you (see below); the step takes the result of that judgement.
- Otherwise the step is `PASS`, or `PASS (noted)` when any result carries `notes` that the reader should see (a warning, an unchanged test file, an uncommitted change).

**REVIEW results are evidence, not results.** The tool gathered facts and listed open questions in `review`. Answer them using the rule text in this skill for the step (R2, M2, M3), reading the files the evidence names. The tool does not decide what an interactive module is, what the public surface is, or whether a manifest document was required: those are this skill's policy. Mark the step `PASS`, `PASS (noted)` or `FAIL` by that judgement, and never leave a step at `REVIEW`.

**Read the `log` before reporting a FAIL.** The `detail` is one line. The log holds the failing output, so quote the real cause and the fix, not just the step name. The `fix` field is a suggestion the tool never applies.

**NOT RUN.** A `NOT_RUN` result carries a reason: `skipped` (requested), `blocked` (a prerequisite failed or did not run), `tool-missing`, `network` (registry or remote unreachable), `unavailable` (the input the check needs does not exist) or `internal-error` (a bug in the tool, not a finding about the code). Name the reason in the detail. `internal-error` and `unavailable` are NOT RUN, never a pass and never a failure of the code; for `internal-error`, report the tool's message and mention that the tool needs fixing. A `blocked` step is reported next to the step that blocked it.

**The summary line is not a verdict.** The tool prints counts and never says READY. Only this skill, after the judgement above, states the verdict. The tool never grants `ACCEPTED`; that result comes from the user alone (see [Report](#report)).

**Warnings.** A warning on a command that exits 0 (for example npm's `install-scripts` notice) does not fail the step. It arrives in `notes`; mention it in the step's detail so it is visible.

---

## Shared checks (both modes)

The tool runs S0 to S5. The rules below define what each one decides and how to read its result.

### S0. Clean install

`npm ci` installs exactly what `package-lock.json` pins, and fails when the lock file is out of sync with `package.json`. Must exit 0. Its closing `npm audit` summary (vulnerability counts, an `npm audit fix` hint) covers dev dependencies too and does not decide this step; S5 judges production dependencies only. Mention it in the detail if it looks alarming. **Fix:** `npm install`, then commit the lock file. Skip only when `node_modules` is known to be current (`--skip S0`), and say so in the report.

### S1. TypeScript type check

`npm run typecheck` must complete with no errors.

### S2. Test suite

`npm test`: all Vitest tests must pass. This includes `tests/node-floor.test.ts`, which fails when the supported Node version disagrees between `src/preflight.ts`, `package.json`, `tsup.config.ts`, the CI matrix and the docs. Skipped tests are acceptable.

CI also runs the suite on Windows. This skill cannot; that is a standing limitation, not a finding, so it does not change S2's result. State it once as a footnote under the report table (see [Report](#report)), never as a `PASS (noted)` reason.

### S3. Build and dist output

`npm run build`: tsup must produce the `dist/` output without errors, and the entry files `dist/index.js`, `dist/index.cjs`, `dist/changelog/index.js` and `dist/changelog/index.cjs` must exist.

### S4. Packed contents

`npm pack --dry-run` runs after S3 and writes nothing. The file list is compared with `package.json`:

- Every file named by `main`, `module`, `types` and each target in `exports` is in the list. A missing entry file means the published package would be broken for consumers.
- The pack policy is judged against the `files` field. `files` ships `dist/`, the `docs/*.md` guides and the project manifest (`docs/agents/project-manifest/`). A packed path is forbidden when it starts with `src/`, `tests/`, `fixtures/`, `scripts/` or `docs/agents/`, except under the manifest exception `docs/agents/project-manifest/`, so every other folder below `docs/agents/` (plans, research) stays out of the package. The manifest README, `docs/agents/project-manifest/README.md`, is required in the list.

### S5. Dependency advisories

`npm audit --omit=dev --audit-level=high` must exit 0. For a zero-dependency library this is expected to report nothing (dev-dependency findings printed by `npm ci` in S0 are out of scope here); any finding is a sign that a production dependency was added (see M3). Findings below `high` are reported, not failed. When the registry cannot be reached, the step is `NOT RUN` (`network`), never a pass.

---

## Release checks (on `main`)

### R1. Branch state

`main` must be neither behind nor ahead of `origin/main` (`0 0`). Behind means the release would miss upstream work. Ahead means unpushed commits that `npm version` would build on, and the push at the end would carry them along unreviewed. A failed fetch is reported, because the comparison then runs against a stale ref.

### R2. Changelog version ahead

The topmost version in `CHANGELOG.md` (the first line matching `## vX.Y.Z`) is compared with the `version` field of `package.json` as semver. The tool reports these as `R2.version`, `R2.finalized` and `R2.bump`.

**Pass:** changelog version > package.json version.
**Fail:** they are equal (changelog not updated yet), or package.json is ahead (version bumped without a changelog entry).

Also verify:

- The topmost heading does **not** carry a `**WIP; UNRELEASED**` marker. A marked entry has not been finalized for release (`R2.finalized`).
- The bump matches the change (`R2.bump`, evidence only). Judge it from the commits and changed files since the last tag: a breaking change to the public API needs a major bump and, per `AGENTS.md`, must have been documented before it was implemented. The public surface is skill policy: read `docs/agents/project-manifest/api-surface.md` and the changed exports, not only the tool's file groups.

### R3. Git tag gap

The changelog top version must **not** already have a corresponding tag in **either** form: with the `v` prefix (`v1.2.0`, the form `npm version` creates) or without (`1.2.0`, a hand-made tag that would collide with the release). Releases are never tagged by hand. A matching tag means this version has already been released.

**Pass:** neither `X.Y.Z` nor `vX.Y.Z` exists for the changelog top version.
**Fail:** a matching tag was found; the changelog entry is a re-release of an already-tagged version.

### R4. Publish access

`npm whoami` must print the account that publishes `@mistralys/` packages. A failure means `npm login` is needed before `npm publish`. This is an **action needed**, not a defect of the code: report it as such. Report it as not run when the registry cannot be reached.

### R5. Git working tree

Run after the build (S3). The working tree must be **clean** before running `npm version`, and the build must not leave tracked files modified (`dist/` is gitignored). Untracked files that are not ignored count as dirty. Commit or stash anything pending first.

---

## Pre-merge checks (on a feature branch)

### M1. Merge-readiness against `main`

The tool reads `<behind> <ahead>` relative to `origin/main` and runs the dry-run merge (`git merge-tree --write-tree`), which touches neither the working tree nor any ref. A `<behind>` above zero means `main` moved on; report how far, and that upstream should be integrated before the merge. A merge that is not clean fails the check and lists the conflicting files. Report when `<ahead>` is zero (nothing to merge).

### M2. Changelog and version discipline

Reported as `M2.heading`, `M2.version`, `M2.tag` and `M2.entry`.

- The branch changes shipped behaviour (anything under `src/`, or a changed public type, export or CLI-facing behaviour) → `CHANGELOG.md` must carry an entry for it, as the topmost `## vX.Y.Z` heading, strictly **ahead** of the latest tag. A branch that changes only tests, docs or tooling needs no entry. `M2.entry` is evidence: judge whether the entry covers the change.
- The changelog heading is judged by this table. "Finalized" means the entry has a **summary paragraph** between the title and the change list, which is what the changelog curator adds when it finalizes an entry. The marker alone does not make an entry finalized, and neither does the version number.

  | Heading marker | Summary paragraph | Version ahead of the last tag | Result |
  |----------------|-------------------|-------------------------------|--------|
  | `**WIP; UNRELEASED**` | any | yes | PASS: expected on a branch |
  | none | present | yes | PASS (noted): finalized by the changelog curator ahead of the release |
  | none | missing | any | FAIL: the entry is neither marked as work in progress nor finalized. Fix: re-add the marker, or run the changelog curator |
  | any | any | no (equal to or below the tag) | FAIL: the entry must be strictly ahead of the latest tag |

  A finalized heading never excuses a version bump in the manifests (next bullet). The bump is the finding; do not add the heading to it.
- **Base-tip comparison.** The tool diffs `package.json` fields against the tip of `origin/main`, not the merge base. When `main` moved on, a reported field change may be main's and not the branch's; check it against the branch's own commits before reporting it as a branch change.
- The `version` field in `package.json` must be **unchanged** by the branch, and so must the version fields in `package-lock.json` (the top-level `version` and `packages[""].version`). `npm version` bumps them at release time; a branch that bumps them by hand breaks the version-ahead check on `main`. On a failure name both files in the fix: restore the old version in each (a version bump already committed on the branch needs a follow-up commit that reverts it).
- **Committed versus working tree.** Committed history and the working tree can disagree. When only the committed diff shows the bump, the step stays `FAIL`, and the detail says the fix is in the working tree and needs a commit.
- A breaking change to the public API is documented in the entry and is never merged silently (`AGENTS.md`, Failure Protocol): flag it for review.
- No tag exists for the entry's version.

### M3. Invariants, tests and documentation

Reported as `M3.deps`, `M3.exit`, `M3.sigint`, `M3.tests` and `M3.docs`.

- **Zero production dependencies** (`constraints.md` §1): `M3.deps` must pass.
- **No `process.exit()` in library code** (`AGENTS.md`, Failure Protocol): library code returns an exit code instead. `M3.exit` matches code, not the doc comments that say the library never calls it.
- **Interactive modules clean up on SIGINT** (`constraints.md` §6): every new or changed interactive module registers the handler and restores the terminal. `M3.sigint` lists, per changed `src/` file, the lines that match the SIGINT patterns; deciding which files are interactive modules is your judgement. Read each interactive module in full; none may be skipped.

  Expect, per module, a `SIGINT` registration, its removal on every exit path, and terminal restoration on every exit path including errors. Restoration often goes through the shared helpers in `src/raw-mode.ts`, not a direct `setRawMode(false)`: `restoreTerminal()` removes the keypress listeners, disables raw mode and pauses stdin, and `exitRawMode()` disables raw mode and pauses stdin. A call to either counts as restoration, but read `src/raw-mode.ts` once to confirm that is still what the helper does. A module that delegates to another interactive module is covered by it; say which one. A pattern match alone is not a pass: confirm the cleanup runs on the confirm, cancel and SIGINT paths.

  **The bar for error paths.** Cleanup must also run when the module's own code throws while raw mode is on (a render function or a keypress handler). Judge it like this:

  | Situation | Result |
  |-----------|--------|
  | A `try`/`catch`/`finally` (or equivalent) restores the terminal when such code throws | PASS |
  | No such guard, but the throwing code is trivially safe (pure string building from already-validated input) | PASS (noted): name the unguarded call and why it cannot throw |
  | No such guard, and the code calls user-supplied callbacks or can throw on caller input | FAIL: the terminal can be left in raw mode |

  A new module that merely repeats an unguarded pattern already present in the existing interactive modules is still judged by this table; mention that the pattern is shared.
- Changed files under `src/` come with changed or added files under `tests/` (or a stated reason why none apply). `M3.tests` maps each changed `src/` file to its mirror test and marks it changed or unchanged; the mirror is the nested convention `src/x/y.ts` -> `tests/x/y.test.ts`, a naming convention and not proof of coverage. A project test file with a flat layout (for example `tests/y.test.ts`) is shown as a missing mirror; look for it by hand before calling the source file uncovered. Renamed or copied `src/` files (status `R` or `C`) get no `M3.sigint` or `M3.tests` entry; read them from the diff by hand. A changed test file elsewhere in the diff does not count for an uncovered source file; report the uncovered ones. A changed source file whose existing test file is unchanged is `PASS (noted)` when that test file exercises the changed behaviour (read it to confirm), and uncovered when it does not. A source file with no test file at all (a pure re-export in `src/index.ts`, for example) needs a stated reason, and a re-export is covered by the build and typecheck steps.
- Each changed area has its manifest documents updated in the same diff, per the *Manifest Maintenance Rules* table in `AGENTS.md` (for example a changed export → `api-surface.md`; a new source file → `file-tree.md`; a changed menu loop or setup wizard → `data-flows.md`; CLI-facing behaviour → `README.md`). `M3.docs` lists the changed source files and manifest documents (a `package.json` field change in it is compared with the tip of `origin/main`, so check it against the branch's own commits as under M2); deciding which document each change requires is your judgement, from that table. A changed Node floor must move all its locations together; S2 verifies that.

Report every applicable row whose document is missing from the diff.

### M4. Branch hygiene

Uncommitted changes are not part of the merge: list them and say so. When the uncommitted changes include this skill's own file (`.claude/skills/release-check/SKILL.md`), state that the check ran against the working-tree version of the skill, not the committed one. `dist/` is gitignored output, so no file under it may be tracked. Report scratch artefacts in the diff (logs, screenshots, local tarballs).

### M5. Release gap is left alone (no separate result)

This step adds no result row of its own, and the tool has no `M5` check. Release work on the branch is already judged by M2: a `package.json` version change or a tag for the unreleased version fails M2. Only check here for anything M2 does not cover, such as publish artefacts (a packed `.tgz`, which M4 also reports), and record it under M2 or M4. Reporting the same finding in two rows counts one defect as two failures. A finalized changelog heading is judged by the M2 table and is not release work by itself; a version bump is the finding, and it is reported once under M2.

Readiness to merge is not readiness to release; the release check on `main` still applies after the merge.

---

## Report

Finish with one table covering every step run, then the verdict. In pre-merge mode, M5 has no row (see M5).

| Step | Result | Detail |
|------|--------|--------|
| S0 Clean install | PASS / PASS (noted) / ACCEPTED / FAIL / NOT RUN | one line: the evidence or the failing output |

Results:

- **PASS:** the step's condition holds.
- **PASS (noted):** the condition holds, and the detail carries something the reader should see (a warning, an unchanged test file, an uncommitted change).
- **ACCEPTED:** the condition does not hold, but the user has explicitly waived that specific finding in this session. The detail names the finding and who waived it. An agent never grants an acceptance itself, and neither does the tool: ask when a finding looks like a judgment call, and keep it `FAIL` until the user answers. Only the user's own words count; a rule in this skill that allows a case outright (such as the finalized changelog heading in M2) is a `PASS (noted)`, not an acceptance.
- **FAIL:** the condition does not hold. The detail carries the cause from the log and the fix.
- **NOT RUN:** the step could not run (no network, missing tool, skipped, blocked, tool error). The detail names the reason.

Under the table, add the standing footnote: "The Windows leg of the test suite is verified by CI only." It is a limitation of this skill, not a result, and appears in every report.

- **Release mode verdict:** `READY FOR npm version` only when every shared and release step is PASS, PASS (noted) or ACCEPTED. Otherwise `NOT READY`, listing each failure with its fix.
- **Pre-merge verdict:** `READY TO MERGE` when every shared and pre-merge step is PASS, PASS (noted) or ACCEPTED. Otherwise `NOT READY`.
- List every `ACCEPTED` finding in the verdict, so a waived finding stays visible.
- A step that could not run (no network, missing tool, tool `internal-error`) is `NOT RUN` and is named in the verdict, never counted as a pass.

---

## Tagging and Publishing (user step, release mode only)

When the verdict is `READY FOR npm version`, the user runs:

```bash
npm version <version>   # e.g. npm version 1.2.0
npm publish
```

`npm version` automatically bumps `package.json`, creates a commit, and creates the Git tag. Push the commit and the tag afterward, then create the GitHub release from that tag:

```bash
git push && git push origin v<version>
```
