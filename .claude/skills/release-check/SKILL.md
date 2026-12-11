---
name: release-check
description: 'Branch-aware readiness check for the @mistralys/cli-menu package. On main it is a release check, run before executing `npm version`: changelog ahead of package.json, no existing tag, typecheck, tests, build, dist output, packed contents, dependency advisories, publish login and a clean tree. On any other branch it is a pre-merge check: the same quality gates plus merge conflicts against main, changelog entry, version bump discipline, tests, manifest documentation and the zero-dependency and no-process.exit invariants. Use when: preparing a release, verifying release readiness, checking whether a feature branch is ready to merge.'
---

# Release Check

For the full release flow and rationale, see [`docs/releasing.md`](../../../docs/releasing.md).

The stage of the flow follows from the branch:

- **On `main`:** a **release check**. It validates that the package is ready for `npm version {VERSION}`.
- **On any other branch:** a **pre-merge check**. It validates that the branch is ready to merge into `main`. It never asks for a version bump, a finalized release or a tag; none of those belong on a feature branch.

This skill only reports. Do not stage, commit, tag, push or stash to fix a failure; name the fix and leave the git write to the user. The one command that touches the remote is `git fetch`, which updates remote-tracking refs only. The checks do write gitignored output: S0 reinstalls `node_modules` and S3 regenerates `dist/`. That is expected and is not a git write.

Run every step; do not stop at the first failure. Independent steps (for example the read-only git checks M1, M2 and M4) may be batched into one command, but every step must still appear in the final table with its own result, then the verdict (see [Report](#report)). Steps with a dependency keep their order: S0 before S1–S3, S3 before S4.

**Scratch directory.** `{SCRATCH}` in the commands below is any directory outside the repository (for example the agent session's scratchpad or the OS temp folder). Never write scratch output into the repository.

**Judging exit codes.** Run every command whose exit code decides a step on its own, without a pipe (`| tail`, `| head`). A pipe replaces the exit code with that of its last command, and the way to read the earlier one differs between shells (`PIPESTATUS` in bash, `pipestatus` in zsh). When the output is long, redirect it to a file and read that instead.

**Warnings.** A warning on a command that exits 0 (for example npm's `install-scripts` notice) does not fail the step. Mention it in the step's detail so it is visible.

**Batching the fixed commands.** S1–S5 are fixed commands whose only output that matters is the exit code. Run them from one script kept in `{SCRATCH}`, which logs each step to its own file and prints one line per step, then read the logs of the failing steps. Keep the commands unpiped inside the script:

```bash
cd {REPO}
for step in "S1:npm run typecheck" "S2:npm test" "S3:npm run build" "S5:npm audit --omit=dev --audit-level=high"; do
  id="${step%%:*}"; cmd="${step#*:}"
  $cmd > "{SCRATCH}/$id.log" 2>&1
  echo "$id exit $? ($cmd)"
done
```

S0 runs first and S4 after S3, as before, and the judgement steps (M2, M3, R2) stay with the agent.

**Version rule takes precedence.** On a feature branch, this skill's rule that `package.json` keeps its released version (M2) overrides any general guidance to keep project version fields at the WIP changelog version. The version is bumped by `npm version` on `main`, never by the branch.

> **About `npm run release-check`.** The repository's own script covers a subset of the release checks below (changelog ahead, tag gap, typecheck, tests, build, dist output, working tree). Do not use it as a substitute for this skill: it has no branch awareness, and its process exit code does not reflect failures (the verdict is only in its printed summary). This skill runs the underlying commands directly and judges each exit code.

---

## Release Flow Context

Releases follow a two-step sequence:

1. **Pre-release (this skill, on `main`):** all release checks below must pass.
2. **Tag and publish:** `npm version {VERSION}` (auto-bumps `package.json` and the lock file, creates a Git commit and tag), then `npm publish`.

> `npm version` creates the Git tag automatically. Therefore at release-check time, `package.json` still holds the **old** version while `CHANGELOG.md` already documents the **new** version. The version-ahead check relies on this gap.

---

## Procedure

### 0. Determine the mode

```bash
git branch --show-current
git fetch origin
```

| Output | Mode | Steps to run |
|--------|------|--------------|
| `main` | **Release** | Shared checks S0–S5, then release checks R1–R5 |
| any other name | **Pre-merge** | Shared checks S0–S5, then pre-merge checks M1–M5 |
| empty (detached HEAD) | none | Stop. Ask which branch is meant. |

State the detected mode and branch name in the first line of the report.

---

## Shared checks (both modes)

### S0. Clean install

```bash
npm ci
```

Installs exactly what `package-lock.json` pins, and fails when the lock file is out of sync with `package.json`. Must exit 0. Its closing `npm audit` summary (vulnerability counts, an `npm audit fix` hint) covers dev dependencies too and does not decide this step; S5 judges production dependencies only. Mention it in the detail if it looks alarming. **Fix:** `npm install`, then commit the lock file. Skip only when `node_modules` is known to be current, and say so in the report.

---

### S1. TypeScript type check

```bash
npm run typecheck
```

Must complete with no errors.

---

### S2. Test suite

```bash
npm test
```

All Vitest tests must pass. This includes `tests/node-floor.test.ts`, which fails when the supported Node version disagrees between `src/preflight.ts`, `package.json`, `tsup.config.ts`, the CI matrix and the docs. Skipped tests are acceptable.

CI also runs the suite on Windows. This skill cannot, so state that the Windows leg is verified by CI only.

---

### S3. Build and dist output

```bash
npm run build
```

tsup must produce the `dist/` output without errors. Then confirm the entry files exist:

```bash
node -e "['dist/index.js','dist/index.cjs','dist/changelog/index.js','dist/changelog/index.cjs'].forEach(f=>require('fs').accessSync(f));console.log('dist output verified')"
```

---

### S4. Packed contents

```bash
npm pack --dry-run --json --ignore-scripts
```

Run after S3. Nothing is written. Compare the file list with `package.json`:

- Every file named by `main`, `module`, `types` and each target in `exports` is in the list.
- The list holds `dist/` and `docs/` (the `files` field) and no `src/`, `tests/`, `fixtures/` or `scripts/`.

This comparison can be done with one snippet instead of by eye. Save the pack output to a file outside the repository first (`npm pack --dry-run --json --ignore-scripts > {SCRATCH}/pack.json`), then run:

```bash
node -e "
const p=require('{SCRATCH}/pack.json')[0].files.map(f=>f.path);
const pk=require('./package.json');
const need=new Set();
(function w(o){if(typeof o==='string')need.add(o.replace(/^\.\//,''));else if(o&&typeof o==='object')Object.values(o).forEach(w)})([pk.main,pk.module,pk.types,pk.exports]);
const missing=[...need].filter(f=>f&&!p.includes(f));
const forbidden=p.filter(f=>/^(src|tests|fixtures|scripts)\//.test(f));
console.log({missing,forbidden,dist:p.some(f=>f.startsWith('dist/')),docs:p.some(f=>f.startsWith('docs/'))});
process.exit(missing.length||forbidden.length?1:0)"
```

Exit 0 with `dist` and `docs` both `true` is a pass.

A missing entry file means the published package would be broken for consumers.

---

### S5. Dependency advisories

```bash
npm audit --omit=dev --audit-level=high
```

Must exit 0. For a zero-dependency library this is expected to report nothing (dev-dependency findings printed by `npm ci` in S0 are out of scope here); any finding is a sign that a production dependency was added (see M3). Findings below `high` are reported, not failed. When the registry cannot be reached, report the check as **not run**, never as passed.

---

## Release checks (on `main`)

### R1. Branch state

```bash
git rev-list --left-right --count origin/main...HEAD
```

Must print `0	0`: `main` neither behind nor ahead of `origin/main`. Behind means the release would miss upstream work. Ahead means unpushed commits that `npm version` would build on, and the push at the end would carry them along unreviewed.

---

### R2. Changelog version ahead

Extract the topmost version from `CHANGELOG.md` (the first line matching `## vX.Y.Z`). Read the `version` field from `package.json`. Parse both as semver and verify the changelog version is **strictly greater** than the `package.json` version.

**Pass:** changelog version > package.json version.
**Fail:** they are equal (changelog not updated yet), or package.json is ahead (version bumped without a changelog entry).

Also verify:

- The topmost heading does **not** carry a `**WIP; UNRELEASED**` marker. A marked entry has not been finalized for release.
- The bump matches the change. A breaking change to the public API needs a major bump and, per `AGENTS.md`, must have been documented before it was implemented.

---

### R3. Git tag gap

```bash
git tag --sort=-v:refname | head -5
```

Confirm that the changelog top version does **not** already have a corresponding tag in **either** form: with the `v` prefix (`v1.2.0`, the form `npm version` creates) or without (`1.2.0`, a hand-made tag that would collide with the release). Releases are never tagged by hand. A matching tag means this version has already been released.

**Pass:** neither `X.Y.Z` nor `vX.Y.Z` exists for the changelog top version.
**Fail:** a matching tag was found; the changelog entry is a re-release of an already-tagged version.

---

### R4. Publish access

```bash
npm whoami
```

Must print the account that publishes `@mistralys/` packages. A failure means `npm login` is needed before `npm publish`. This is an **action needed**, not a defect of the code: report it as such. Report it as not run when the registry cannot be reached.

---

### R5. Git working tree

```bash
git status --short
```

Run this after the build (S3). The working tree must be **clean** before running `npm version`, and the build must not leave tracked files modified (`dist/` is gitignored). Untracked files that are not ignored count as dirty. Commit or stash anything pending first.

---

## Pre-merge checks (on a feature branch)

### M1. Merge-readiness against `main`

```bash
git rev-list --left-right --count origin/main...HEAD
git merge-tree --write-tree origin/main HEAD
```

The first command prints `<behind> <ahead>`. A `<behind>` above zero means `main` moved on; report how far, and that upstream should be integrated before the merge. The second command is a dry-run merge that touches neither the working tree nor any ref: exit 0 means it merges cleanly, exit 1 lists the conflicting files. Any conflict fails the check. Report when `<ahead>` is zero (nothing to merge).

---

### M2. Changelog and version discipline

```bash
git diff --name-only origin/main...HEAD
git diff origin/main...HEAD -- package.json
git describe --tags --abbrev=0
```

- The branch changes shipped behaviour (anything under `src/`, or a changed public type, export or CLI-facing behaviour) → `CHANGELOG.md` must carry an entry for it, as the topmost `## vX.Y.Z` heading, strictly **ahead** of the latest tag. A branch that changes only tests, docs or tooling needs no entry.
- The changelog heading is judged by this table. "Finalized" means the entry has a **summary paragraph** between the title and the change list, which is what the changelog curator adds when it finalizes an entry. The marker alone does not make an entry finalized, and neither does the version number.

  | Heading marker | Summary paragraph | Version ahead of the last tag | Result |
  |----------------|-------------------|-------------------------------|--------|
  | `**WIP; UNRELEASED**` | any | yes | PASS: expected on a branch |
  | none | present | yes | PASS (noted): finalized by the changelog curator ahead of the release |
  | none | missing | any | FAIL: the entry is neither marked as work in progress nor finalized. Fix: re-add the marker, or run the changelog curator |
  | any | any | no (equal to or below the tag) | FAIL: the entry must be strictly ahead of the latest tag |

  A finalized heading never excuses a version bump in the manifests (next bullet). The bump is the finding; do not add the heading to it.
- The `version` field in `package.json` must be **unchanged** by the branch, and so must the version fields in `package-lock.json` (the top-level `version` and `packages[""].version`). `npm version` bumps them at release time; a branch that bumps them by hand breaks the version-ahead check on `main`. Check the lock file with `git diff origin/main...HEAD -- package-lock.json`, and on a failure name both files in the fix: restore the old version in each (a version bump already committed on the branch needs a follow-up commit that reverts it).
- **Committed versus working tree.** The three-dot diffs above read committed history only. A fix that has been made in the working tree but not committed still shows as a failure there. Also run `git diff origin/main -- package.json package-lock.json` (it compares the working tree): when only the committed diff shows the bump, the step stays `FAIL`, and the detail says the fix is in the working tree and needs a commit.
- A breaking change to the public API is documented in the entry and is never merged silently (`AGENTS.md`, Failure Protocol): flag it for review.
- No tag exists for the entry's version.

---

### M3. Invariants, tests and documentation

Using the diff from M2, check that:

- **Zero production dependencies** (`constraints.md` §1): the command below must exit 0.

  ```bash
  node -e "const d=require('./package.json').dependencies;process.exit(d&&Object.keys(d).length?1:0)"
  ```

- **No `process.exit()` in library code** (`AGENTS.md`, Failure Protocol): library code returns an exit code instead. The command below must print nothing. It matches code, not the doc comments that say the library never calls it.

  ```bash
  grep -rnE "^[[:space:]]*([^[:space:]*/].*)?process\.exit[[:space:]]*\(" src
  ```

- **Interactive modules clean up on SIGINT** (`constraints.md` §6): every new or changed interactive module (list them from the M2 diff; read each one, none may be skipped) registers the handler and restores the terminal. Start with a grep, then read the matches in context:

  ```bash
  grep -nE "SIGINT|setRawMode|restoreTerminal|exitRawMode|process\.off|removeListener" {CHANGED_INTERACTIVE_FILES}
  ```

  Expect, per module, a `SIGINT` registration, its removal on every exit path, and terminal restoration on every exit path including errors. Restoration often goes through the shared helpers in `src/raw-mode.ts`, not a direct `setRawMode(false)`: `restoreTerminal()` removes the keypress listeners, disables raw mode and pauses stdin, and `exitRawMode()` disables raw mode and pauses stdin. A call to either counts as restoration, but read `src/raw-mode.ts` once to confirm that is still what the helper does. A module that delegates to another interactive module is covered by it; say which one. A grep match alone is not a pass: confirm the cleanup runs on the confirm, cancel and error paths.
- Changed files under `src/` come with changed or added files under `tests/` (or a stated reason why none apply). Map them: for each changed `src/` file name the test file that covers it, and mark it **changed** or **unchanged** in this diff. A changed test file elsewhere in the diff does not count for an uncovered source file; report the uncovered ones. A changed source file whose existing test file is unchanged is `PASS (noted)` when that test file exercises the changed behaviour (read it to confirm), and uncovered when it does not. A source file with no test file at all (a pure re-export in `src/index.ts`, for example) needs a stated reason, and a re-export is covered by the build and typecheck steps.
- Each changed area has its manifest documents updated in the same diff, per the *Manifest Maintenance Rules* table in `AGENTS.md` (for example a changed export → `api-surface.md`; a new source file → `file-tree.md`; a changed menu loop or setup wizard → `data-flows.md`; CLI-facing behaviour → `README.md`). A changed Node floor must move all its locations together; S2 verifies that.

Report every applicable row whose document is missing from the diff.

---

### M4. Branch hygiene

```bash
git status --short
git ls-files dist
```

Uncommitted changes are not part of the merge: list them and say so. When the uncommitted changes include this skill's own file (`.claude/skills/release-check/SKILL.md`), state that the check ran against the working-tree version of the skill, not the committed one. `git ls-files dist` must print nothing, since `dist/` is gitignored output. Report scratch artefacts in the diff (logs, screenshots, local tarballs).

---

### M5. Release gap is left alone (no separate result)

This step adds no result row of its own. Release work on the branch is already judged by M2: a `package.json` version change or a tag for the unreleased version fails M2. Only check here for anything M2 does not cover, such as publish artefacts (a packed `.tgz`, which M4 also reports), and record it under M2 or M4. Reporting the same finding in two rows counts one defect as two failures. A finalized changelog heading is judged by the M2 table and is not release work by itself; a version bump is the finding, and it is reported once under M2.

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
- **ACCEPTED:** the condition does not hold, but the user has explicitly waived that specific finding in this session. The detail names the finding and who waived it. An agent never grants an acceptance itself: ask when a finding looks like a judgment call, and keep it `FAIL` until the user answers. Only the user's own words count; a rule in this skill that allows a case outright (such as the finalized changelog heading in M2) is a `PASS (noted)`, not an acceptance.
- **FAIL / NOT RUN:** as before.

- **Release mode verdict:** `READY FOR npm version` only when every shared and release step is PASS, PASS (noted) or ACCEPTED. Otherwise `NOT READY`, listing each failure with its fix.
- **Pre-merge verdict:** `READY TO MERGE` when every shared and pre-merge step is PASS, PASS (noted) or ACCEPTED. Otherwise `NOT READY`.
- List every `ACCEPTED` finding in the verdict, so a waived finding stays visible.
- A step that could not run (no network, missing tool) is `NOT RUN` and is named in the verdict, never counted as a pass.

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
