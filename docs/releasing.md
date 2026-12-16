# Releasing

How to cut a release of `@mistralys/cli-menu`. A release is published to NPM and mirrored by a Git tag and a GitHub release; those three must name the same version.

## Quick reference

Replace `X.Y.Z` with the new version. **Never create the tag yourself** — `npm version` does it.

1. Add the changelog entry as the topmost `## vX.Y.Z - Title` heading. **Do not touch the `package.json` version.**
2. Commit the changelog and any other pending changes.
3. Run the release check: `npm run release-check` (or `r` in the menu). Exit code 0 means no failure and nothing skipped; 1 means a check failed, 2 a usage or harness error, 3 no failure but a check did not run. Fix anything it reports and re-run.
4. `npm login` if you are not logged in.
5. `npm version X.Y.Z` — bumps `package.json` and the lock file, commits, and creates the tag **`vX.Y.Z`** (with the `v`).
6. `npm publish`
7. `git push && git push origin vX.Y.Z` — push the version commit and the tag.
8. Create the GitHub release **from the existing tag `vX.Y.Z`**.

## Tag naming: always `vX.Y.Z`

`npm version X.Y.Z` adds the `v` prefix on its own and creates the tag `vX.Y.Z`. All existing tags in this repository follow that form.

The trap: tagging a version by hand *without* the `v` (`git tag X.Y.Z`) and then running `npm version`. The result is two tags for one release, or a GitHub release attached to a tag that does not match the one npm created. Version and tag then disagree, and tooling that expects `vX.Y.Z` cannot find the release.

Rules:

- Do not run `git tag` for releases. Let `npm version` create the tag.
- When pushing or referring to the tag, always include the `v`.
- When creating the GitHub release, select the existing `vX.Y.Z` tag; do not let GitHub create a new tag with a different name.
- If a bare `X.Y.Z` tag was created by mistake, delete it before running `npm version` (`git tag -d X.Y.Z`, and `git push origin :refs/tags/X.Y.Z` if it was pushed).

The release check fails when a tag exists for the changelog version in **either** form.

## Why the changelog comes first

At release-check time `CHANGELOG.md` already documents the new version while `package.json` still holds the old one. `npm version` closes that gap. The check requires the changelog version to be strictly greater than the `package.json` version, so a release without a changelog entry, or a version bumped early, is caught.

## What the release check covers

`npm run release-check` runs `scripts/release-check.js`, which detects the mode from the current branch (`main` is a release check, any other branch a pre-merge check; `--mode` overrides it). The shared quality gates run in both modes: clean install, type check, test suite, build and dist output, packed contents, and dependency advisories. The packed-contents check (S4) enforces a pack policy: the package ships `dist/`, the `docs/*.md` guides and the project manifest only; `src/`, `tests/`, `fixtures/`, `scripts/` and the rest of `docs/agents/` are forbidden, and the manifest README is required. This enforces the shipped-docs boundary. Release mode adds the branch state, changelog version and finalization, git tag gap, publish access and working-tree checks. Pre-merge mode adds the merge-readiness, changelog heading, version-field, tag, invariant and branch-hygiene checks, plus evidence for the changelog entry, SIGINT cleanup, source-to-test map and manifest documents.

Run `node scripts/release-check.js --list` for the current inventory with each check's id, mode and requirements (add `--json` for JSON), and `--help` for every flag. Use `--only <id>` to run a single check and `--output <file>` to save the JSON report. `--output` takes a file path, not a directory; passing a directory fails with `EISDIR`.

## Branch-aware check: the `release-check` skill

AI agents can run the same checks, and a pre-merge variant, through the [`release-check` skill](../.claude/skills/release-check/SKILL.md). The skill reads the current branch:

- **On `main`:** a release check. It runs the tool in release mode, which covers the checks above (including the clean install, `npm pack --dry-run`, `npm audit --omit=dev --audit-level=high`, `main` matching `origin/main`, a finalized changelog with no `**WIP; UNRELEASED**` marker, and `npm whoami`), then judges the evidence the tool only gathers and issues the verdict.
- **On any other branch:** a pre-merge check. It runs the tool in pre-merge mode: the same quality gates, plus a dry-run merge against `origin/main` (`git merge-tree --write-tree`), a changelog entry for the branch, a `package.json` version that the branch left alone, the zero-dependency and no-`process.exit()` invariants, tests and manifest documents for the change, and branch hygiene. Passing it means ready to merge, not ready to release.

The checks run the repository's own scripts (`npm ci`, `npm test`, `npm run build`), so run the release check only on a checkout you trust: a hostile branch could execute arbitrary code through them.

The skill only reports; it never commits, tags or pushes. `npm run release-check` remains available as a quick local run. It detects the branch mode and exits non-zero on a failed check (1) or a check that did not run (3), but it reports facts only: it never grants a verdict, and evidence checks (such as the manifest documents) still need the skill's judgement.

## Order matters

NPM, Git and GitHub are published separately and nothing keeps them in sync, so follow the order above:

1. `npm version` first — it fails early if the tree is dirty or the tag exists, before anything is published.
2. `npm publish` next. A published version cannot be re-published, so only run it once the checks pass.
3. Push the commit and tag, then create the GitHub release from that tag.

If publishing fails, fix the cause and retry `npm publish` — the local tag and version commit stay valid. If it succeeded but the push was forgotten, push the commit and tag; do not re-run `npm version`.

## Authentication

The package is scoped (`@mistralys/`) and published with `publishConfig.access: public`. Run `npm login` first if your session has expired; accounts with 2FA will prompt for a one-time code on `npm publish`.
