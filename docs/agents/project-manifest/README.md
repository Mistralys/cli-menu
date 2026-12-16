# Project Manifest — @mistralys/cli-menu

**Package:** `@mistralys/cli-menu`

---

## Purpose

`@mistralys/cli-menu` is a zero-dependency TypeScript library for building interactive CLI
menus. It provides a `createMenu()` factory that wires argument parsing, help rendering, a
setup wizard, and a full keypress-driven TUI menu together into a single `run(argv)` entry
point.

---

## Manifest Index

| Document | Contents |
|----------|----------|
| [tech-stack.md](tech-stack.md) | Runtime, frameworks, layered architecture, build tooling, distribution format. |
| [file-tree.md](file-tree.md) | Annotated directory structure. |
| [api-surface.md](api-surface.md) | All exported types, functions, and constants — signatures and description. |
| [data-flows.md](data-flows.md) | Build pipeline, `createMenu()` dispatch, setup wizard flow, interactive menu loop. |
| [constraints.md](constraints.md) | Architectural invariants, naming rules, known limitations. |
| [curation-log.md](curation-log.md) | Standing decisions about how the manifest is arranged, and the dated history of curation passes. |

---

## Reading this manifest from an installed package

The manifest ships with the package, at `node_modules/@mistralys/cli-menu/docs/agents/project-manifest/`,
so an agent working in a project that uses the menu can read it.

- `src/` paths and the file tree describe the [source repository](https://github.com/Mistralys/cli-menu).
  The installed package holds the compiled `dist/` output instead.
- For using the library, the relevant documents are [api-surface.md](api-surface.md),
  [data-flows.md](data-flows.md) and the [Configuration Reference](../../configuration.md)
  (`docs/configuration.md`).
- The sections on the release-check tooling describe repository-internal tooling, not package API.

---

## Project Stats

| Property | Value |
|----------|-------|
| **Language** | TypeScript 5.8.2 (ES2022) |
| **Runtime** | Node.js ≥ 22 (ESM, dual CJS + ESM dist) |
| **Architecture** | Layered: factory → engines → utilities |
| **Package Manager** | npm |
| **Build Tool** | tsup (dual CJS + ESM) |
| **Test Framework** | Vitest |
| **Production Dependencies** | 0 (zero-dependency) |
| **Dev Dependencies** | `tsup`, `typescript`, `vitest`, `@vitest/coverage-v8`, `@types/node` |
| **License** | MIT |

---

## Sub-path Exports

| Sub-path | Entry | Description |
|----------|-------|-------------|
| `@mistralys/cli-menu` | `dist/index.{js,cjs}` | Core library |
| `@mistralys/cli-menu/changelog` | `dist/changelog/index.{js,cjs}` | Changelog parsing utilities |
