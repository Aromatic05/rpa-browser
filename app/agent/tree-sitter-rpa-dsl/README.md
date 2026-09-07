# Tree-sitter Automation DSL

Tree-sitter grammar for the current RPA Automation DSL. It is isolated under `app/agent/tree-sitter-rpa-dsl` so editor parsing can evolve independently from execution.

## Authority boundary

The runtime language authority is split by package:

```text
packages/core/script/src/dsl/
  parser / AST / source-map / normalize / validate

packages/agent/executor/src/dsl/
  workflow/entity/resolve link / emit / runtime / debug integration
```

Tree-sitter is the **editor CST authority** for stable source ranges, error recovery, folding, symbol indexing, navigation, semantic selection and structural editor operations. It is not the execution parser.

A source must still pass the runtime compiler/validation path before Save/Run treats it as executable.

The hand parser uses two-space indentation, ignores blank lines, requires imports at the top level before statements, and currently has no comment syntax. The grammar mirrors those constraints rather than inventing a second language. It also mirrors the bounded expression model (references / compute expressions), not arbitrary JavaScript.

The CST covers imports, `let` query/compute/checkpoint bindings, page metadata queries, `output`, `ensure`, actions, entity/ref/table/form sugar, `if`/`else`, `for`, checkpoint calls, strings, numbers, booleans, null and nested compute values.

## Generated artifacts

From this directory:

```sh
pnpm generate
pnpm test
pnpm build:wasm
```

`generate` refreshes:

```text
src/parser.c
src/grammar.json
src/node-types.json
```

`build:wasm` refreshes the checked-in `tree-sitter-rpa-dsl.wasm` consumed by the Extension browser Language Service.

Keeping generated CST artifacts and WASM in the repository makes the Extension build deterministic; product builds do not require a Tree-sitter compiler or WASI SDK.

## Product integration

`packages/extension/workbench/src/editor/` loads the grammar with `web-tree-sitter`; `@rpa/ex-workbench/editor` exposes the browser language service to Extension composition.

Script, Procedure and Recovery use the same language service for:

- local syntax diagnostics;
- lexical symbol indexing;
- Go to Definition / references;
- safe rename;
- semantic selection;
- folding;
- breadcrumbs;
- completion.

The persistent editor is CodeMirror 6 (`packages/extension/workbench/src/shell/sourceEditor.ts`). Runtime/backend validation remains a separate authoritative pass.

See:

- `docs/Architecture/WorkbenchFrontend.md`
- `docs/Architecture/Packages/Script.md`
- `docs/Runtime/Dsl.md`
