# Synthesis: Release Check Tooling - Rework 1

### Outcome Summary

The package now ships only dist, the user guides and the project manifest, with a deep-frozen PACK_POLICY (forbidden, allowed, required) enforced by the packed-contents check S4, which closes the v1.2.0 release blocker that would have published agent plans, history and research. The release-check run context was hardened (blank --scratch rejected, exact cleanup of tool-created directories, URL userinfo redaction, dedicated typecheck timeout), the skill gained its caveats plus a drift test against the tool, the manifest became consumer-readable, and CI gained Node 24 and a monthly schedule. All 8 work packages completed; the packaging Standing Decision row in curation-log.md remains pending a direct user statement to the manifest curator.

### Metrics

- Work packages: 8 of 8 COMPLETE; all active pipeline stages PASS (WP-008 needed 3 documentation rework passes, see below).
- Tests: full suite 697 passed, 0 failed (32 files); release-check suite 287 passed; skill-drift.test.ts 21/21. Typecheck clean.
- Packed contents: `npm pack --dry-run` lists 27 files (14 dist, 3 docs guides, 7 manifest files, nothing else under docs/agents/). S4 PASS.
- Exit gate (WP-007 QA): pre-merge run with --skip S0 gave 12 PASS, 0 FAIL, 1 NOT RUN, 4 REVIEW, no internal-error. No failures against baseline.
- Code review: 0 blocking issues in every WP. Security audit (WP-002): 0 issues, 14 areas swept.
- Coverage percentage: not recorded in the ledger.

#### Failures and blockers

- WP-008 documentation pipeline FAILed three times (16:02, 16:04, 16:14) because AC1 required a Manifest Curator Standing Decision, which the curator records only on a direct user message; a headless run cannot supply that, and the curator rejected both plan.md evidence and a relayed "Confirmed." The Ledger Doctor reworded AC1 (rework count 2 of budget, no reset), and the fourth pass PASSed. No blocker remains for the ledger; the Standing Decision row is a follow-up (see Deferred).

### Strategic Recommendations

- Pure check functions (doc text in, error strings naming token and file out) reused on real and altered in-memory documents make a reusable drift-guard pattern (WP-004, Reviewer gold nugget). Apply to other doc-versus-tool contracts.
- Allow-list policy objects beat deny lists: PACK_POLICY (forbidden prefix, allowed exception, required path) means a new folder under docs/agents/ cannot ship unnoticed. `files` and S4 guard different mistakes and both are kept.
- Acceptance criteria must not depend on a human ruling that a headless run cannot obtain. WP-008 lost three pipeline passes to this; plans should split such steps into a post-run interactive action from the start.
- A relayed user confirmation is not a user message for persona-gated records. Route such decisions to the owning agent in an interactive session.
- Cleanup scoped by the return value of recursive `mkdirSync` (first directory actually created) removes exactly what the tool made and nothing the user owned.

### Code Insights

**Developer**
- WP-001: PACK_POLICY deep-frozen; comparePack dedupes `policy.required` against entry files, entry files first.
- WP-002: createContext() delegates post-scratch steps to private buildContext() so one try/catch removes only createdRoot; redaction applies to the fetch error message only.
- WP-004: SKILL_FILE kept as a local literal because the constant in checks/pre-merge.js is not exported; the api-surface Flags line is cut at the first ". ", so a reformatted line needs a parser adjustment.
- WP-007: package.json and the changelog heading had been changed in the working tree contrary to the plan and were restored to 1.1.0 and the finalized heading. The exit gate ran without a worktree baseline because nothing failed.

**QA**
- WP-001: no test covers the sibling-prefix case (`docs/agents/project-manifest-evil/`); behaviour is correct.
- WP-002: redactUserinfo stops at the first '@', so `https://user:p@ss@host` leaks the tail after redaction. Also noted by Security and Reviewer.
- WP-003: the R-status pin test does not cover C (copy) status, which SKILL.md also claims.
- WP-004: fenced-block scanning only inspects lines starting with `--` or the tool command; wrapped continuation lines are not scanned.
- WP-006: node-floor test checks only the matrix minimum; nothing asserts the schedule or workflow_dispatch triggers remain.
- WP-007: `--output` takes a file path, not a directory (EISDIR); now documented in docs/releasing.md.

**Security Auditor**
- WP-002: no verdict-affecting findings. Two Low observations: userinfo redaction tail leak on unencoded '@' or '/', and redaction applied only to the fetch detail.

**Reviewer**
- WP-004: parsers are coupled to doc formatting (Flags line split, "- **Exit codes.**" prefix, duplicated SKILL_FILE literal); all fail loudly.
- WP-007: documentation-forward items (releasing.md --output, changelog rewrap) were resolved by Documentation and Release Engineering.

**Release Engineer**
- WP-001 set v1.2.0 WIP marker and 1.2.0 versions; WP-007 restored package.json and package-lock.json to 1.1.0 and kept the v1.2.0 entry finalized, untagged. Tagging and publishing are left to the user.

**Documentation**
- WP-001, WP-002: historical plan docs still mention FORBIDDEN_PACK_PREFIXES, WP_MARKER and the shared npmBuild timeout; left as point-in-time records.
- WP-004: AGENTS.md "Add/change a release-check check" row does not mention that skill-drift.test.ts fails on SKILL.md drift; consider adding api-surface.md (Flags line).
- WP-008: AGENTS.md manifest table omits curation-log.md and still calls api-surface.md "signatures only"; file-tree.md per-module contract sections for scripts/ are a restructure candidate; constraints.md has no binding rule on what the package ships.

### Deferred & Follow-Up Items

| Item | Source | Agent | Type | Priority / rationale |
|---|---|---|---|---|
| Add the packaging Standing Decisions row to curation-log.md and revise the 2026-12-15 Notes bullet that says the decision awaits confirmation. The user states the decision directly to the manifest-curator in an interactive session. | Project, WP-008 | Project Manager / Documentation | Deferred | Medium. Recorded in the ledger as a project decision comment; enforced in code already. |
| plan.md step 9 and AC-15 still say "Standing Decision"; ledger AC is authoritative, plan.md not edited. | Project | Project Manager | Deferred | Low. |
| Fix redactUserinfo to match up to the last '@' before the next '/', add a test; consider redacting elsewhere than fetch detail. | WP-002 | QA, Security Auditor, Reviewer | Deferred | Low. Invalid URL per RFC 3986 but seen in the wild. |
| Add sibling-prefix regression test for comparePack (`docs/agents/project-manifest-evil/`). | WP-001 | QA, Reviewer | Deferred | Low. |
| Add a C (copy) status case to the changes.test.ts pin. | WP-003 | QA, Reviewer | Deferred | Low. |
| Behaviour change for renamed or copied `src/` files in changes.js (only pinned and documented here). | WP-003 | Planner | Deferred | Behaviour decision for a later plan. |
| AGENTS.md: add curation-log.md to the manifest table, fix the api-surface.md description, and extend the release-check maintenance row for skill-drift.test.ts. | WP-004, WP-008 | Documentation | Deferred | Medium (doc-gap); owner is the AGENTS.md curator. |
| Restructure file-tree.md scripts/ contract sections in a full curator pass. | WP-008 | Documentation | Deferred | Low. |
| Consider a binding constraints.md rule on what the package ships. | WP-008 | Documentation | Deferred | Low. |
| Add a test asserting the CI schedule and workflow_dispatch triggers remain. | WP-006 | QA | Out-of-scope | Low; acceptable for config. |
| Skill-drift parser hardening for wrapped fence lines and reformatted docs; export SKILL_FILE from pre-merge.js if a second consumer appears. | WP-004 | QA, Reviewer | Deferred | Low. |
| First CI run with Node 24 and the schedule; release actions (npm version, tag, publish). | WP-006, WP-007 | Developer, Release Engineer | Out-of-scope | Human actions after the run. |

### Next Steps

1. User states the packaging decision directly to the manifest-curator so it adds the Standing Decisions row and revises the Notes bullet.
2. After pushing, confirm the first CI run on Node 22 and 24 and the scheduled workflow; then run npm version, tag and publish v1.2.0 (user actions).
3. Plan a small follow-up for the low-priority hardening: redactUserinfo edge case, sibling-prefix and C-status tests, and the AGENTS.md curator pass.
4. Decide in a later plan whether changes.js should handle renamed or copied `src/` files.
