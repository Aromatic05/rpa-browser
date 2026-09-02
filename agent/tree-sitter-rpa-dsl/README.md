# Tree-sitter Automation DSL

Tree-sitter grammar for the current RPA Automation DSL. It is isolated under `agent/tree-sitter-rpa-dsl` so editor parsing can evolve independently from execution.

## Authority boundary

The hand parser/compiler remains authoritative for what can execute: `agent/src/program/dsl/parser/parse_dsl.ts`, `agent/src/program/dsl/parser/compute.ts`, `agent/src/program/dsl/ast/types.ts`, and the runtime validator/linker. Tree-sitter is the editor-CST authority for stable source ranges, syntax recovery, folding, symbol indexing, navigation, and structural edits. A source must still pass the compiler validation path before Save/Run semantics treat it as valid.

The hand parser uses two-space indentation, ignores blank lines, requires imports at the top level before statements, and has no comment syntax. The grammar mirrors those boundaries rather than inventing a second DSL. It also mirrors the narrow expression language: references and `compute` calls, not general operators.

The CST covers imports, `let` query/compute/checkpoint bindings, page metadata queries, `output`, `ensure`, actions, entity/ref/table/form sugar, `if`/`else`, `for`, checkpoint calls, strings, numbers, booleans, null, and nested compute values.

## Commands

From this directory:

```sh
pnpm generate
pnpm test
pnpm build:wasm
```

`generate` refreshes `src/parser.c`, `src/grammar.json`, and `src/node-types.json`. `build:wasm` refreshes the checked-in `tree-sitter-rpa-dsl.wasm` consumed by the browser Language Service. Keeping the generated CST artifacts and WASM in the repository makes the extension build deterministic; it does not require a Tree-sitter compiler or WASI SDK at product build time.

## Product integration

The extension loads the grammar with `web-tree-sitter`. Script, Procedure, and Recovery use the same Language Service for local syntax diagnostics, lexical symbol indexing, Go to Definition, references, safe rename, semantic selection, and folding ranges. Runtime/backend validation remains a separate authoritative pass.
