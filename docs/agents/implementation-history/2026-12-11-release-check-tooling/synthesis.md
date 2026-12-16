# Synthesis: Release Check Tooling

**Plan:** 2026-12-11-release-check-tooling
**Work packages:** 14 of 14 COMPLETE (all stages PASS on all WPs)

### Outcome Summary

The mechanical steps of the release-check skill were moved into one deterministic, cross-platform Node program (`scripts/release-check.js`, built-ins only, no dependency on the built library) that reports structured results as a human table or JSON, with exit codes 0, 1, 2 and 3. The npm script, developer menu, CI packed-contents check and the rewritten skill now all use this single implementation, while the skill keeps all judgement and the final verdict. All 14 work packages passed every stage; the final suite is 659 tests green with a clean type check, and one documentation acceptance criterion was amended by the Project Manager to match an existing api-surface.md section.

### Metrics

- **Work packages:** 14 complete; `pipeline_health` shows 14 of 14 with all stages PASS, 0 missing stages.
- **Final test run (WP-013 QA, WP-014 QA):** 31 test files, 659 tests passed, 0 failed. `npm run typecheck` (root plus `scripts/tsconfig.json` with `checkJs`) clean.
- **Test growth across the plan:** 375 (WP-001) to 455 (WP-004) to 531 (WP-006) to 592 (WP-008) to 611 (WP-010) to 634 (WP-011) to 659 (WP-013).
- **Security audits:** 6 WPs audited (WP-002, 004, 005, 007, 008, 011), 0 Critical/High/Medium findings; only Low/Info observations. `npm audit` reported 0 vulnerabilities; zero production dependencies preserved.
- **Rework:** one cycle, on WP-002 (code review FAIL with 2 blocking defects in `run()`; fixed, then QA, security and review re-passed). No other WP needed rework.
- **Coverage percentage:** not recorded in the ledger.
- **Exit gate (WP-013):** baseline worktree at merge-base `ac0c886` and the branch both green, so no new failures since baseline. `--mode pre-merge --skip S0` produced 17 results with no `internal-error`.

**Failures and blockers (aggregated):**

- WP-002 code review FAIL (resolved): `run()` hung forever in log mode when `logDir` did not exist, and the timeout did not bound the wait when a grandchild held the stdio pipes. Fixed with an up-front `TypeError`, close promises attached at stream creation, and a 1s grace period then pipe destruction. Regression tests added.
- WP-014 AC8 was unmet at the end of the pipeline (api-surface.md carried an uncommitted release-check section while the AC required it unchanged). Resolved by PM decision (see Strategic Recommendations).
- No open blockers or security concerns remain.

### Strategic Recommendations

- **Single implementation behind every entry point.** Menu, npm script, CI and skill all call the same tool, with `exec` injected and required. This removed three hand-maintained dist entry lists and the exit-code-lost-in-pipe class of bugs. Keep any future release check in `scripts/lib/release-check/checks/` and pin it with the registry test (`checks-index.test.ts`).
- **Facts in code, policy in the skill.** `collectChanges()` is one memoised fact set; interactive-module, public-surface and manifest-document lists deliberately stay in the skill. A static scan enforces this. Resist adding such lists to the tool.
- **Safety by construction.** `exec.js` is the only `child_process` importer, git is reached only through an allowlisted read-only `GitClient`, there is no `shell: true`, and `--output` and `--scratch` are confined outside the repository. Static-scan tests guard these invariants.
- **Statuses enforced centrally.** The runner converts a mechanical REVIEW or an evidence FAIL into NOT_RUN `internal-error`, so a tool bug cannot look like a defect in the code under check. Exit code 3 keeps an unreachable registry from reading as a pass.
- **PM decision on WP-014 AC8 (Ledger Doctor, user-confirmed Option A).** Plan deviation: plan.md says api-surface.md is unchanged, but WP-011 documentation had already added an 18-line "Release-check tooling (repository-internal, not exported)" section, which remains uncommitted. AC8 was amended to allow it, and a PM-override documentation pipeline recorded it as met. The plan text and the manifest now disagree; the next plan should reflect the actual state.

### Code Insights

**Developer**
- WP-002: `exec.js` timeout kills only the direct child, no process-group kill; a grandchild may outlive a timed-out call (documented decision).
- WP-003: existing `fixtures/changelogs/crlf.md` has LF endings only; CRLF is tested by converting fixtures in the test.
- WP-005: `WIP_MARKER` in `context.js` re-exports `WIP_MARKER_TEXT` from `changelog.js` (two names, one constant); the git version lives on `ctx.gitVersion`, not `ctx.git.version`.
- WP-006: `packageJsonChanges` reads `package.json` at the base ref tip, not the merge base; flat-layout tests report mirror `exists:false` so the skill must judge.
- WP-007: S1 shares `TIMEOUTS.npmBuild` since no typecheck timeout exists; S5 fails on non-zero exit even with zero high counts.
- WP-008: `GitClient.readWorkingTreeStatus` omits `--untracked-files=normal` (R5 runs its own status); `CheckDescriptor.run` types `ctx` as `any`.
- WP-009: `M2.version` `describe()` has a dense nested ternary and prints "null" for an absent field.
- WP-011: `--verbose` does not stream child output and there is no progress output; `outsideDir()` temp directories in `cli.test.ts` are never removed; mode-vs-selection validation runs after the fetch.
- WP-013: `cli.js` is not in `scripts/tsconfig.json` `include` and is not type-checked; `cli.test.ts` is allowlisted in the runCli()-only scan because `runCli()` has no no-repo mode.

**QA**
- WP-002: timeout/grandchild edge case (closed by rework); no process-group kill remains as a low follow-up.
- WP-003: a leading `## [Unreleased]` heading is skipped by `parseTopEntry`; leading-zero semver accepted. Behaviour not pinned by a test.
- WP-005: scratch directory leaks when `--repo` is not a git repository; empty `--scratch` resolves to cwd.
- WP-007, WP-008, WP-010: coverage gaps for S5 non-zero exit with zero high counts, S0 warn-note truncation, R4 unclassified failure, R5 more than 10 entries, `M3.sigint` zero-hit REVIEW, and `M3.exit` nested directories.
- WP-011: `--list` silently ignores `--output`.
- WP-014: no test guards SKILL.md against drift from the tool's flags, ids and exit codes.

**Security Auditor**
- WP-002 and WP-004: Low observations on symlink-following when opening log files, grandchild outliving a timed-out call, Windows cwd lookup of bare `npm`, and repo-config program execution against untrusted checkouts.
- WP-005: redact URL userinfo in `fetch.detail`; reject empty `--scratch`.
- WP-011: Low/Info on `--output` overwrite scope, `--repo` trust, and terminal control characters in the human report.

**Reviewer**
- WP-006: `package.json` base-ref-tip caveat should be stated in the skill; R/C-status `src` files skip `lineHits` and mirror tests (pin with a test).
- WP-007: document that release-check runs repository scripts and suits trusted checkouts only (done in `docs/releasing.md`).
- WP-010: one Fix-Forward applied (stale module header comment in `pre-merge.js`).
- WP-011: duplicate selection validation in `args.js` and `runReleaseCheck`.

**Documentation**
- WP-002: `constraints.md` and `tech-stack.md` described `child_process` as library-only (addressed in WP-014).
- WP-004 and WP-005: `api-surface.md` has no pointer to internal tooling contracts, which live in `file-tree.md`.
- WP-013: manifest could note that `scripts/cli.js` is outside the scripts type-check.

### Deferred & Follow-Up Items

All items below are **deferred** (intentionally postponed, low priority unless noted) unless marked otherwise.

| Source | Agent | Item | Priority / rationale |
|---|---|---|---|
| WP-002 | QA, Reviewer, Security | Process-group kill (detached spawn on POSIX, `taskkill /T` on Windows) on timeout; open log files with flag `wx` and guard against symlinks; create `logDir` via `fs.mkdtemp` in production callers | Low; a documented decision, grandchildren may outlive a timed-out call |
| WP-005 | QA, Security | Fix scratch leak on non-git repo; reject empty `--scratch`; redact URL userinfo in `fetch.detail`; consolidate `WIP_MARKER` / `WIP_MARKER_TEXT` | Low |
| WP-007 | Reviewer | Dedicated typecheck timeout for S1; add tests for S5 non-zero exit with zero high counts and S0 warn-note truncation | Low |
| WP-008 | Developer, Reviewer | Make `GitClient.readWorkingTreeStatus` pass `--untracked-files=normal` so R5 stops duplicating `git status`; type `CheckDescriptor.run` `ctx` as `RunContext`; give R4 its own timeout; add R4 unclassified-failure and R5 over-10-entries tests | Low |
| WP-009 | Developer, Reviewer | Simplify `M2.version` `describe()` and add an "absent" fallback | Low, cosmetic |
| WP-010 | QA | Test `M3.sigint` zero-hit REVIEW and `M3.exit` nested directories; consider less noisy `M3.sigint` | Low |
| WP-011 | Developer, QA | `--verbose` child-output streaming and TTY progress (needs an exec/runner progress hook); `--list` with `--output` guard; clean up `outsideDir()` temp dirs; run exit-2 mode validation before fetch; Node < 22 and CLI exit 0/1 CLI tests | Low |
| WP-013 | Developer, QA, Reviewer | Add `scripts/cli.js` to the scripts type-check (needs JSDoc for `dist/` dynamic imports); give `runCli()` a no-repo mode to remove the `cli.test.ts` allowlist exception; execute menu behaviour tests for missing `dist/` and git failure | Low |
| WP-014 | QA, Reviewer | Drift test asserting SKILL.md flags, ids and exit codes against the tool's `--help` / `--list` | Low to Medium; documentation and tool can silently diverge |
| WP-012 | QA, Reviewer | Windows execution of S4 is verifiable only once CI runs; no workflow step-order test | Low; watch the first CI run |
| WP-006 | Reviewer | Skill should state the `packageJsonChanges` base-tip caveat and that flat-layout tests need judgement | Medium; the WP-014 rewrite may not have captured it, verify |
| Project | PM | Reconcile plan.md ("api-surface.md: no change") with the uncommitted api-surface.md release-check section | Medium; the section is uncommitted and needs committing or removal by the user |
| Project | Release Engineer | Two `Release:` lines appended to finalized, untagged v1.2.0; no version bump, no tag or publish run | **Out-of-scope** for this plan: tagging and publishing stay with the maintainer |
| WP-002 | Documentation | `curation-log.md` is owned by the Manifest Curator and was not edited | **Out-of-scope**: needs a Manifest Curator run |

### Next Steps

1. **Commit hygiene (user):** the working tree carries uncommitted changes across the plan, including `docs/agents/project-manifest/api-surface.md`. Review and commit them before the release.
2. **Run the release-check skill** on the branch (the tool is now the evidence source) and handle tagging and publishing per the skill. CHANGELOG v1.2.0 already carries the Release lines.
3. **Watch the first CI run** for the Windows execution of the new "Verify packed contents" step (`--only S4 --no-fetch`).
4. **Manifest Curator run** to refresh `curation-log.md` for the new `scripts/` tree and tooling invariants.
5. **Seed the next plan** from the deferred table: priority candidates are the SKILL.md drift test, the process-group kill on timeout, type-checking `scripts/cli.js`, and the `readWorkingTreeStatus` untracked-files fix.
