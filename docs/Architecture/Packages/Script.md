# `@rpa/script` 语言与语义计算层

## 定位

`@rpa/script` 拥有 Automation 的**可计算程序语义**。它既包含不依赖浏览器运行时的 DSL/Compute/Effect 定义，也包含只依赖 canonical Snapshot 的 QueryPlan 与 SemanticBindings 计算。

当前 `@rpa/*` 直接依赖只有 `@rpa/snapshot`。它不 import Playwright，不持有 Page/Workspace/Workflow，也不执行 Step；它拥有 Step 的纯数据协议，物理执行仍由 Executor 完成。

它负责：

- DSL AST / parser / normalize / validate；
- source map 与 diagnostics；
- variable/definite-assignment analysis；
- Browser Query IR 与 schema；
- Entity Rules QueryPlan compile/execute；
- SemanticBindings build/merge；
- Step/StepResolve/StepArgsMap、`injectStepResolve` 与持久化 Step/Resolve YAML contract；
- Workflow Checkpoint 的纯 Program contract、Provider contract 与 persistence validation；
- step 级 Entity Rules selection/control；
- Compute expression；
- Effect semantics declaration。

## Public facade

```text
@rpa/script/syntax
@rpa/script/query
@rpa/script/binding
@rpa/script/entity
@rpa/script/compute
@rpa/script/effects
@rpa/script/steps
@rpa/script/checkpoint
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

`parser/parse_dsl.ts` 把文本变成 typed AST；`source_map.ts` 记录 statement/source range。`analysis/` 提供 available variables、definite assignment 与 asset reference 分析。

Normalize/Validate 只做语言与静态语义，不读取真实 Page。真正需要 Workflow provider、Step executor 或 runtime state 的 link/runtime 仍在 `@rpa/executor`。

## Step protocol

`src/steps/` 定义 Automation instruction 的纯数据协议：`Step`、`StepName`、`StepArgsMap`、`StepResolve`、单步结果与 Step/Resolve persistence validation。它只描述“做什么”，不持有 Page/Locator/Workspace，也不包含 runner queue、signal、cursor 等执行状态。

```text
@rpa/script/steps          Program instruction / persisted shape
        ↓ consumed by
@rpa/executor/steps        physical executors / effect classification
@rpa/executor/runner       queue / signal / checkpoint / streaming result
```

因此 Workflow/Recording 可以持久化 Step，而不需要反向依赖 Runner。

## Checkpoint protocol

`src/checkpoint/` 拥有 Workflow Checkpoint 的纯程序模型：`Checkpoint`、`CheckpointAction`、`MatchRule`、`CheckpointProvider`，以及 checkpoint/resolve YAML 的持久化校验。它只定义 Procedure / Recovery 是什么、如何被引用和持久化，不选择页面、不运行 recovery、不持有 Workflow filesystem。

```text
@rpa/script/checkpoint     model / provider contract / serialization validation
           ↓ consumed by
@rpa/executor/checkpoint   control / runtime snapshot / recovery execution
@rpa/workflow/artifact     artifact codec / validation
@rpa/workflow/storage      filesystem persistence / Workflow aggregate
@rpa/executor/dsl          checkpoint invocation runtime
```

这使 Workflow persistence 可以只依赖 Program contract，而不反向依赖 Runner、Checkpoint runtime 或 DSL runtime。

## Query

`src/query/` 有两个明确层次：

```text
query/{compile,contracts,schema}
    Browser Query IR / request compile

query/entity/
    Entity Rules match artifact
      -> compileEntityRuleQueryPlan
      -> QueryPlan
      -> executeEntityRuleQueryPlan(snapshot)
      -> exact result + diagnostics
```

Entity Rules QueryPlan 只消费 `@rpa/snapshot` 的 canonical observation、Control/Form/Table component。它不运行第二套 DOM finder，也不读取 Workflow artifact。

非法 match key、非法 cardinality 或无法表达的规则应在 compile/save 阶段显式失败，而不是等到首次执行时 fallback。

## Semantic binding

`src/binding/` 把 QueryPlan 执行结果与 annotation 合并成 `SemanticLayer` / `SemanticBindings`：

- business entity；
- field/action；
- row/column；
- semantic suggestions；
- diagnostics。

Binding 必须保留实际 component/node scope 与证据，不能只按 profile/name 做全局合并。

## Entity Rules control

`src/entity/` 定义 Step 级 Entity Rules selection/control：

```text
inherit | disabled | auto | explicit
```

它属于程序语义，不负责 profile persistence、PageSession selection 或 runtime scheduling。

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

这些声明被 Agent governance、debug transaction 与 Run projection 消费；不能从某一次物理 click 反推程序 effect。

## 与 Snapshot / Executor 的边界

```text
@rpa/snapshot
  canonical structural facts
        ↑
        | imports
@rpa/script
  language + query/binding semantics
        ↑
        | imports
@rpa/executor
  link -> runtime -> Step execution / PageSession / persistence integration
```

数据流方向可以是 Snapshot facts -> Script semantic computation -> Executor runtime，但 ownership/dependency 仍严格是 `executor -> script -> snapshot`。

如果代码需要 Playwright Page、Workspace、Workflow mutation、PageSession、runner state 或 Step executor，它就不应该放在 `script`。

## 关键不变量

1. `script` 不依赖 executor/workspace/control/harness。
2. AST/QueryPlan/Bindings 是 typed data，不持有 runtime object。
3. Query/Compute/Binding 计算不直接产生 World effect。
4. Entity Rules 业务语义只建立在 canonical Snapshot 上。
5. QueryPlan compile 必须尽早拒绝不可执行规则。
6. binding 结果保留 scope 与 diagnostics，不做隐式全局 fallback。
7. artifact persistence 与 runtime orchestration 属于 executor。

## 相关文档

- `Runtime/Dsl.md`
- `Runtime/EntityRules.md`
- `Architecture/AutomationModel.md`
- `Runtime/ProgramExecution.md`
