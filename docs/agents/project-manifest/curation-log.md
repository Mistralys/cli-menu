# Curation Log

Why this manifest looks the way it does, and when it was last verified.
Read freely — Standing Decisions explains the deliberate gaps and conventions.
Written by the Manifest Curator only; no other agent edits this file.

## Standing Decisions

| Date | Decision | Rationale |
|---|---|---|
| 2026-12-15 | The project manifest (`docs/agents/project-manifest/`, including `curation-log.md`) ships to consumers inside the npm package. Agent plans, history and research (the rest of `docs/agents/`) do not ship. | Consumers' agents benefit from the manifest, while plans, history and research are internal working material. The rule is already enforced in code: `package.json` `files` lists `docs/agents/project-manifest`, and `PACK_POLICY` forbids the rest of `docs/agents/` in the packed contents (check S4). |

## History

### 2026-12-15 · Update · Curator v1.6.2

**Scope:** Partial: `constraints.md` (one new constraint) and `curation-log.md` (the Standing Decision row and its Notes bullet). No other document was reconciled.
**Commit:** 0b70438 (working tree held uncommitted changes, including the manifest edits under review)
**Changes:** `constraints.md` gained Architectural Invariant 8, "Only the Manifest Ships from `docs/agents/`", at the user's request. It binds the `package.json` `files` entry, the `PACK_POLICY` and `SKILL.md` S4 co-updates, and the manifest's freedom from secrets. It was checked against `package.json` `files` and `PACK_POLICY` in `scripts/lib/release-check/context.js`.
**Notes:** Known Limitations §6 in `constraints.md` ("The Manifest Ships to Consumers") overlaps the new invariant on the secrets point. It was left in place; folding it into invariant 8 is a restructure for the user to rule on. The reverted-decision search and changed-code intersection were not re-run (targeted edit on the same commit as the previous entry). The adjacent-document check was not re-run.

### 2026-12-15 · Update · Curator v1.6.2

**Scope:** Partial: the `scripts/` tooling tree only (release-check tool, `scripts/lib/`, `scripts/cli.js`, `scripts/tsconfig.json`) and the manifest claims about it in `README.md`, `tech-stack.md`, `file-tree.md`, `constraints.md`, `data-flows.md` and `api-surface.md`. The rest of the manifest (library `src/` claims, `api-surface.md` outside its release-check section) was not reconciled.
**Commit:** 0b70438 (working tree held uncommitted changes: the manifest edits under review and edits to `scripts/lib/release-check/{context,pack,checks/shared}.js`; the scan read the working tree)
**Changes:** One manifest document changed: `file-tree.md` lost its hand-maintained `Last updated:` line (the log supersedes hand-maintained dates). Every other document was checked and needed no change: `README.md`, `tech-stack.md`, `constraints.md`, `data-flows.md`, `api-surface.md`. Claims verified against code: file set under `scripts/`, exported names of the tool modules, the `PACK_POLICY`, `TIMEOUTS`, mode and scratch constants, the git subcommand allowlist, `child_process` imported only by `scripts/lib/exec.js`, `scripts/tsconfig.json` include list (excludes `cli.js`), the npm script rows, and the test and fixture paths named in `file-tree.md`.
**Notes:**
- Changed-code intersection: ran from 02118e5 (the previous entry) to the working tree; the tooling files are new since that commit, so their claims were read against the current source, not a diff. Reverted-decision search: commits in the range show no reverts touching configuration, build or architecture files.
- Standing Decision, confirmed by the user: the manifest ships to consumers inside the package; agent plans, history and research do not. It is recorded in the Standing Decisions table. The fact is established in code (`package.json` `files` lists `docs/agents/project-manifest`; `PACK_POLICY` forbids the rest of `docs/agents/`) and is stated in `tech-stack.md` and `README.md`.
- `api-surface.md` still exists and was not migrated (out of scope for this pass). A full pass should propose its retirement. `file-tree.md` holds long per-module contract sections for `scripts/`, which is more detail than the manifest's map-not-copy principle suggests. They were accepted as final inputs this pass and are a restructure candidate for the user to rule on.
- `constraints.md` carries no binding rule about what the package ships; the rule is enforced by check S4 and described in `tech-stack.md`. Whether it deserves a constraint is for the user.
- Adjacent documents: root `README.md` is consistent with the manifest (its manifest link resolves, its shipping statement matches). Root `AGENTS.md` is consistent on the scripts facts, the Node floor and the `PACK_POLICY` pointer, but its manifest table does not list `curation-log.md` (Medium). Owner: AGENTS.md Curator. `AGENTS.md` also still describes `api-surface.md` as "signatures only".
- No `context.yaml`; CTX is not planned. No tracked generated files were found, so no `generated-artefacts.md` is warranted.

### 2026-10-19 · Update · Curator v1.6.2

**Scope:** Partial upgrade, addition only: new `curation-log.md`, its row in the `README.md` Manifest Index, and removal of the hand-maintained `Version` and `Last Updated` fields from `README.md`. No other document was reconciled; the staleness spot-check below was a sample, not a verification.
**Commit:** 02118e5
**Changes:**
- Created this log. The manifest had none, so the trail says nothing about earlier maintenance.
- `README.md` index gained a Curation Log row; the `**Version:**` and `**Last Updated:**` header fields were removed (the log supersedes hand-maintained versions and dates).

**Notes:** The reverted-decision search and changed-code intersection were not run (partial pass by instruction, no floor commit); the next full pass should run both, reading history from the commit above or from the manifest's last edit (git shows 2026-05-30 for the manifest directory). Working tree was clean when scanned. No `context.yaml` exists and CTX is not planned. `dist/` is git-ignored and no tracked generated output was found, so no `generated-artefacts.md` is warranted. The adjacent-document check (root `README.md`, `AGENTS.md`) was out of scope for this dispatch.

Spot-check, observed but left untouched for a later full refresh:
- `README.md` index states the package is version 0.1.0; `package.json` declares 1.1.0 (the removed header carried the same stale number).
- `README.md` index describes the file tree as having a fixed number of source and test files; counts like these go stale and the tree no longer matches that figure on inspection.
- `api-surface.md` documents `checkNodeVersion(minMajor?)` with a default of 18, which matches `src/preflight.ts`; but `package.json` `engines.node` is `>=22.0.0`, so the default and the engine floor differ (documented floor in `tech-stack.md` is correct at 22).
- `package.json` scripts `release-check` and `menu`, and the tracked `scripts/cli.js`, `menu.sh` and `menu.cmd`, are not mentioned in `file-tree.md` or `tech-stack.md`.
- `package.json` lists `@vitest/coverage-v8` and `vitest` at `^4.1.2`; the README Project Stats and `tech-stack.md` TypeScript figures were not re-verified beyond the `^5.8.2` range, which matches.
- Confirmed consistent: `statusLines`, `firstRunRedirect` and `onFirstRun` (added in 1.1.0) appear in `api-surface.md`; the `./changelog` sub-path export and the Node 22 floor in `tech-stack.md` match `package.json`.
