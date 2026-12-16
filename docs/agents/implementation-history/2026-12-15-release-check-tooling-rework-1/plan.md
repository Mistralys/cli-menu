# Plan — Release Check Tooling, Rework 1

## Plan Audit Cycles
- Audits: 3 (Sonnet 5.5 ×3) — Plan Auditor v1.15.0
- Architectural Reviews: 1 (Sonnet 5.5 ×1) — Plan Architect Reviewer v2.7.0

## Prior Project Context

The source plan `release-check-tooling` moved the mechanical release checks into `scripts/release-check.js` (14 of 14 work packages complete, 659 tests green). Its synthesis lists one Medium skill gap (the `packageJsonChanges` base-tip caveat), a Low-to-Medium drift risk between `SKILL.md` and the tool, and a set of Low follow-ups. Repository insight `9d5fefd6-1b12-4b2d-8858-e45f48c88222` records the same skill gap. Global insight `036a47bf-cce0-439f-8c8c-5908d08890e0` (a scan-based guard only covers what it scans) shaped the drift test to scan documentation, not just code. No strategic vision is set for `cli-menu`.

## Knowledge Base Reconciliation

| Insight ID | Title | What the plan overtakes | Executed by |
|------------|-------|-------------------------|-------------|
| 9d5fefd6-1b12-4b2d-8858-e45f48c88222 | release-check tool caveats the skill must judge: package.json base-tip read and flat-layout mirror tests | Its claims that the WP-014 skill rewrite never verified SKILL.md states the caveats, and that the R/C-status skip is "not pinned by a test". After step 5 the skill states all three caveats, and a test pins the R/C behaviour. | Ledger Knowledge Curator v1.4.2 (Targeted Reconciliation) |

## Summary

This rework addresses the actionable items of the `release-check-tooling` synthesis (`docs/agents/plans/2026-12-11-release-check-tooling/synthesis.md`), plus one release blocker found while triaging it. The unreleased v1.2.0 would publish everything under `docs/`, including agent plans, implementation history and research notes. The package will now ship the user guides and only the project manifest, so that agents in consuming projects can learn how the menu is set up. The packed-contents check (S4) will enforce that boundary with a policy that can say "deny, except" and "required". The release-check skill will gain the caveats the synthesis flagged, and a new drift test will stop the skill from silently diverging from the tool's flags, check ids and exit codes. The plan also folds in the low-priority hardening items of the run context, because the plan already touches those files. Finally, it reconciles the manifest and changelog with what ships, so the library can sit untouched for three months without undocumented state. CI gains a Node 24 matrix entry, because consumers move to the next LTS during the pause, and a monthly scheduled run so that breakage in the first months of the pause is noticed. GitHub is expected to disable that run about two months after the last push, and re-enabling it is one click. The remaining deferred items are recorded in the Deferred Items table.

## Architectural Context

- **Package contents** are defined by `package.json` `files` (currently `["dist", "docs"]`). npm always adds `package.json`, `README*` and `LICENSE*`.
- **The release-check tool** (`scripts/release-check.js`, `scripts/lib/release-check/`) is plain ESM, Node built-ins only. Repository constants live as frozen exports in `scripts/lib/release-check/context.js`. Pure helpers in `scripts/lib/release-check/pack.js` take those constants as parameters. The checks live in `scripts/lib/release-check/checks/` (`shared.js` holds S0–S5) and are registered in `checks/index.js` as `CHECKS`.
- **S4** runs `npm pack --dry-run --json` and calls `comparePack(paths, pkg, FORBIDDEN_PACK_PREFIXES)`. CI runs `--only S4 --no-fetch` on Ubuntu and Windows (`.github/workflows/ci.yml`).
- **The skill** (`.claude/skills/release-check/SKILL.md`) owns the policy and the verdict, and the tool owns the facts. A static scan keeps policy lists out of the tool.
- **The project manifest** (`docs/agents/project-manifest/`) is the canonical documentation for agents. `curation-log.md` is edited by the Manifest Curator only.
- **`AGENTS.md`** maintenance rules tie a release-check change to `SKILL.md`, `docs/releasing.md` and `file-tree.md`.
- **CI** (`.github/workflows/ci.yml`) runs on push to `main` and on pull requests only, on a matrix of `node: [22]` × `ubuntu-latest`, `windows-latest`. Its steps are `npm ci`, type check, tests, build and S4. `tests/node-floor.test.ts` requires the lowest matrix entry to equal `MIN_NODE_MAJOR`, so higher entries are allowed.

## Approach / Architecture

1. **Narrow `files`** to `["dist", "docs/*.md", "docs/agents/project-manifest"]`.
2. **Replace the deny list with a pack policy.** `context.js` exports `PACK_POLICY`, a frozen object with three lists:
   - `forbidden`: path prefixes that must not ship: `src/`, `tests/`, `fixtures/`, `scripts/`, `docs/agents/`.
   - `allowed`: prefixes exempt from `forbidden`: `docs/agents/project-manifest/`.
   - `required`: packed files that must be present beyond the entry files: `docs/agents/project-manifest/README.md`.

   `comparePack(paths, pkg, policy)` uses it. A path is forbidden when it matches a forbidden prefix and no allowed prefix. A required path that is not packed is reported under `missing`. S4 keeps the same result statuses, and its evidence gains a `policy` key next to the existing comparison keys and `packedCount`.
3. **Make the manifest discoverable to consumers:**
   - a short section in the manifest `README.md` for agents reading it from `node_modules`
   - a pointer in the root `README.md`
   - a statement of what ships in `tech-stack.md`
   - an `AGENTS.md` maintenance row for package contents
4. **Skill caveats.** State in `SKILL.md`, at the M2 and M3 rules, three facts the tool cannot judge:
   - field changes are compared with the tip of `origin/main`
   - mirror tests follow the nested naming convention, so flat test files are missed
   - renamed or copied `src/` files get no SIGINT hits and no mirror test

   Pin the third fact with a test.
5. **Drift test.** A new test reads `SKILL.md` and `api-surface.md` and compares them with `usageText()` and `CHECKS`.
6. **Run-context hardening**, in the files that steps 2 and 6 already touch:
   - one name for the WIP marker
   - a dedicated typecheck timeout
   - reject an empty or whitespace-only `--scratch` in `createScratch()`, the one place that covers both the CLI and direct `createContext()` callers
   - when context creation fails, remove exactly the directories the tool created, as reported by `mkdtemp` or by the return value of the recursive `mkdirSync`
   - redact URL userinfo in the fetch failure detail
7. **Docs, changelog, curation.** Update the manifest documents, `docs/releasing.md` and the v1.2.0 changelog entry. Then have the Manifest Curator record the packaging decision and refresh `curation-log.md`.
8. **CI coverage.** Add `24` to the Node matrix (`[22, 24]`) and add a monthly `schedule` trigger plus `workflow_dispatch` to `ci.yml`. The floor stays at 22.

## Rationale

- **Ship the manifest, not the history.** The manifest is current, canonical documentation that answers "how is the menu set up?" for a consumer's agent. Plans, implementation history and research are stale by design and would mislead a consumer, besides inflating the tarball.
- **An allowlist in `files`, enforced by S4.** `files` decides what ships, and S4 is the safety net. Each guards against a different mistake: an over-broad `files` entry, and a new folder under `docs/agents/` that would otherwise ship unnoticed.
- **A policy object instead of a second array.** The policy needs three related lists (deny, exception, required). Passing them as one frozen object keeps `comparePack()` at three parameters and gives later rules one place to live. The `required` list has a current consumer: the manifest README, which consumers' agents will depend on.
- **The drift test parses `usageText()`.** The usage text is the tool's user-visible contract, and `args.js` documents it as naming every flag. Parsing it avoids a new exported flag table whose only consumer would be the test.
- **Node 24 in CI, floor unchanged.** Consumers run the library on whatever LTS they use, and Node 24 is the active LTS. Testing it costs one matrix entry. Raising the floor would be a breaking change and is deferred.
- **A scheduled run.** Without one, nothing runs while the library sits idle. A monthly run notices changes in runner images, npm or Node patch releases between pushes. It does not cover the whole three-month pause. GitHub's documentation does not count scheduled runs as repository activity, so the plan assumes it disables the workflow 60 days after the last push, which leaves about two scheduled runs. The plan promises those two runs and a documented one-click re-enable, not coverage of the whole pause. `workflow_dispatch` lets the maintainer re-run it by hand. It does not watch security advisories: the package has zero production dependencies, so advisories against dev dependencies never reach consumers.
- **Hardening is folded in.** Each item is a few lines in `context.js` or `shared.js`, which steps 2 and 6 already change. Deferring them again would leave them unfunded through the planned three-month pause.
- **One home for the scratch rules.** `args.js` already rejects an exactly-empty `--scratch` with exit 2. The remaining gaps are whitespace-only values and programmatic `createContext()` callers, and only `createScratch()` sees both. Putting the check there keeps one chokepoint and leaves `args.js` untouched. The cleanup rule needs a precise meaning of "created by the tool". A recursive `mkdirSync` also creates missing parents, so removing only the leaf would leave stray parents behind, and guessing at parents could remove a user directory. The recursive `mkdirSync` returns the first directory it actually created, or `undefined` when everything already existed. That return value is exactly the root to remove.

## Considered Alternatives

| Decision | Chosen Shape | Alternatives Considered | Trade-Off Summary |
|----------|--------------|-------------------------|-------------------|
| How to limit shipped docs | Explicit `files` allowlist (`docs/*.md`, `docs/agents/project-manifest`) | Keep `docs` and add an `.npmignore`; negated `files` entries (`!docs/agents/plans`) | The allowlist states the intent directly, and a new folder stays out by default. `.npmignore` and negations are deny lists that leak every new folder. |
| S4 rule shape | `PACK_POLICY` `{ forbidden, allowed, required }` | Add the three history folders to `FORBIDDEN_PACK_PREFIXES`; forbid `docs/agents/` with no exception | Per-folder denial misses the next folder under `docs/agents/`. A blanket denial forbids the manifest the user wants shipped. |
| Whether `curation-log.md` ships | Ship the whole `project-manifest/` folder | Exclude it with a narrower glob | The manifest README links to it, so excluding it leaves a broken link in the package. At a few kB it costs nothing, and it explains the manifest's deliberate gaps to a reader. |
| Drift test source of truth | Parse `usageText()` and import `CHECKS` | Export a flag-spec table from `args.js` and refactor the parser onto it | A flag table would be a refactor whose only new consumer is the test. The usage text is already the documented contract. |
| Which `SKILL.md` flags the drift test checks | Code spans and fenced lines that start with `--` or `node scripts/release-check.js`, plus any flag outside a code span; spans starting with another command are skipped | A named allowlist of foreign flags; only the "Running the tool" section; the reverse direction (every `usageText()` flag appears in `SKILL.md`) | An allowlist needs an edit for every new `npm` or `git` example. A section limit misses the flags named in the S0 step. The reverse direction fails today, because the skill names 7 of 11 flags and defers to `--help`; `api-surface.md` already carries the full list. |
| CI cadence while idle | Monthly `schedule` plus `workflow_dispatch` | Weekly schedule; no schedule | Weekly multiplies noise for a library that is not changing. No schedule leaves the pause unobserved. The monthly run covers about the first two months before GitHub's 60-day auto-disable, and the docs say so. |
| Where an empty `--scratch` is rejected | `createScratch()` only; `args.js` unchanged | `parseCliArgs()` only; leave the choice to the implementer | `args.js` covers only the CLI and already rejects the exactly-empty case. Leaving the choice open risks two checks for one rule. `createScratch()` covers whitespace and programmatic callers. |
| What the failure cleanup removes | The root reported by `mkdtemp` or by the recursive `mkdirSync` return value | Remove the leaf only; check existence before creating and remove the requested path | Removing the leaf leaves newly created parents behind. A pre-creation existence check still cannot tell which parents were new. The `mkdirSync` return value names exactly the first new directory, and it is `undefined` when nothing was created. |
| Next-LTS coverage | Add Node 24 to the matrix, keep the floor at 22 | Raise the floor to 24; test 24 only | Raising the floor breaks Node 22 consumers before 22's end of life. Testing 24 alone drops the floor from CI and fails `node-floor.test.ts`. |
| Where consumer guidance lives | Manifest `README.md` section, plus a root `README.md` pointer | A separate `docs/agents/CONSUMERS.md` | A new file needs its own `files` entry and policy exception. The manifest README is what an agent opens first anyway. |

## Pattern Alignment

- Follows: repository constants as frozen exports in `scripts/lib/release-check/context.js`, passed into the pure helpers of `scripts/lib/release-check/pack.js`.
- Follows: harness errors throw `HarnessError` (exit 2), in `scripts/lib/release-check/context.js`.
- Follows: static-scan and registry tests beside the tool tests (`tests/scripts/release-check/checks-index.test.ts`, `tests/scripts/release-check/read-only.test.ts`). The drift test joins them.
- Follows: policy in the skill, facts in the tool. The new caveats go into `SKILL.md`, not into check logic.
- Follows: the `AGENTS.md` rule that a release-check change updates `SKILL.md`, `docs/releasing.md` and `file-tree.md`.
- Departure: the manifest, until now contributor documentation, gains a short section addressed to consumers' agents. This is justified by the user's decision to ship it. The section is additive and leaves the contributor content unchanged.

## Structural Improvements

| Structure | Observation | Decision | Reason |
|-----------|-------------|----------|--------|
| `package.json` `files` | The coarse `docs` entry ships every folder under `docs/` | Promoted to step 1 | Release blocker; the user decided what ships |
| `scripts/lib/release-check/context.js` `FORBIDDEN_PACK_PREFIXES` | A deny list cannot express exceptions or required files | Promoted to step 2 | Needed to forbid `docs/agents/` while allowing the manifest |
| `scripts/lib/release-check/pack.js` `comparePack()` | Third parameter is a bare array | Promoted to step 2 | It carries the policy object; one caller |
| `scripts/lib/release-check/context.js` `WIP_MARKER` | Two names for one constant | Promoted to step 3 | File already changed in step 2; only a test uses the alias |
| `scripts/lib/release-check/context.js` `TIMEOUTS` | S1 borrows `npmBuild` | Promoted to step 3 | One constant plus one call site in files already touched |
| `scripts/lib/release-check/context.js` `createScratch()` / `createContext()` | Whitespace-only `--scratch` and programmatic empty values accepted (the CLI rejects only an exactly-empty value). Scratch directories leak on a non-git repo, including parents created by the recursive `mkdirSync`. | Promoted to step 3 | Security and QA observations in a file already touched. `createScratch()` has a single caller, so its return shape can change. |
| `scripts/lib/release-check/context.js` `fetchBase()` | Raw error message may carry URL userinfo | Promoted to step 3 | Security observation in a file already touched |
| `scripts/lib/release-check/changes.js` `derive()` | R/C-status `src/` files silently skip `lineHits` and mirror tests | Promoted to step 5 (test and skill statement only) | Pinning the current behaviour is cheap. Changing it is a behaviour decision for a later plan. |
| `docs/agents/project-manifest/tech-stack.md` "Not published" bullet | Says the tooling is absent from `api-surface.md`, which now has a section | Promoted to step 7 | Removes the plan-versus-manifest disagreement the synthesis flagged |
| `scripts/lib/release-check/args.js` duplicate selection validation (also in `runReleaseCheck`) | Validation exists twice | Rejected | The drift test reads only `usageText()`. Merging the validation changes the exit-2 timing, which belongs with the deferred "validate mode before fetch" item. |
| `scripts/lib/exec.js` timeout kills only the direct child | No process-group kill | Rejected | `exec.js` is outside the blast radius. Cross-platform process-group handling (detached spawn, `taskkill /T`) needs its own plan and Windows verification. |
| `.github/workflows/ci.yml` triggers and matrix | Runs only on push and pull request; tests only Node 22 | Promoted to step 8 | The library is about to sit idle for three months while consumers move to Node 24 |
| `scripts/lib/git.js` `readWorkingTreeStatus` | Omits `--untracked-files=normal`; R5 duplicates `git status` | Rejected | Not touched by this plan; low value while R5 is correct |

## Detailed Steps

1. **Narrow the package contents.** In `package.json`, set `"files": ["dist", "docs/*.md", "docs/agents/project-manifest"]`. Verify with `npm pack --dry-run`: no path under `docs/agents/` other than `docs/agents/project-manifest/`, and all three user guides and all seven manifest files present.

2. **Introduce the pack policy (S4).**
   - In `scripts/lib/release-check/context.js`, replace `FORBIDDEN_PACK_PREFIXES` with an exported, deep-frozen `PACK_POLICY`:
     - `forbidden: ['src/', 'tests/', 'fixtures/', 'scripts/', 'docs/agents/']`
     - `allowed: ['docs/agents/project-manifest/']`
     - `required: ['docs/agents/project-manifest/README.md']`

     Document it with a JSDoc typedef `PackPolicy`, declared in `pack.js` and imported into `context.js` as a type.
   - In `scripts/lib/release-check/pack.js`, change `comparePack(paths, pkg, policy)`:
     - `forbidden` lists packed paths that start with a forbidden prefix and with no allowed prefix.
     - `missing` lists the required entry files plus every `policy.required` path absent from the pack, in that order and deduplicated.
     - `emptyFilesEntries` and `unexpectedTopLevel` are unchanged.
   - In `scripts/lib/release-check/checks/shared.js`, have S4 pass `PACK_POLICY`. The pass detail becomes "pack contains every required entry and no forbidden path (N files)", unchanged in wording. Add `policy` to the evidence, so a failing run shows which rule applied.
   - Grep `scripts/` and `tests/` for the remaining `FORBIDDEN_PACK_PREFIXES` references and update them all.
   - Migrate the existing S4 and `comparePack` tests, which break once the `required` rule lands. The grep above does not find them, because `pack.test.ts` uses its own local `FORBIDDEN` constant:
     - `fixtures/release-check/npm-pack-dry-run.json`: add `docs/agents/project-manifest/README.md` to `files` and raise `entryCount` to match, so the listing mirrors a good pack under the new policy. The fixture is read only by the S4 tests in `checks-shared.test.ts`. Their "passes on a good pack" and "turns unexpected top-level entries into notes" tests expect PASS, and "fails on a missing required entry" asserts exact `evidence.missing` equality. All three pass again once the fixture is fixed, with no assertion changes.
     - `tests/scripts/release-check/checks-shared.test.ts`: set `PKG.files` to the new `files` value (`['dist', 'docs/*.md', 'docs/agents/project-manifest']`). Have the "fails on a files entry with no packed path" test build its `files` as `[...PKG.files, 'extra']` instead of the hard-coded `['dist', 'docs', 'extra']`.
     - `tests/scripts/release-check/pack.test.ts`: replace the local `FORBIDDEN` array with a local policy object `POLICY` (`forbidden`, `allowed`, `required`), mirroring `PACK_POLICY` but declared in the test, in line with the pattern that pure helpers are tested without the repository constant. Pass `POLICY` in every `comparePack()` call, and drive `it.each` from `POLICY.forbidden`. Add `docs/agents/project-manifest/README.md` to `COMPLETE`, so "is clean for a complete pack" and the exact `missing` assertion of "flags a missing entry" hold. Set `pkg.files` to the new `files` value and update the "flags an empty files entry" expectation to the entries that become empty when no `docs/` path is packed (`['docs/*.md', 'docs/agents/project-manifest']`). Leave the glob test's own `globPkg` unchanged, and pass it a policy whose `required` list is empty, so the test still checks only glob matching and backslash normalisation.

3. **Harden the run context** (`scripts/lib/release-check/context.js`, `scripts/lib/release-check/checks/shared.js`):
   - Remove the `WIP_MARKER` re-export. Users import `WIP_MARKER_TEXT` from `changelog.js`. Move the value assertion in `context.test.ts` to `WIP_MARKER_TEXT`.
   - Add `TIMEOUTS.typecheck` (15 minutes, the current effective value) and use it in S1.
   - In `createScratch()`, reject a requested value that is empty after trimming. Throw a `HarnessError` naming `--scratch` (exit 2). Do this before resolving the path, which today turns an empty string into the cwd. `scripts/lib/release-check/args.js` stays unchanged: its L84–L88 loop already rejects an exactly-empty `--scratch` with a `UsageError` (also exit 2). `createScratch()` is the single place that also covers whitespace-only CLI values and direct `createContext({ scratch })` callers.
   - Change `createScratch()` to return `{ path, createdRoot }`, documented with a JSDoc typedef `ScratchDirectory` in `context.js`. `createContext()` is its only caller, and no test imports it.
     - `path` is the realpath of the scratch directory, as today.
     - On the requested-path branch, `createdRoot` is the value returned by `mkdirSync(resolved, { recursive: true })`. That is the first directory actually created, which covers newly created parents. It is `null` when Node returns `undefined` because everything already existed.
     - On the default branch, `createdRoot` is the `mkdtempSync` path.
   - In `createContext()`, wrap every step after `createScratch()` in `try`/`catch`. That covers `git.version()`, `detectMode()`, `revParse`, `detectNpm()` and `fetchBase()`. On a throw, when `createdRoot` is not `null`, call `rmSync(createdRoot, { recursive: true, force: true })` and rethrow the original error. A directory that existed before the run, or a parent of the requested path that existed before, is never removed, because it can never be `createdRoot`.
   - In `fetchBase()`, redact userinfo in any URL in the failure detail (`scheme://user:secret@host` → `scheme://***@host`) before storing it on `ctx.fetch`.

4. **Make the manifest discoverable to consumers.**
   - In `docs/agents/project-manifest/README.md`, add a short section "Reading this manifest from an installed package" stating:
     - the manifest ships at `node_modules/@mistralys/cli-menu/docs/agents/project-manifest/`
     - `src/` paths and the file tree describe the source repository (link its GitHub URL), while the installed package holds `dist/`
     - for using the library, `api-surface.md`, `data-flows.md` and `docs/configuration.md` are the relevant documents
     - the release-check tooling sections describe repository-internal tooling, not package API
   - In the root `README.md`, add a line to the documentation table (L117–L119 area) pointing agents to the shipped manifest path.

5. **Skill caveats and the rename pin.**
   - In `.claude/skills/release-check/SKILL.md`:
     - **S4:** replace "The list holds `dist/` and `docs/` …" with the policy: what `files` ships, which prefixes are forbidden, the manifest exception and the required manifest README.
     - **M2 and M3.docs:** state that `package.json` field changes are diffed against the tip of `origin/main`, not the merge base. When `main` changed `package.json` after the branch point, a reported field change may be main's, so check it against the branch's own commits before judging.
     - **M3.tests:** state that the mirror is the nested `src/x/y.ts` → `tests/x/y.test.ts` convention. A flat test file (e.g. `tests/changelog.test.ts` for `src/changelog/index.ts`) shows the mirror as missing, so look for the real test before calling a file uncovered. Also state that renamed or copied `src/` files are not listed in `M3.sigint` or `M3.tests`, and must be read from the diff by hand.
   - In `tests/scripts/release-check/changes.test.ts`, add a test pinning that an `R`-status `src/` file gets no `lineHits` entry and no `mirrorTests` entry.

6. **Add the skill drift test** (new file `tests/scripts/release-check/skill-drift.test.ts`). It reads `SKILL.md` through the existing skill path constant where it is exported, or the literal path otherwise. It asserts:
   - every tool-flag token in `SKILL.md` is a flag named in `usageText()`. The test reads the `usageText()` flags from the first token of each option line (the `--list` line mentions `--json` mid-line). In `SKILL.md` it scans inline code spans and fenced-block lines, and a `--flag` token outside any code span is checked too. A code span or fenced line whose first word is neither `--…` nor `node scripts/release-check.js` is a foreign command and is skipped: today that is `npm pack --dry-run` (L113), `npm audit --omit=dev --audit-level=high` (L120) and `git merge-tree --write-tree` (L163). The direction is skill → tool only: the skill names 7 of the 11 flags and defers to `--help` for the rest, so the reverse direction is covered by the `api-surface.md` assertion below, not by `SKILL.md`.
   - every `### {STEP}.` heading in `SKILL.md` names a `step` present in `CHECKS`, except `M5`, which the skill documents as having no check. Every `step` in `CHECKS` has such a heading.
   - every backticked dotted id in `SKILL.md` (pattern `` `[SRM]\d\.[a-z]+` ``) is an `id` in `CHECKS`
   - the exit codes named in the skill's "Exit codes" bullet equal the codes in the "Exit codes:" block of `usageText()`
   - the "Flags:" line of the release-check section in `docs/agents/project-manifest/api-surface.md` lists exactly the flags of `usageText()`

   Each failure message names the drifted token and the file.

7. **Update docs and the changelog.**
   - `docs/agents/project-manifest/tech-stack.md`:
     - In Distribution Format, add which files ship (`dist/`, the user guides and the project manifest) and that agent history, plans and research stay in the repository.
     - Reword the "Not published" bullet: the tooling is not package API, and `api-surface.md` describes it in its own repository-internal section.
   - `docs/agents/project-manifest/file-tree.md`:
     - Update the `context.js` contract: `PACK_POLICY`, `TIMEOUTS.typecheck` and no `WIP_MARKER`.
     - Update the "Scratch directory" bullet: `createScratch()` returns `{ path, createdRoot }` and rejects a blank `--scratch`. When context creation fails, `createContext()` removes `createdRoot` and nothing else. The directory is still kept after a run that succeeds.
     - Update the `pack.js` contract: `comparePack` takes the policy.
     - Add `tests/scripts/release-check/skill-drift.test.ts`.
   - `docs/agents/project-manifest/constraints.md`: add a known limitation that the manifest ships to consumers, so it must stay free of secrets and of anything that only makes sense inside the repository, without saying so.
   - `AGENTS.md`:
     - Add a Manifest Maintenance Rules row "Change what the package ships (`files`) → `PACK_POLICY` in `scripts/lib/release-check/context.js`, `SKILL.md` S4, `tech-stack.md` Distribution Format".
     - Add a sentence to the manifest section that the manifest ships with the package and is read by consumers' agents.
   - `docs/releasing.md`: state that the packed-contents check enforces the shipped-docs boundary, next to the existing packed-contents mention (L39).
   - `CHANGELOG.md` v1.2.0:
     - Change the summary sentence to say the user guides and the project manifest now ship inside the package, so agents in consuming projects can read how the menu works.
     - Replace "Docs: Bundled all documentation in the NPM package." with "Docs: Bundled the user guides and the project manifest in the NPM package."
     - Add "Release: The packed-contents check keeps agent plans, history and research out of the package."
     - Keep the house style. The entry stays finalized and the version stays 1.2.0.

8. **Extend CI coverage** (`.github/workflows/ci.yml`).
   - Change the matrix to `node: [22, 24]`. Keep it as a single-line flow sequence, because `tests/node-floor.test.ts` reads it with `/node:\s*\[([^\]]+)\]/` and requires the lowest entry to equal `MIN_NODE_MAJOR`.
   - Add a `schedule` trigger with a monthly cron (`0 6 1 * *`, 06:00 UTC on the 1st) and a `workflow_dispatch` trigger next to the existing `push` and `pull_request` triggers.
   - Leave the steps unchanged. The S4 step runs on every matrix entry, so the scheduled run also re-verifies the pack.
   - Document both in `docs/agents/project-manifest/tech-stack.md`: a CI line in the stats table or near the Node row, stating "tested on Node 22 (floor) and 24; monthly scheduled run". Note there that GitHub disables scheduled workflows in a public repository after 60 days without repository activity, and that scheduled runs are not counted as activity. Expect about two scheduled runs after the last push, and re-enable the workflow with one click in the Actions tab when GitHub reports that it is disabled.
   - In `AGENTS.md`, extend the "Change supported Node.js version" row: the matrix lists the floor plus the current LTS, and only its lowest entry must equal the floor.

9. **Manifest curation.** Dispatch the `manifest-curator` agent in update mode, scoped to:
   - the `scripts/` tooling tree and its invariants (the source plan's open Next Step 4)
   - this plan's packaging decision, recorded as a Standing Decision in `docs/agents/project-manifest/curation-log.md`: the manifest ships to consumers, and plans, history and research do not

   The curator owns `curation-log.md`; no other step edits it.

10. **Verify.** Run `npm run typecheck` and `npm test`. Run `node scripts/release-check.js --only S4 --no-fetch` and confirm S4 PASS. Run `node scripts/release-check.js --mode pre-merge --skip S0 --output <scratch outside the repo>` and confirm no `internal-error` result.

## Dependencies

- Step 2 depends on step 1 (S4 verification needs the narrowed `files`).
- Step 3 follows step 2 (both edit `context.js`; sequential to avoid conflicts).
- Step 5 depends on step 2 (the S4 skill text describes the policy).
- Step 6 depends on step 5 (the drift test asserts the edited skill). It also reads the existing `api-surface.md` release-check section, which no step changes.
- Step 7 depends on steps 2–6 (it documents their results).
- Step 8 is independent of steps 1–7 and can run at any point before step 10.
- Step 9 depends on steps 7 and 8.
- Step 10 depends on all previous steps.

## Required Components

- `package.json` (modified)
- `scripts/lib/release-check/context.js` (modified)
- `scripts/lib/release-check/pack.js` (modified)
- `scripts/lib/release-check/checks/shared.js` (modified)
- `.claude/skills/release-check/SKILL.md` (modified)
- `tests/scripts/release-check/pack.test.ts`, `context.test.ts`, `checks-shared.test.ts`, `changes.test.ts`, `cli.test.ts` (modified)
- `tests/scripts/release-check/skill-drift.test.ts` (**new**)
- `fixtures/release-check/npm-pack-dry-run.json` (modified: gains `docs/agents/project-manifest/README.md`, without which every passing S4 test fails under the `required` rule)
- `docs/agents/project-manifest/README.md`, `tech-stack.md`, `file-tree.md`, `constraints.md`, `curation-log.md` (via the Manifest Curator) (modified)
- `README.md`, `AGENTS.md`, `docs/releasing.md`, `CHANGELOG.md` (modified)
- `.github/workflows/ci.yml` (modified)

## Assumptions

- The source plan's uncommitted work is committed before the run (Human Actions, row 1), so this rework's diff stands alone.
- The `api-surface.md` release-check section from the source plan stays. It is accurate, and the user chose to keep it (Ledger Doctor, Option A).
- `npm pack` treats `docs/*.md` as non-recursive, so only the three top-level guides match.
- No published version contains `docs/agents/`, so narrowing `files` is not a breaking change for consumers.

## Constraints

- The tool stays Node built-ins only, with no dependency on `dist/`. `exec.js` stays the only `child_process` importer, and git is reached only through `GitClient`.
- Zero production dependencies; the `package.json` `version` stays `1.1.0` (bumped by `npm version` on `main`).
- `curation-log.md` is written only by the Manifest Curator.
- The tool reports facts only; no readiness verdict moves into it.

## Out of Scope

- Process-group kill on timeout, `wx` log-file opening and symlink guards in `scripts/lib/exec.js`. These need cross-platform handling and Windows verification, outside this plan's files.
- Changing how renamed or copied `src/` files are handled in `changes.js`. This plan only pins and documents the current behaviour; changing it is a behaviour decision.
- `--verbose` child-output streaming and TTY progress. They need a progress hook through `exec` and the runner, a design change.
- Type-checking `scripts/cli.js` and a no-repo mode for `runCli()`. Both need JSDoc for the dynamic `dist/` imports and a CLI refactor outside this plan's files.
- Tagging and publishing v1.2.0. A release is the maintainer's step (Human Actions).

## Human Actions

| # | Action | When | Why an agent cannot do it |
|---|--------|------|---------------------------|
| 1 | Review and commit the uncommitted work of `release-check-tooling` (13 modified files plus `scripts/lib/`, `scripts/release-check.js`, `scripts/tsconfig.json`, `tests/scripts/`, `fixtures/release-check/`, `docs/agents/plans/`) | Before the run | Git writes belong to the user |
| 2 | Review and commit this run's changes, push the branch, and watch the first CI run: the Windows "Verify packed contents" step and the new Node 24 jobs | After the run | Git writes and pushing belong to the user; CI runs only after a push |
| 3 | Merge into `main`, run the `release-check` skill there, then `npm version 1.2.0` and `npm publish` per `docs/releasing.md` | After the run | Releases, tags and publishing belong to the maintainer |

## Acceptance Criteria

- AC-01: `npm pack --dry-run` lists `dist/` output, the three `docs/*.md` guides and all seven files of `docs/agents/project-manifest/`, and no other path under `docs/agents/`.
- AC-02: S4 fails when the pack contains a path under `docs/agents/` outside `docs/agents/project-manifest/`, and names that path.
- AC-03: S4 fails when `docs/agents/project-manifest/README.md` is absent from the pack, and reports it as missing.
- AC-04: S4 still fails for `src/`, `tests/`, `fixtures/` and `scripts/` paths, and passes on the repository after step 1.
- AC-05: `FORBIDDEN_PACK_PREFIXES` and `WIP_MARKER` no longer exist in `scripts/` or `tests/`. `PACK_POLICY` is deep-frozen.
- AC-06: S1 uses `TIMEOUTS.typecheck`.
- AC-07: An empty or whitespace-only `--scratch` exits 2 with a message naming the flag. `createScratch()` throws `HarnessError` for a blank requested value, so direct `createContext()` callers are rejected too. `scripts/lib/release-check/args.js` is unchanged.
- AC-08: A run against a non-git `--repo` exits 2 and leaves behind no directory the tool created: not the `mkdtemp` default, not a new requested directory, and not a parent the recursive `mkdirSync` created for it. A pre-existing `--scratch` directory, and a pre-existing parent of a new one, are never removed.
- AC-09: A failed fetch whose message contains `scheme://user:secret@host` records `scheme://***@host` in `fetch.detail`.
- AC-10: `SKILL.md` states the S4 policy, the base-tip caveat (M2 and M3.docs), the flat-layout mirror caveat (M3.tests) and the R/C-status gap.
- AC-11: A test pins that an `R`-status `src/` file gets no `lineHits` and no `mirrorTests` entry.
- AC-12: `skill-drift.test.ts` passes against the current `SKILL.md`, whose `npm` and `git` code spans carry foreign flags, and fails with a message naming the token when a tool flag, step heading, dotted check id or exit code drifts between `SKILL.md` or `api-surface.md` and the tool. Foreign flags in code spans that start with another command are ignored.
- AC-13: The manifest `README.md` has a section for agents reading it from an installed package, and the root `README.md` points to the shipped manifest.
- AC-14: `tech-stack.md`, `file-tree.md`, `constraints.md`, `AGENTS.md`, `docs/releasing.md` and the v1.2.0 entry of `CHANGELOG.md` reflect the shipped-docs boundary and the changed contracts. `tech-stack.md` no longer contradicts `api-surface.md`.
- AC-15: `curation-log.md` carries a Manifest Curator entry recording the packaging Standing Decision and the `scripts/` refresh.
- AC-16: `npm run typecheck` is clean, `npm test` passes, and `node scripts/release-check.js --mode pre-merge --skip S0` produces no `internal-error` result.
- AC-17: `ci.yml` runs on Node 22 and 24 on both operating systems, and triggers on push to `main`, pull requests, a monthly schedule and manual dispatch. `tests/node-floor.test.ts` passes unchanged. The schedule is expected to deliver about two runs after the last push, not coverage of the whole pause.
- AC-18: `tech-stack.md` and `AGENTS.md` document the matrix (floor plus current LTS) and the monthly schedule. `tech-stack.md` also documents GitHub's 60-day auto-disable, states that about two scheduled runs are expected after the last push, and describes the one-click re-enable. No document claims that the schedule covers the whole idle period.

## Testing Strategy

Unit tests cover the pure pack policy in `pack.test.ts` and the S4 wiring with faked `npm pack` output in `checks-shared.test.ts`. Context hardening is tested in `context.test.ts`, using temp directories and a fake `exec`, and the rename behaviour in `changes.test.ts` with the existing temp-git-repo helper. The drift test is a static scan over two documents. The existing S4 and `comparePack` tests, and their shared fixture, are migrated to the policy in step 2 rather than left to fail. End-to-end confirmation is a real `npm pack --dry-run` and a pre-merge run of the tool (step 10).

## Test Plan

- `tests/scripts/release-check/pack.test.ts` and `tests/scripts/release-check/checks-shared.test.ts` — existing tests migrated in step 2. Every existing `comparePack` case takes the local `POLICY`, `COMPLETE` and the S4 fixture hold the manifest README, and both `files` values match the new `package.json`. The existing S4 cases "passes on a good pack", "fails on a missing required entry" (exact `evidence.missing`), the four forbidden-path cases, "fails on a files entry with no packed path" and "turns unexpected top-level entries into notes" stay green with their current assertions. The `comparePack` cases "is clean for a complete pack", "flags a missing entry", the `it.each` forbidden cases and the glob case also stay green. "flags an empty files entry" expects the new entries. Covers AC-04.
- `tests/scripts/release-check/pack.test.ts` — new `comparePack` cases with a policy:
  - flags `docs/agents/plans/x.md`
  - allows `docs/agents/project-manifest/api-surface.md`
  - reports an absent `required` path under `missing`, after the entry files and deduplicated
  - keeps flagging `src/` paths

  Covers AC-02, AC-03, AC-04.
- `tests/scripts/release-check/checks-shared.test.ts` (`S4 packed contents`):
  - S4 FAIL naming a `docs/agents/research/` path
  - S4 FAIL when the manifest README is missing
  - S4 PASS for a listing that holds the manifest and the guides
  - the evidence carries `policy`

  Covers AC-02, AC-03, AC-04.
- `tests/scripts/release-check/context.test.ts` covers AC-05 to AC-09:
  - `PACK_POLICY` value and deep freeze (assignment to a nested list throws or has no effect)
  - `TIMEOUTS.typecheck` value
  - `createContext({ scratch: '' })` and `createContext({ scratch: '   ' })` throw `HarnessError` naming `--scratch`, and create no directory
  - non-git `repo` with the default scratch: the `mkdtemp` directory is removed
  - non-git `repo` with a requested path whose parent does not exist (e.g. `<tmp>/a/b`): both `a` and `b` are removed, and `<tmp>` survives
  - non-git `repo` with a pre-existing requested directory: it survives with its contents
  - a successful `createContext()` keeps the scratch directory
  - fetch failure detail is redacted
- `tests/scripts/release-check/checks-shared.test.ts` — S1 passes `TIMEOUTS.typecheck` to the npm step. Covers AC-06.
- `tests/scripts/release-check/cli.test.ts` — `--scratch ""` (rejected by the existing `args.js` check) and `--scratch "   "` (rejected by `createScratch()`) both exit 2 with a message naming `--scratch`. Covers AC-07.
- `tests/scripts/release-check/changes.test.ts` — renamed `src/` file absent from `lineHits` and `mirrorTests`. Covers AC-11.
- `tests/scripts/release-check/skill-drift.test.ts` (**new**) — the five assertions of step 6, each with a negative case built from an altered in-memory copy of the document text, so the failure message is proven to name the token. For the flag assertion, the cases are:
  - the real `SKILL.md` passes although it contains `--dry-run`, `--omit`, `--audit-level` and `--write-tree` in `npm` and `git` spans
  - an unknown flag in a bare span (`` `--bogus` ``) fails and names `--bogus`
  - an unknown flag in a `node scripts/release-check.js --bogus` span fails and names `--bogus`
  - an unknown flag in a `npm pack --bogus` span is ignored

  Covers AC-10 (S4 policy text present) and AC-12.
- Existing static scans (`read-only.test.ts`, the policy-list scan) stay green. Covers AC-16.
- `tests/node-floor.test.ts` (unchanged) passes against the `[22, 24]` matrix, proving the lowest entry still equals the floor. Covers AC-17.
- Manual verification of the `ci.yml` diff: four triggers, matrix `[22, 24]`, steps unchanged. The first push runs four jobs (Human Actions, row 2). Covers AC-17.
- Review of the `tech-stack.md` and `AGENTS.md` diffs against AC-18.
- Manual verification in step 10:
  - `npm pack --dry-run` file list (AC-01)
  - `npm run typecheck` and `npm test` (AC-16)
  - `--only S4 --no-fetch` PASS (AC-04)
  - the pre-merge run (AC-16)
  - review of the doc diffs against AC-13, AC-14 and AC-15

## Documentation Updates

- `.claude/skills/release-check/SKILL.md` — S4 policy; M2, M3.docs and M3.tests caveats (step 5).
- `docs/agents/project-manifest/README.md` — consumer-reader section (step 4).
- `README.md` — pointer to the shipped manifest (step 4).
- `docs/agents/project-manifest/tech-stack.md` — what ships; reworded "Not published" bullet (step 7).
- `docs/agents/project-manifest/file-tree.md` — `context.js` contract (including the `createScratch()` return shape and failure cleanup in the "Scratch directory" bullet), `pack.js` contract; new test file (step 7).
- `docs/agents/project-manifest/constraints.md` — the manifest ships to consumers (step 7).
- `AGENTS.md` — maintenance row for package contents; manifest-ships sentence (step 7).
- `docs/releasing.md` — packed-contents check enforces the docs boundary (step 7).
- `CHANGELOG.md` — v1.2.0 summary and change lines (step 7).
- `docs/agents/project-manifest/tech-stack.md` — CI matrix, monthly schedule, 60-day auto-disable note (step 8).
- `AGENTS.md` — Node-version row: matrix holds the floor plus the current LTS (step 8).
- `docs/agents/project-manifest/curation-log.md` — Standing Decision and refresh entry, by the Manifest Curator (step 9).

## Deferred Items

| # | Deferred Item | Origin | Reason Deferred | Notes |
|---|---------------|--------|-----------------|-------|
| 1 | Process-group kill on timeout (detached spawn on POSIX, `taskkill /T` on Windows); open log files with `wx` and guard against symlinks; create `logDir` with `fs.mkdtemp` in production callers | Synthesis WP-002 | `exec.js` is outside this plan's files; needs Windows verification | Reconsider if a timed-out check is ever seen leaving processes behind |
| 2 | Tests for S5 non-zero exit with zero high counts and S0 warn-note truncation | Synthesis WP-007 | Coverage gap on correct behaviour | Bundle with the next change to S0 or S5 |
| 3 | `GitClient.readWorkingTreeStatus` with `--untracked-files=normal` so R5 stops duplicating `git status`; type `CheckDescriptor.run` `ctx` as `RunContext`; R4 timeout; R4 unclassified-failure and R5 over-10-entries tests | Synthesis WP-008 | Outside this plan's files; R5 is correct today | |
| 4 | Simplify `M2.version` `describe()` and add an "absent" fallback | Synthesis WP-009 | Cosmetic | |
| 5 | Tests for `M3.sigint` zero-hit REVIEW and `M3.exit` nested directories; a less noisy `M3.sigint` | Synthesis WP-010 | Coverage gap on correct behaviour | |
| 6 | `--verbose` child-output streaming and TTY progress; `--list` with `--output` guard; clean up `outsideDir()` temp dirs in `cli.test.ts`; run exit-2 mode validation before fetch (and merge the duplicate selection validation); Node < 22 and CLI exit 0/1 tests | Synthesis WP-011 | Progress needs a hook design; the rest is low value | Pair the validation order with the duplicate-validation merge |
| 7 | Add `scripts/cli.js` to the scripts type-check; a no-repo mode for `runCli()` to remove the `cli.test.ts` allowlist exception; menu behaviour tests for missing `dist/` and git failure | Synthesis WP-013 | Needs JSDoc for dynamic `dist/` imports and a CLI refactor | |
| 8 | Change the R/C-status handling in `changes.js` so renamed `src/` files get SIGINT hits and mirror tests | Synthesis WP-006 (Reviewer) | This plan pins and documents the current behaviour only | Reconsider when a rename slips through a pre-merge check |
| 9 | Workflow step-order test for `ci.yml` | Synthesis WP-012 | Low value; the first CI run verifies Windows S4 (Human Actions, row 2) | |
| 10 | Raise the Node floor beyond 22 | Triage (Node 22 end of life 2027-04-30) | Breaking for Node 22 consumers and needs a major version; step 8 already tests Node 24 | Plan it on the next touch after 2027-03; the `AGENTS.md` Node-floor row lists every location |

## Risks & Mitigations

| Risk | Mitigation |
|------|------------|
| **`docs/*.md` glob behaves differently on Windows npm** | The CI Windows job runs S4 against the real pack (Human Actions, row 2), and the `required` rule catches a dropped manifest |
| **Drift test is brittle against harmless prose edits** | It extracts only tokens (tool `--flags`, `### {STEP}.` headings, backticked dotted ids, the exit-code bullet), never full sentences. Flags of other commands are skipped by the code-span rule of step 6, so a new `npm` or `git` example in the skill does not break the test. |
| **The foreign-command rule hides a real tool flag** | A tool flag would have to sit in a span starting with `npm` or `git` to be skipped. The skill writes tool invocations as `node scripts/release-check.js …` or a bare `--flag` span, and a negative case pins that an unknown flag in such a span fails. |
| **The shipped manifest misleads consumers with repository-only paths** | The consumer-reader section explains that `src/` paths describe the repository and names the documents relevant to library use |
| **Scratch cleanup removes a user directory, or leaves stray parents** | Cleanup removes only `createdRoot`: the `mkdtemp` path, or the first directory the recursive `mkdirSync` reported as created. It is `null` when everything existed. Tests assert that a pre-existing directory and a pre-existing parent survive, and that new parents are removed. |
| **GitHub disables the scheduled workflow after 60 days without repository activity, before the three-month pause ends** | The plan does not promise more. The Rationale, AC-17 and AC-18 state "about two monthly runs after the last push". The docs do not count scheduled runs as activity, so the plan assumes they do not reset the counter. `tech-stack.md` documents the auto-disable and the one-click re-enable, and GitHub emails the maintainer when it disables the workflow. A keep-alive commit bot was rejected as noise in the history. |
| **A Node 24 failure blocks a pull request although the floor is 22** | `fail-fast: false` already isolates jobs. A Node 24 failure is a real consumer-facing defect, so failing is intended. |
| **Changelog edit leaves the finalized entry in an inconsistent state** | Step 7 keeps the summary paragraph and heading. M2 judges a finalized entry as PASS (noted), and the release check on `main` re-verifies it. |

## Recommended Workflow
- **Workflow:** standalone
- **Rationale:** About eight focused changes in one repository, all within the release-check tooling and its documentation and following established patterns, so a single developer session with self-review suffices.
