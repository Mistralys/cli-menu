# Tech Stack — @mistralys/cli-menu

---

## Runtime & Language

| Property | Value |
|----------|-------|
| **Language** | TypeScript 5.8.2 |
| **Target** | ES2022 |
| **Module system** | ESNext (source); dual CJS + ESM (dist) |
| **Node.js** | ≥ 22.0.0 |
| **CI** | Tested on Node 22 (floor) and 24; monthly scheduled run |
| **`moduleResolution`** | `bundler` |
| **Strict mode** | `true` |

**CI schedule:** The monthly run (`0 6 1 * *`) and `workflow_dispatch` sit next to the push and
pull-request triggers. GitHub disables scheduled workflows in a public repository after 60 days
without repository activity, and scheduled runs do not count as activity. About two scheduled
runs are therefore expected after the last push; the schedule does not cover the whole idle
period. Re-enable the workflow with one click in the Actions tab.

---

## Architecture — Layered Design

The library is organized into four horizontal layers. Higher layers depend on lower ones;
lower layers never import from higher ones.

```
┌─────────────────────────────────────────────────────┐
│  Factory layer       src/create-menu.ts             │  ← Public entry point
├─────────────────────────────────────────────────────┤
│  Engine layer        src/menu/  src/setup/          │  ← TUI engines (interactive)
│                      src/prompts/                   │
├─────────────────────────────────────────────────────┤
│  Service layer       src/help.ts  src/version.ts    │  ← Business logic
│                      src/runners.ts  src/parser.ts  │
│                      src/preflight.ts               │
├─────────────────────────────────────────────────────┤
│  Primitive layer     src/colors.ts   src/screen.ts  │  ← ANSI / terminal primitives
│                      src/raw-mode.ts                │
└─────────────────────────────────────────────────────┘
         Barrel: src/index.ts       Types: src/types.ts
         Subpath: src/changelog/
```

**Key rules:**
- `src/create-menu.ts` imports from both the engine and service layers but never from test code.
- Engine layer (`src/menu/`, `src/setup/`, `src/prompts/`) imports from the service and primitive layers only.
- Primitive layer modules import only Node.js built-ins.
- `src/types.ts` is type-only; all other modules may import from it.
- `src/index.ts` is a barrel re-export; it contains no logic.

---

## Build Tooling

| Tool | Version | Purpose |
|------|---------|---------|
| **tsup** | ^8.4.0 | Production build — dual CJS + ESM, DTS generation, source maps, tree-shaking |
| **tsc** | bundled with `typescript` | Type-checking (`tsc --noEmit`) |

### Build outputs (`dist/`)

tsup compiles two entry points:

| Entry | CJS output | ESM output | DTS (ESM) | DTS (CJS) |
|-------|-----------|-----------|-----------|-----------|
| `src/index.ts` | `dist/index.cjs` | `dist/index.js` | `dist/index.d.ts` | `dist/index.d.cts` |
| `src/changelog/index.ts` | `dist/changelog/index.cjs` | `dist/changelog/index.js` | `dist/changelog/index.d.ts` | `dist/changelog/index.d.cts` |

Build config: `tsup.config.ts` — `format: ['cjs', 'esm']`, `dts: true`, `clean: true`,
`splitting: false`, `treeshake: true`, `target: 'node22'`.

---

## Test Framework

| Tool | Purpose |
|------|---------|
| **Vitest** | Unit and integration tests |
| **@vitest/coverage-v8** | V8 coverage reporting |

Tests live in `tests/` and mirror the `src/` directory structure.  
Config: `vitest.config.ts` — environment `node`, globals `true`, coverage thresholds 80%.

The following files are excluded from coverage thresholds:

| Excluded File | Reason |
|---------------|--------|
| `src/index.ts` | Barrel re-export (no logic) |
| `src/menu/index.ts` | Barrel re-export |
| `src/setup/index.ts` | Barrel re-export |
| `src/types.ts` | Type-only (no runtime code) |
| `src/raw-mode.ts` | TTY interaction (cannot be exercised without a real terminal) |

---

## Distribution Format

The package ships dual CJS + ESM bundles. Consumers using `import` (ESM) receive the `.js`
bundle; consumers using `require()` (CJS) receive the `.cjs` bundle. TypeScript consumers
receive `.d.ts` declarations for both entry points.

The package ships `dist/`, the user guides (`docs/*.md`) and the project manifest
(`docs/agents/project-manifest/`). Agent history, plans and research (the rest of `docs/agents/`)
stay in the repository. The `files` field in `package.json` sets this boundary and the
packed-contents check (S4) enforces it.

`package.json` `exports` map:

```json
{
  ".": {
    "import": { "types": "./dist/index.d.ts", "default": "./dist/index.js" },
    "require": { "types": "./dist/index.d.cts", "default": "./dist/index.cjs" }
  },
  "./changelog": {
    "import": { "types": "./dist/changelog/index.d.ts", "default": "./dist/changelog/index.js" },
    "require": { "types": "./dist/changelog/index.d.cts", "default": "./dist/changelog/index.cjs" }
  }
}
```

---

## Production Dependencies

**None.** The library imports only Node.js built-ins (`readline`, `child_process`, `fs`). The
zero-dependency invariant is architectural — see [constraints.md](constraints.md).

---

## npm Scripts

| Script | Command | Purpose |
|--------|---------|---------|
| `build` | `tsup` | Production build |
| `dev` | `tsup --watch` | Watch-mode build |
| `test` | `vitest run` | Run all tests once |
| `test:watch` | `vitest` | Watch-mode tests |
| `typecheck` | `tsc --noEmit && tsc --noEmit -p scripts/tsconfig.json` | Type-check `src/` and the `scripts/` tooling (via `scripts/tsconfig.json`, `checkJs`) without emitting |
| `release-check` | `node scripts/release-check.js` | Mechanical release and pre-merge checks, reported as a human table or JSON (`--json`); see Developer Tooling |
| `menu` | `node scripts/cli.js` | Developer menu that dogfoods the library; needs a built `dist/` |
| `prebuild` | `node -e "..."` | Clean `dist/` before build |

---

## Developer Tooling

The `scripts/` folder holds repository-internal developer tooling: the release-check tool
(`scripts/release-check.js` with `scripts/lib/`) and the developer menu (`scripts/cli.js`).

- **Plain ESM JavaScript, Node built-ins only.** No build step and no third-party packages; the
  zero-production-dependency invariant is unaffected. The tooling requires Node 22 or newer.
- **Typed through JSDoc.** `scripts/tsconfig.json` (`checkJs`, strict, `noEmit`) type-checks the
  tooling; `npm run typecheck` runs it after the `src/` check. `scripts/cli.js` is excluded.
- **Not published.** The tooling is not part of the package files and not package API.
  [api-surface.md](api-surface.md) describes it in its own repository-internal section.
- **No `dist/` dependency for the release-check tool.** It runs from a fresh checkout. Only the
  menu (`scripts/cli.js`) imports `dist/`, and it checks for it first.
- **Read-only for git.** See the "Developer tooling is read-only for git" invariant in
  [constraints.md](constraints.md).
- **Judgement stays outside the tool.** The tool gathers facts; the `release-check` skill
  (`.claude/skills/release-check/SKILL.md`) judges the evidence and issues the verdict. See
  [data-flows.md](data-flows.md) §9.
