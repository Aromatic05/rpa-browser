# `@rpa/script` 语言与纯计算层

## 定位

`@rpa/script` 是 Automation 语言的纯语言层，不拥有浏览器运行时。

它负责：

- DSL AST / parser / normalize / validate；
- source map 与 diagnostics；
- variable/definite-assignment analysis；
- Query IR 与 schema；
- Compute expression；
- Effect semantics declaration。

它不 import Playwright，也不执行 Step。

## Public facade

```text
@rpa/script/syntax
@rpa/script/query
@rpa/script/compute
@rpa/script/effects
```

## Syntax

`src/dsl/` 是语言主体：

```text
source text
  -> parser
  -> AST + source map
  -> normalize
  -> validate
  -> diagnostics / asset references
```

### Parser

`parser/parse_dsl.ts` 把文本变成 typed AST；`source_map.ts` 记录 statement/source range。

### Analysis

- `available_variables.ts`：当前位置可见变量；
- `definite_assignment.ts`：分支后变量是否确定赋值；
- `asset_references.ts`：Procedure/Page Knowledge/resolve 引用扫描。

这些能力被 compiler、Workbench language service 与 dependency graph 消费。

### Normalize / Validate

Normalize 把语法 sugar 收敛成 executor 能理解的结构；Validate 只做语言/静态语义，不读取真实 Page。

真正需要 Workflow provider、Entity Rules provider 的 link/runtime 在 `@rpa/executor`。

## Query

`src/query/` 定义 Query IR：

- schema；
- typed query contracts；
- query compile。

Query 本身是纯描述，executor 的 PageSession/semantic runtime 才负责执行。

## Compute

`src/compute/` 提供受限表达式与纯求值，不允许任意 JavaScript 作为 Automation 计算语义。

## Effect semantics

`src/effects/` 定义 effect declaration，例如 reversibility：

```text
unknown
reversible
compensatable
irreversible
```

这些是业务/程序语义，后续被 Agent governance、debug transaction、Run projection 消费。

## 与 executor 的边界

```text
@rpa/script
  parse/AST/query/effect
         |
         v
@rpa/executor
  link -> runtime -> Step
```

如果代码需要 Page、Workspace、Workflow provider、Step executor，它就不应该放在 `script`。

## 关键不变量

1. 语言层必须可脱离浏览器独立 typecheck。
2. AST 是 typed data，不持有 runtime object。
3. Query/Compute 是描述/纯计算，不产生 World effect。
4. link 到真实 artifact/provider 属于 executor。
5. effect semantics 不能由物理 click 猜测，应来自明确声明/Entity Rules。

## 相关文档

- `Runtime/Dsl.md`
- `Architecture/AutomationModel.md`
- `Runtime/ProgramExecution.md`
